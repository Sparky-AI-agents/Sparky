import {
  makeThreadMessageOutboxStore,
  ThreadTriageOutboxStorageError,
} from "@sparky/client-runtime/platform";
import * as Effect from "effect/Effect";

const KEY = "sparky:thread-message-outbox";

/** In localStorage, so tabs share it and clearing the environment cache keeps unsent messages. */
export const browserThreadMessageOutboxStore = makeThreadMessageOutboxStore((next) =>
  Effect.try({
    try: () => {
      const value = next(window.localStorage.getItem(KEY));
      if (value !== null) window.localStorage.setItem(KEY, value);
    },
    catch: (cause) => new ThreadTriageOutboxStorageError({ cause }),
  }),
);
