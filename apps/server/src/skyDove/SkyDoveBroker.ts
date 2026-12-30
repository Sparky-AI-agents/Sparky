/**
 * Decides which thread may use the desktop's screen, and carries its actions to the desktop app
 * over the private pipe it shares with browser automation. Remote clients cannot reach that pipe.
 */
import {
  SKYDOVE_RULE_MAX_CHARS,
  SKYDOVE_RULES_MAX,
  type SkyDoveCall,
  type SkyDoveResult,
  type SkyDoveSession,
  type ThreadId,
} from "@sparky/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as DesktopBrowserChannel from "../preview/DesktopBrowserChannel.ts";
import * as ServerSettings from "../serverSettings.ts";

const REPLY_TIMEOUT = "100 seconds";

const failed = (text: string): SkyDoveResult => ({ ok: false, text, images: [] });
const done = (text: string): SkyDoveResult => ({ ok: true, text, images: [] });

export interface SkyDoveBrokerShape {
  /** Whether the thread is SkyDove's session, open or not. Decides who sees the tools. */
  readonly isSessionThread: (threadId: ThreadId) => boolean;
  readonly call: (threadId: ThreadId, call: SkyDoveCall) => Effect.Effect<SkyDoveResult>;
  readonly remember: (threadId: ThreadId, rule: string) => Effect.Effect<SkyDoveResult>;
  readonly forget: (threadId: ThreadId, words: string) => Effect.Effect<SkyDoveResult>;
}

const unavailable = () => Effect.succeed(failed("SkyDove is not available on this server."));

export const SkyDoveBroker = Context.Reference<SkyDoveBrokerShape>("sparky/skyDove/SkyDoveBroker", {
  defaultValue: () => ({
    isSessionThread: () => false,
    call: unavailable,
    remember: unavailable,
    forget: unavailable,
  }),
});

const make = Effect.gen(function* () {
  const channel = yield* DesktopBrowserChannel.DesktopBrowserChannel;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  let session: SkyDoveSession | undefined;
  let sequence = 0;
  const pending = new Map<string, Deferred.Deferred<SkyDoveResult>>();

  yield* channel.skyDove.events.pipe(
    Stream.runForEach((event) => {
      if (event.type === "skyDoveResult") {
        const waiting = pending.get(event.requestId);
        return waiting ? Deferred.succeed(waiting, event.result) : Effect.void;
      }
      session = event.session;
      return session.open
        ? Effect.void
        : Effect.forEach(
            [...pending.values()],
            (waiting) => Deferred.succeed(waiting, failed("SkyDove was closed.")),
            { discard: true },
          );
    }),
    Effect.forkScoped,
  );

  /** Why the thread may not use SkyDove right now. */
  const refusal = Effect.fn("SkyDoveBroker.refusal")(function* (threadId: ThreadId) {
    if (!session?.open || session.threadId !== threadId) {
      return "Screen tools work only while SkyDove is open, and only in its own thread.";
    }
    const newest = yield* projections.getThreadRecords(threadId, ["messages"]).pipe(
      Effect.map(({ messages }) => messages.findLast((message) => message.role === "user")),
      Effect.orElseSucceed(() => undefined),
    );
    // A message from a remote client or another agent must not steer this computer.
    return newest && session.messageIds.includes(newest.id)
      ? undefined
      : "Screen tools answer only requests made from the SkyDove bar.";
  });

  const guarded = <E>(threadId: ThreadId, run: Effect.Effect<SkyDoveResult, E>) =>
    refusal(threadId).pipe(
      Effect.flatMap((reason) => (reason ? Effect.succeed(failed(reason)) : run)),
      Effect.orElseSucceed(() => failed("SkyDove could not save that.")),
    );

  const send = Effect.fn("SkyDoveBroker.send")(function* (call: SkyDoveCall) {
    const requestId = `skydove-${++sequence}`;
    const result = yield* Deferred.make<SkyDoveResult>();
    pending.set(requestId, result);
    yield* channel.skyDove.send({ type: "skyDoveTool", requestId, call });
    return yield* Deferred.await(result).pipe(
      Effect.timeoutOption(REPLY_TIMEOUT),
      Effect.map(Option.getOrElse(() => failed("The desktop app did not answer."))),
      Effect.ensuring(Effect.sync(() => pending.delete(requestId))),
    );
  });

  const saveRules = (change: (rules: ReadonlyArray<string>) => ReadonlyArray<string>) =>
    settings.getSettings.pipe(
      Effect.flatMap(({ skyDove }) => {
        const rules = change(skyDove.rules).slice(-SKYDOVE_RULES_MAX);
        return settings
          .updateSettings({ skyDove: { rules } })
          .pipe(Effect.as(done(`${rules.length} rules are remembered.`)));
      }),
    );

  return {
    isSessionThread: (threadId) => session?.threadId === threadId,
    call: (threadId, call) => guarded(threadId, send(call)),
    remember: (threadId, rule) => {
      const trimmed = rule.trim().slice(0, SKYDOVE_RULE_MAX_CHARS);
      return guarded(
        threadId,
        saveRules((rules) => [...rules.filter((entry) => entry !== trimmed), trimmed]),
      );
    },
    forget: (threadId, words) => {
      const needle = words.trim().toLowerCase();
      return guarded(
        threadId,
        saveRules((rules) => rules.filter((entry) => !entry.toLowerCase().includes(needle))),
      );
    },
  } satisfies SkyDoveBrokerShape;
});

export const layer = Layer.effect(SkyDoveBroker, make);
