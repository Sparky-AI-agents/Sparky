import {
  makeThreadMessageOutboxStore,
  makeThreadTriageOutboxStore,
  type OutboxModify,
  ThreadTriageOutboxStorageError,
} from "@sparky/client-runtime/platform";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

const KEY = "sparky:thread-triage-outbox";

/** In localStorage, so tabs share it and clearing the environment cache keeps unsynced changes. */
const localStorageModify =
  (key: string): OutboxModify =>
  (next) =>
    Effect.try({
      try: () => {
        const value = next(window.localStorage.getItem(key));
        if (value !== null) window.localStorage.setItem(key, value);
      },
      catch: (cause) => new ThreadTriageOutboxStorageError({ cause }),
    });

export const browserThreadMessageOutboxStore = makeThreadMessageOutboxStore(
  localStorageModify("sparky:thread-message-outbox"),
);

export const browserThreadTriageOutboxStore = makeThreadTriageOutboxStore(
  localStorageModify(KEY),
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = (event: StorageEvent) => {
          if (event.key === KEY || event.key === null) Queue.offerUnsafe(queue, undefined);
        };
        window.addEventListener("storage", listener);
        return listener;
      }),
      (listener) => Effect.sync(() => window.removeEventListener("storage", listener)),
    ).pipe(Effect.asVoid),
  ),
);
