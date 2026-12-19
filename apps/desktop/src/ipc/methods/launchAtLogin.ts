import {
  DesktopLaunchAtLoginSetInputSchema,
  DesktopLaunchAtLoginStateSchema,
} from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopLaunchAtLogin from "../../app/DesktopLaunchAtLogin.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const getLaunchAtLoginState = makeIpcMethod({
  channel: IpcChannels.LAUNCH_AT_LOGIN_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopLaunchAtLoginStateSchema,
  handler: Effect.fn("desktop.ipc.launchAtLogin.getState")(function* () {
    return yield* (yield* DesktopLaunchAtLogin.DesktopLaunchAtLogin).state;
  }),
});

export const setLaunchAtLogin = makeIpcMethod({
  channel: IpcChannels.LAUNCH_AT_LOGIN_SET_CHANNEL,
  payload: DesktopLaunchAtLoginSetInputSchema,
  result: DesktopLaunchAtLoginStateSchema,
  handler: Effect.fn("desktop.ipc.launchAtLogin.set")(function* (input) {
    return yield* (yield* DesktopLaunchAtLogin.DesktopLaunchAtLogin).set(input);
  }),
});
