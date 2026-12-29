import * as HostProcess from "@sparky/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** A player this app paused. `position` is in ms, so a resume can tell whether the person touched it. */
type Player = { readonly id: string; readonly position: number | null };

type Backend = {
  /** Pauses what is playing now and returns exactly what it paused. */
  readonly pause: Effect.Effect<readonly Player[]>;
  readonly resume: (players: readonly Player[]) => Effect.Effect<void>;
};

type Hold = { readonly owner: number; readonly players: readonly Player[] };

// Long enough for a cold PowerShell start, short enough that a stuck player never holds a recording.
const COMMAND_TIMEOUT = Duration.seconds(5);
// Quitting and installing an update wait this long for media to resume, and no longer.
const EXIT_RESUME_TIMEOUT = Duration.seconds(3);
// A position this far from the one we recorded means the person played or seeked the player.
const POSITION_TOLERANCE_MS = 2_000;
// Windows 10 1809 added the media session API.
const WINDOWS_MIN_BUILD = 17763;

export class MediaPlayback extends Context.Service<
  MediaPlayback,
  {
    readonly available: Effect.Effect<boolean>;
    /** Returns a token for `resume`, or null when nothing was playing. */
    readonly pause: (ownerId: number) => Effect.Effect<string | null>;
    readonly resume: (token: string) => Effect.Effect<void>;
    /** Resumes everything one window paused, for when that window goes away. */
    readonly resumeOwner: (ownerId: number) => Effect.Effect<void>;
    /** Resumes everything before the app exits. Gives up rather than hold the exit. */
    readonly resumeAll: Effect.Effect<void>;
  }
>()("@sparky/desktop/speech/MediaPlayback") {}

// Scripts are fixed text. Anything read from the system travels as base64, never inside the code.
const encodeScript = (script: string) => Buffer.from(script, "utf16le").toString("base64");
const encodeData = (value: unknown) =>
  Buffer.from(JSON.stringify(value), "utf8").toString("base64");

const WINDOWS_PRELUDE = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
} | Select-Object -First 1
function Wait-WinRt($operation, [Type]$resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
  $task.Wait()
  return $task.Result
}
function Write-Player($session, $position) {
  [Console]::Out.WriteLine((ConvertTo-Json -Compress @{ id = $session.SourceAppUserModelId; position = $position }))
}
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$manager = Wait-WinRt ($managerType::RequestAsync()) $managerType
`;

// Each player is printed as soon as it stops, so a timeout cannot lose it. Players report their
// paused position a moment after pausing, so it is read afterwards and printed again.
const WINDOWS_PAUSE_SCRIPT = `${WINDOWS_PRELUDE}
$paused = @()
foreach ($session in $manager.GetSessions()) {
  try {
    if ($session.GetPlaybackInfo().PlaybackStatus.ToString() -ne 'Playing') { continue }
    if (-not (Wait-WinRt ($session.TryPauseAsync()) ([bool]))) { continue }
    Write-Player $session $null
    $paused += $session
  } catch {}
}
if ($paused) { Start-Sleep -Milliseconds 500 }
foreach ($session in $paused) {
  try { Write-Player $session ([math]::Round($session.GetTimelineProperties().Position.TotalMilliseconds)) } catch {}
}
`;

const windowsResumeScript = (players: readonly Player[]) => `${WINDOWS_PRELUDE}
$json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodeData(players)}'))
# No @() here: PowerShell 5.1 would wrap the whole list as a single item.
foreach ($item in (ConvertFrom-Json $json)) {
  try {
    foreach ($session in $manager.GetSessions()) {
      if ($session.SourceAppUserModelId -ne $item.id) { continue }
      if ($session.GetPlaybackInfo().PlaybackStatus.ToString() -ne 'Paused') { break }
      if ($item.position -ne $null) {
        $now = $null
        try { $now = $session.GetTimelineProperties().Position.TotalMilliseconds } catch {}
        if ($now -ne $null -and [math]::Abs($now - $item.position) -gt ${POSITION_TOLERANCE_MS}) { break }
      }
      [void](Wait-WinRt ($session.TryPlayAsync()) ([bool]))
      break
    }
  } catch {}
}
`;

// One script per app: a missing app fails to compile and a permission prompt blocks, and neither
// may stop the other. An app is only read when already running, so a closed app is never launched.
const MAC_APPS = ["com.apple.Music", "com.spotify.client"];

const macPauseScript = (app: string) => `on run
  if application id "${app}" is running then
    tell application id "${app}"
      if player state is playing then
        set pos to round (player position)
        pause
        return pos
      end if
    end tell
  end if
  return ""
end run`;

// The argument is the second we paused at.
const macResumeScript = (app: string) => `on run argv
  set pausedAt to (item 1 of argv) as integer
  if application id "${app}" is running then
    tell application id "${app}"
      if player state is paused and (player position - pausedAt) < 3 and (pausedAt - player position) < 3 then play
    end tell
  end if
end run`;

/** The last line for a player wins: the second one carries its position. */
const parseWindowsPlayers = (stdout: string): Player[] => {
  const players = new Map<string, Player>();
  for (const line of stdout.split("\n")) {
    try {
      const { id, position } = JSON.parse(line) as { id?: unknown; position?: unknown };
      if (typeof id !== "string") continue;
      players.set(id, { id, position: typeof position === "number" ? position : null });
    } catch {
      // A blank line, or one cut off by the timeout.
    }
  }
  return [...players.values()];
};

/** A number from a command's output, or null when it is missing or not a number. */
const parseNumber = (value: string | undefined): number | null => {
  const number = value?.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};

export const layer = Layer.effect(
  MediaPlayback,
  Effect.gen(function* () {
    const platform = yield* HostProcess.Platform;
    const kernelRelease = yield* HostProcess.KernelRelease;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const hostEnvironment = yield* HostProcess.Environment;
    const lock = yield* Semaphore.make(1);
    const holds = new Map<string, Hold>();
    let nextToken = 0;

    // A missing tool or a timeout reads as a failed command, never as an error for the recording.
    // Output printed before a timeout is kept: it names players that are already paused.
    const run = (command: string, args: readonly string[]) =>
      Effect.suspend(() => {
        let stdout = "";
        return Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(command, args, {
                stdin: "ignore",
                stderr: "ignore",
                env: hostEnvironment,
              }),
            );
            const [, exitCode] = yield* Effect.all(
              [
                handle.stdout.pipe(
                  Stream.decodeText(),
                  Stream.runForEach((chunk) => Effect.sync(() => (stdout += chunk))),
                ),
                handle.exitCode,
              ],
              { concurrency: "unbounded" },
            );
            return Number(exitCode);
          }),
        ).pipe(
          Effect.timeoutOrElse({ duration: COMMAND_TIMEOUT, orElse: () => Effect.succeed(-1) }),
          Effect.orElseSucceed(() => -1),
          Effect.map((exitCode) => ({ stdout, exitCode })),
        );
      });

    const powershell = (script: string) =>
      run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        encodeScript(script),
      ]);

    const windows: Backend = {
      pause: Effect.map(powershell(WINDOWS_PAUSE_SCRIPT), ({ stdout }) =>
        parseWindowsPlayers(stdout),
      ),
      resume: (players) => powershell(windowsResumeScript(players)).pipe(Effect.asVoid),
    };

    const osascript = (...args: string[]) => run("/usr/bin/osascript", ["-e", ...args]);
    const mac: Backend = {
      pause: Effect.forEach(
        MAC_APPS,
        (id) =>
          Effect.map(osascript(macPauseScript(id)), ({ stdout }) => {
            const seconds = parseNumber(stdout);
            return seconds === null ? [] : [{ id, position: seconds * 1000 }];
          }),
        { concurrency: "unbounded" },
      ).pipe(Effect.map((paused) => paused.flat())),
      resume: (players) =>
        Effect.forEach(
          players,
          ({ id, position }) => osascript(macResumeScript(id), String((position ?? 0) / 1000)),
          { concurrency: "unbounded", discard: true },
        ),
    };

    // playerctl reports positions in microseconds. The instance name tells two tabs of one
    // browser apart, where the player name would address only the first.
    const linux: Backend = {
      pause: Effect.gen(function* () {
        const listed = yield* run("playerctl", [
          "--all-players",
          "metadata",
          "--format",
          "{{playerInstance}}|{{status}}|{{position}}",
        ]);
        const paused: Player[] = [];
        for (const line of listed.stdout.split("\n")) {
          const [name, status, position] = line.split("|");
          if (!name || status !== "Playing") continue;
          const stopped = yield* run("playerctl", [`--player=${name}`, "pause"]);
          // A timeout (-1) may still have paused it, and resume checks before playing.
          if (stopped.exitCode > 0) continue;
          const microseconds = parseNumber(position);
          paused.push({ id: name, position: microseconds === null ? null : microseconds / 1000 });
        }
        return paused;
      }),
      resume: (players) =>
        Effect.forEach(
          players,
          (player) =>
            Effect.gen(function* () {
              const current = yield* run("playerctl", [
                `--player=${player.id}`,
                "metadata",
                "--format",
                "{{status}}|{{position}}",
              ]);
              const [status, position] = current.stdout.trim().split("|");
              const now = parseNumber(position);
              const touched =
                now !== null &&
                player.position !== null &&
                Math.abs(now / 1000 - player.position) > POSITION_TOLERANCE_MS;
              if (current.exitCode !== 0 || status !== "Paused" || touched) return;
              yield* run("playerctl", [`--player=${player.id}`, "play"]);
            }),
          { concurrency: "unbounded", discard: true },
        ),
    };

    const backend: Backend | null =
      platform === "win32"
        ? Number(kernelRelease.split(".")[2]) >= WINDOWS_MIN_BUILD
          ? windows
          : null
        : platform === "darwin"
          ? mac
          : platform === "linux"
            ? linux
            : null;

    // Linux needs playerctl. macOS and Windows need nothing beyond the OS.
    const available = yield* Effect.cached(
      platform === "linux"
        ? Effect.map(run("playerctl", ["--version"]), ({ exitCode }) => exitCode === 0)
        : Effect.succeed(backend !== null),
    );

    const resumeWhere = (match: (hold: Hold, token: string) => boolean) =>
      Effect.suspend(() => {
        const matching = [...holds].filter(([token, hold]) => match(hold, token));
        for (const [token] of matching) holds.delete(token);
        return Effect.forEach(
          matching,
          ([, hold]) => backend?.resume(hold.players) ?? Effect.void,
          {
            discard: true,
          },
        );
      });

    return MediaPlayback.of({
      available,
      pause: Effect.fn("MediaPlayback.pause")(function* (ownerId) {
        if (backend === null || !(yield* available)) return null;
        const players = yield* backend.pause;
        if (players.length === 0) return null;
        nextToken += 1;
        const token = String(nextToken);
        holds.set(token, { owner: ownerId, players });
        return token;
      }, lock.withPermits(1)),
      resume: Effect.fn("MediaPlayback.resume")(function* (token) {
        yield* resumeWhere((_, held) => held === token);
      }, lock.withPermits(1)),
      resumeOwner: Effect.fn("MediaPlayback.resumeOwner")(function* (ownerId) {
        yield* resumeWhere((hold) => hold.owner === ownerId);
      }, lock.withPermits(1)),
      resumeAll: lock
        .withPermits(1)(resumeWhere(() => true))
        .pipe(Effect.timeout(EXIT_RESUME_TIMEOUT), Effect.ignore),
    });
  }),
);
