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
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$manager = Wait-WinRt ($managerType::RequestAsync()) $managerType
`;

const WINDOWS_PAUSE_SCRIPT = `${WINDOWS_PRELUDE}
$paused = New-Object System.Collections.ArrayList
foreach ($session in $manager.GetSessions()) {
  try {
    if ($session.GetPlaybackInfo().PlaybackStatus.ToString() -ne 'Playing') { continue }
    if (-not (Wait-WinRt ($session.TryPauseAsync()) ([bool]))) { continue }
    $position = $null
    try { $position = [math]::Round($session.GetTimelineProperties().Position.TotalMilliseconds) } catch {}
    [void]$paused.Add(@{ id = $session.SourceAppUserModelId; position = $position })
  } catch {}
}
ConvertTo-Json -InputObject @($paused) -Compress
`;

const windowsResumeScript = (players: readonly Player[]) => `${WINDOWS_PRELUDE}
$json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodeData(players)}'))
$items = @(ConvertFrom-Json $json)
foreach ($item in $items) {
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

// Music and Spotify are only read when already running, so a closed app is never launched.
const MAC_PAUSE_SCRIPT = `on run
  set out to ""
  if application id "com.apple.Music" is running then
    tell application id "com.apple.Music"
      if player state is playing then
        set pos to round (player position)
        pause
        set out to out & "com.apple.Music " & pos & linefeed
      end if
    end tell
  end if
  if application id "com.spotify.client" is running then
    tell application id "com.spotify.client"
      if player state is playing then
        set pos to round (player position)
        pause
        set out to out & "com.spotify.client " & pos & linefeed
      end if
    end tell
  end if
  return out
end run`;

// Arguments are the seconds we paused each app at, or -1 for an app we did not pause.
const MAC_RESUME_SCRIPT = `on run argv
  set musicAt to (item 1 of argv) as integer
  set spotifyAt to (item 2 of argv) as integer
  if musicAt >= 0 and application id "com.apple.Music" is running then
    tell application id "com.apple.Music"
      if player state is paused and (player position - musicAt) < 3 and (musicAt - player position) < 3 then play
    end tell
  end if
  if spotifyAt >= 0 and application id "com.spotify.client" is running then
    tell application id "com.spotify.client"
      if player state is paused and (player position - spotifyAt) < 3 and (spotifyAt - player position) < 3 then play
    end tell
  end if
end run`;

const MAC_MUSIC = "com.apple.Music";
const MAC_SPOTIFY = "com.spotify.client";

/** Lines of `name seconds` from the AppleScript pause; anything else is ignored. */
const parseMacPlayers = (stdout: string): Player[] =>
  stdout.split("\n").flatMap((line) => {
    const [id, seconds, extra] = line.trim().split(" ");
    if (extra !== undefined || (id !== MAC_MUSIC && id !== MAC_SPOTIFY)) return [];
    const value = Number(seconds);
    return seconds !== undefined && Number.isInteger(value) ? [{ id, position: value * 1000 }] : [];
  });

const parseWindowsPlayers = (stdout: string): Player[] => {
  if (stdout.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item: { id?: unknown; position?: unknown }) =>
      typeof item.id === "string"
        ? [{ id: item.id, position: typeof item.position === "number" ? item.position : null }]
        : [],
    );
  } catch {
    return [];
  }
};

/** A number from a command's output, or null when it is missing or not a number. */
const parseNumber = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === "") return null;
  const number = Number(value);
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
    let playerctlInstalled: boolean | undefined;

    // A missing tool or a timeout reads as a failed command, never as an error for the recording.
    const run = (command: string, args: readonly string[]) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(command, args, { stdin: "ignore", env: hostEnvironment }),
          );
          const [stdout, exitCode] = yield* Effect.all(
            [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
            { concurrency: "unbounded" },
          );
          return { stdout, exitCode: Number(exitCode) };
        }),
      ).pipe(
        Effect.timeoutOrElse({
          duration: COMMAND_TIMEOUT,
          orElse: () => Effect.succeed({ stdout: "", exitCode: -1 }),
        }),
        Effect.catch(() => Effect.succeed({ stdout: "", exitCode: -1 })),
      );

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
      pause: Effect.map(powershell(WINDOWS_PAUSE_SCRIPT), ({ stdout, exitCode }) =>
        exitCode === 0 ? parseWindowsPlayers(stdout) : [],
      ),
      resume: (players) =>
        players.length === 0
          ? Effect.void
          : powershell(windowsResumeScript(players)).pipe(Effect.asVoid),
    };

    const mac: Backend = {
      pause: Effect.map(
        run("/usr/bin/osascript", ["-e", MAC_PAUSE_SCRIPT]),
        ({ stdout, exitCode }) => (exitCode === 0 ? parseMacPlayers(stdout) : []),
      ),
      resume: (players) => {
        if (players.length === 0) return Effect.void;
        const at = (id: string) => {
          const found = players.find((player) => player.id === id);
          return found?.position == null ? "-1" : String(found.position / 1000);
        };
        return run("/usr/bin/osascript", [
          "-e",
          MAC_RESUME_SCRIPT,
          at(MAC_MUSIC),
          at(MAC_SPOTIFY),
        ]).pipe(Effect.asVoid);
      },
    };

    // playerctl reports positions in microseconds.
    const linux: Backend = {
      pause: Effect.gen(function* () {
        const listed = yield* run("playerctl", [
          "--all-players",
          "metadata",
          "--format",
          "{{playerName}}|{{status}}|{{position}}",
        ]);
        const paused: Player[] = [];
        if (listed.exitCode !== 0) return paused;
        for (const line of listed.stdout.split("\n")) {
          const [name, status, position] = line.split("|");
          if (!name || status !== "Playing") continue;
          const stopped = yield* run("playerctl", [`--player=${name}`, "pause"]);
          if (stopped.exitCode !== 0) continue;
          const microseconds = parseNumber(position);
          paused.push({ id: name, position: microseconds === null ? null : microseconds / 1000 });
        }
        return paused;
      }),
      resume: (players) =>
        Effect.gen(function* () {
          for (const player of players) {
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
            if (current.exitCode !== 0 || status !== "Paused" || touched) continue;
            yield* run("playerctl", [`--player=${player.id}`, "play"]);
          }
        }),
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
    const available = Effect.gen(function* () {
      if (backend === null) return false;
      if (platform !== "linux") return true;
      if (playerctlInstalled === undefined) {
        playerctlInstalled = (yield* run("playerctl", ["--version"])).exitCode === 0;
      }
      return playerctlInstalled;
    });

    const resumeWhere = (match: (hold: Hold) => boolean) =>
      Effect.suspend(() => {
        const matching = [...holds].filter(([, hold]) => match(hold));
        for (const [token] of matching) holds.delete(token);
        return Effect.forEach(
          matching,
          ([, hold]) => (backend === null ? Effect.void : backend.resume(hold.players)),
          { discard: true },
        );
      });

    const service = MediaPlayback.of({
      available,
      pause: (ownerId) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            if (backend === null || !(yield* available)) return null;
            const players = yield* backend.pause;
            if (players.length === 0) return null;
            nextToken += 1;
            const token = String(nextToken);
            holds.set(token, { owner: ownerId, players });
            return token;
          }),
        ),
      resume: (token) => lock.withPermits(1)(resumeWhere((hold) => holds.get(token) === hold)),
      resumeOwner: (ownerId) => lock.withPermits(1)(resumeWhere((hold) => hold.owner === ownerId)),
      resumeAll: lock.withPermits(1)(resumeWhere(() => true)),
    });

    yield* Effect.addFinalizer(() => service.resumeAll);
    return service;
  }),
);
