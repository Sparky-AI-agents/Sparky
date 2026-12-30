import {
  DesktopGameModePictureSchema,
  DesktopGameModeSavedSchema,
  DesktopGameModeSpeechSchema,
  DesktopGameModeStartedSchema,
  DesktopGameModeSummarySchema,
  DesktopGameModeTargetSchema,
  DesktopGameModeWindowSchema,
} from "@sparky/contracts";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as GameMode from "../../gameMode/GameMode.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const listWindows = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_LIST_WINDOWS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopGameModeWindowSchema),
  handler: Effect.fn("desktop.ipc.gameMode.listWindows")(function* () {
    return yield* (yield* GameMode.GameMode).listWindows();
  }),
});

export const start = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_START_CHANNEL,
  payload: DesktopGameModeTargetSchema,
  result: DesktopGameModeStartedSchema,
  handler: Effect.fn("desktop.ipc.gameMode.start")(function* (target, event) {
    const gameMode = yield* GameMode.GameMode;
    const owner = event ? Electron.webContents.fromId(event.sender.id) : undefined;
    if (!owner) return yield* Effect.die(new Error("Game mode needs the app window."));
    return yield* gameMode.start(owner, target);
  }),
});

export const mark = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_MARK_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.gameMode.mark")(function* () {
    yield* (yield* GameMode.GameMode).mark();
  }),
});

export const stop = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_STOP_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(DesktopGameModeSummarySchema),
  handler: Effect.fn("desktop.ipc.gameMode.stop")(function* () {
    return yield* (yield* GameMode.GameMode).stop();
  }),
});

export const setMicrophone = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_SET_MICROPHONE_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.gameMode.setMicrophone")(function* (on) {
    yield* (yield* GameMode.GameMode).setMicrophone(on);
  }),
});

export const addSpeech = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_ADD_SPEECH_CHANNEL,
  payload: DesktopGameModeSpeechSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.gameMode.addSpeech")(function* ({ atMs, text }) {
    yield* (yield* GameMode.GameMode).addSpeech(atMs, text);
  }),
});

export const addPicture = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_ADD_PICTURE_CHANNEL,
  payload: DesktopGameModePictureSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.gameMode.addPicture")(function* ({ requestId, data }) {
    yield* (yield* GameMode.GameMode).addPicture(requestId, data);
  }),
});

export const save = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_SAVE_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(DesktopGameModeSavedSchema),
  handler: Effect.fn("desktop.ipc.gameMode.save")(function* () {
    return yield* (yield* GameMode.GameMode).save();
  }),
});

export const close = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GAME_MODE_CLOSE_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.gameMode.close")(function* (keep) {
    yield* (yield* GameMode.GameMode).close(keep);
  }),
});
