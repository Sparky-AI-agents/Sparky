import {
  SKYDOVE_FRAME_NAME,
  SkyDoveMenu,
  SkyDoveNote,
  SkyDoveSession,
  SkyDoveTaskContext,
} from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopSkyDove from "../../skyDove/SkyDove.ts";
import * as DesktopWindow from "../../window/DesktopWindow.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const setSession = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SKYDOVE_SET_SESSION_CHANNEL,
  payload: SkyDoveSession,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.skyDove.setSession")(function* (session) {
    yield* (yield* DesktopSkyDove.DesktopSkyDove).setSession(session);
  }),
});

export const halt = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SKYDOVE_HALT_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.skyDove.halt")(function* () {
    yield* (yield* DesktopSkyDove.DesktopSkyDove).halt;
  }),
});

export const capture = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SKYDOVE_CAPTURE_CHANNEL,
  payload: Schema.Void,
  result: SkyDoveTaskContext,
  handler: Effect.fn("desktop.ipc.skyDove.capture")(function* () {
    return yield* (yield* DesktopSkyDove.DesktopSkyDove).capture;
  }),
});

export const note = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SKYDOVE_NOTE_CHANNEL,
  payload: Schema.NullOr(SkyDoveNote),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.skyDove.note")(function* (value) {
    yield* (yield* DesktopSkyDove.DesktopSkyDove).note(value);
  }),
});

export const focus = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SKYDOVE_FOCUS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.skyDove.focus")(function* () {
    const bar = yield* (yield* DesktopWindow.DesktopWindow).threadPopout(SKYDOVE_FRAME_NAME);
    if (Option.isNone(bar)) return;
    yield* Effect.sync(() => {
      bar.value.setFocusable(true);
      bar.value.focus();
    });
  }),
});

export const menu = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SKYDOVE_MENU_CHANNEL,
  payload: SkyDoveMenu,
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.skyDove.menu")(function* (value) {
    return yield* (yield* DesktopSkyDove.DesktopSkyDove).menu(value);
  }),
});
