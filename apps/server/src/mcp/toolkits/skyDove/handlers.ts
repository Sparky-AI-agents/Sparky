import type { SkyDoveCall } from "@sparky/contracts";
import * as Effect from "effect/Effect";

import * as SkyDoveBroker from "../../../skyDove/SkyDoveBroker.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { SkyDoveToolkit } from "./tools.ts";

const callingThread = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) => McpInvocationContext.requireThreadScope(scope, "SkyDove")),
  Effect.map(({ thread }) => thread.threadId),
);

export const layer = McpToolAccess.toLayer(
  SkyDoveToolkit,
  Effect.gen(function* () {
    const broker = yield* SkyDoveBroker.SkyDoveBroker;
    /** Turns one tool's parameters into the desktop call it names. */
    const screen = <P>(toCall: (input: P) => SkyDoveCall) =>
      McpToolAccess.actsAsCaller((input: P) =>
        callingThread.pipe(Effect.flatMap((threadId) => broker.call(threadId, toCall(input)))),
      );
    return {
      skydove_look: screen(() => ({ tool: "look" })),
      skydove_controls: screen(() => ({ tool: "controls" })),
      skydove_look_through: screen(
        (input: { readonly x: number; readonly y: number; readonly pages?: number }) => ({
          tool: "look_through",
          ...input,
        }),
      ),
      skydove_click: screen(
        (input: {
          readonly x: number;
          readonly y: number;
          readonly button?: "left" | "right" | "middle";
          readonly count?: number;
        }) => ({ tool: "click", ...input }),
      ),
      skydove_click_name: screen((input: { readonly name: string; readonly right?: boolean }) => ({
        tool: "click_name",
        ...input,
      })),
      skydove_point_at: screen((input: { readonly x: number; readonly y: number }) => ({
        tool: "point_at",
        ...input,
      })),
      skydove_scroll: screen(
        (input: { readonly x: number; readonly y: number; readonly notches: number }) => ({
          tool: "scroll",
          ...input,
        }),
      ),
      skydove_drag: screen(
        (input: {
          readonly x1: number;
          readonly y1: number;
          readonly x2: number;
          readonly y2: number;
        }) => ({ tool: "drag", ...input }),
      ),
      skydove_press: screen((input: { readonly keys: string }) => ({ tool: "press", ...input })),
      skydove_type_text: screen((input: { readonly text: string; readonly replace?: boolean }) => ({
        tool: "type_text",
        ...input,
      })),
      skydove_open_program: screen(
        (input: { readonly name: string; readonly new_window?: boolean }) => ({
          tool: "open_program",
          ...input,
        }),
      ),
      skydove_open_folder: screen((input: { readonly name: string }) => ({
        tool: "open_folder",
        ...input,
      })),
      skydove_switch_window: screen((input: { readonly name: string }) => ({
        tool: "switch_window",
        ...input,
      })),
      skydove_close_window: screen(
        (input: { readonly name: string; readonly all_of_them?: boolean }) => ({
          tool: "close_window",
          ...input,
        }),
      ),
      skydove_close_tab: screen((input: { readonly name: string }) => ({
        tool: "close_tab",
        ...input,
      })),
      skydove_minimize: screen((input: { readonly name: string }) => ({
        tool: "minimize",
        ...input,
      })),
      skydove_maximize: screen((input: { readonly name: string }) => ({
        tool: "maximize",
        ...input,
      })),
      skydove_side_by_side: screen((input: { readonly left: string; readonly right: string }) => ({
        tool: "side_by_side",
        ...input,
      })),
      skydove_write_on_screen: screen(
        (input: {
          readonly x: number;
          readonly y: number;
          readonly text: string;
          readonly big?: boolean;
        }) => ({ tool: "write_on_screen", ...input }),
      ),
      skydove_draw_on_screen: screen(
        (input: { readonly points: ReadonlyArray<readonly [number, number]> }) => ({
          tool: "draw_on_screen",
          points: input.points,
        }),
      ),
      skydove_clear_notes: screen(() => ({ tool: "clear_notes" })),
      skydove_pause_listening: screen(() => ({ tool: "pause_listening" })),
      skydove_close: screen(() => ({ tool: "close" })),
      skydove_remember: McpToolAccess.actsAsCaller(({ rule }: { readonly rule: string }) =>
        callingThread.pipe(Effect.flatMap((threadId) => broker.remember(threadId, rule))),
      ),
      skydove_forget: McpToolAccess.actsAsCaller(({ words }: { readonly words: string }) =>
        callingThread.pipe(Effect.flatMap((threadId) => broker.forget(threadId, words))),
      ),
    };
  }),
);
