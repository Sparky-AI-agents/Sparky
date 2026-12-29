import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as MediaPlayback from "../../speech/MediaPlayback.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const mediaPlaybackAvailable = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.MEDIA_PLAYBACK_AVAILABLE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.mediaPlayback.available")(function* () {
    return yield* (yield* MediaPlayback.MediaPlayback).available;
  }),
});

export const mediaPlaybackPause = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.MEDIA_PLAYBACK_PAUSE_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.mediaPlayback.pause")(function* (_, event) {
    const playback = yield* MediaPlayback.MediaPlayback;
    const owner = event?.sender.id ?? 0;
    // Watched first, so a reload during the pause still resumes it.
    yield* watchOwner(owner);
    return yield* playback.pause(owner);
  }),
});

export const mediaPlaybackResume = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.MEDIA_PLAYBACK_RESUME_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(64)),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.mediaPlayback.resume")(function* (token) {
    return yield* (yield* MediaPlayback.MediaPlayback).resume(token);
  }),
});

// Owners whose page or window went away while dictating must not leave media paused.
const watchedOwners = new Set<number>();

const watchOwner = Effect.fn("desktop.ipc.mediaPlayback.watchOwner")(function* (owner: number) {
  const playback = yield* MediaPlayback.MediaPlayback;
  const contents = Electron.webContents.fromId(owner);
  if (contents === undefined || watchedOwners.has(owner)) return;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  watchedOwners.add(owner);
  const resume = () => runFork(playback.resumeOwner(owner));
  // A reload ends the page's recording. Frames loading inside the page do not.
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) resume();
  });
  contents.once("destroyed", () => {
    watchedOwners.delete(owner);
    resume();
  });
});
