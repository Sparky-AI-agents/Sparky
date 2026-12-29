import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ElectronApp from "../../electron/ElectronApp.ts";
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
    const token = yield* playback.pause(owner);
    if (token !== null) yield* watchOwner(owner);
    return token;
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
  watchedOwners.add(owner);
  const resume = () => Effect.runFork(playback.resumeOwner(owner));
  // A reload ends the recording the page was running, so resume before the new page starts.
  contents.on("did-start-loading", resume);
  contents.once("destroyed", () => {
    watchedOwners.delete(owner);
    resume();
  });
});

export const installMediaPlayback = Effect.fn("desktop.ipc.installMediaPlayback")(function* () {
  const app = yield* ElectronApp.ElectronApp;
  const playback = yield* MediaPlayback.MediaPlayback;
  yield* app.on("before-quit", () => Effect.runFork(playback.resumeAll));
});
