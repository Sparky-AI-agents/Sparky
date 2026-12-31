import { OrchestratorMcpFailure, SkyDoveResult } from "@sparky/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  success: SkyDoveResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

const X = Schema.Int.annotate({ description: "Pixels from the left of the last screenshot." });
const Y = Schema.Int.annotate({ description: "Pixels from the top of the last screenshot." });
const Name = Schema.String.annotate({ description: "Words from the window or control name." });

/** The user opened SkyDove to have these used, so no provider prompts for them. */
const make = <Name extends string, Fields extends Schema.Struct.Fields>(
  name: Name,
  description: string,
  fields: Fields,
) =>
  Tool.make(name, { ...shared, description, parameters: Schema.Struct(fields) })
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideSkyDove);

/** No `parameters`: an empty `Schema.Struct({})` is not advertised as an object, which MCP requires. */
const makeBare = <Name extends string>(name: Name, description: string) =>
  Tool.make(name, { ...shared, description })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideSkyDove);

/** Like `makeBare`, for an action that changes what SkyDove shows or does, so it is not read-only. */
const makeAction = <Name extends string>(name: Name, description: string) =>
  Tool.make(name, { ...shared, description })
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideSkyDove);

export const SkyDoveToolkit = Toolkit.make(
  makeBare("skydove_look", "Take a screenshot of the user's screen."),
  makeBare("skydove_controls", "List what can be clicked or typed into, with positions."),
  make(
    "skydove_look_through",
    "Scroll a whole list or page from the top to its end and return every name on it, with a few pictures. Use it before answering about a list.",
    { x: X, y: Y, pages: Schema.optionalKey(Schema.Int) },
  ),
  make("skydove_click", "Click a point of the last screenshot.", {
    x: X,
    y: Y,
    button: Schema.optionalKey(Schema.Literals(["left", "right", "middle"])),
    count: Schema.optionalKey(Schema.Int),
  }),
  make("skydove_click_name", "Click the one control that has this name.", {
    name: Name,
    right: Schema.optionalKey(Schema.Boolean),
  }),
  make("skydove_point_at", "Move the mouse to a point to show it, without clicking.", {
    x: X,
    y: Y,
  }),
  make("skydove_scroll", "Scroll at a point. Positive notches scroll up.", {
    x: X,
    y: Y,
    notches: Schema.Int,
  }),
  make("skydove_drag", "Drag from one point to another.", { x1: X, y1: Y, x2: X, y2: Y }),
  make("skydove_press", "Press a key or shortcut, such as enter or ctrl+l.", {
    keys: Schema.String,
  }),
  make("skydove_type_text", "Type into the focused text box. `replace` selects all first.", {
    text: Schema.String,
    replace: Schema.optionalKey(Schema.Boolean),
  }),
  make(
    "skydove_open_program",
    "Switch to a program, or start it from the Start menu. Also opens an https address.",
    { name: Name, new_window: Schema.optionalKey(Schema.Boolean) },
  ),
  make(
    "skydove_open_folder",
    "Open downloads, documents, desktop, pictures, videos, music or a folder path.",
    { name: Schema.String },
  ),
  make("skydove_switch_window", "Bring a window to the front.", { name: Name }),
  make("skydove_close_window", "Close the window the user named. Nothing else.", {
    name: Name,
    all_of_them: Schema.optionalKey(Schema.Boolean),
  }),
  make("skydove_close_tab", "Close one browser or editor tab. Prefer it to closing a window.", {
    name: Name,
  }),
  make("skydove_minimize", "Minimize a window.", { name: Name }),
  make("skydove_maximize", "Maximize a window.", { name: Name }),
  make("skydove_side_by_side", "Put two windows next to each other.", { left: Name, right: Name }),
  make("skydove_write_on_screen", "Write a short blue note on the screen at a point.", {
    x: X,
    y: Y,
    text: Schema.String,
    big: Schema.optionalKey(Schema.Boolean),
  }),
  make(
    "skydove_draw_on_screen",
    "Draw a blue line through points of the last screenshot, to show the user where to look. It fades by itself.",
    {
      points: Schema.Array(Schema.Tuple([X, Y])).check(
        Schema.isMinLength(2),
        Schema.isMaxLength(200),
      ),
    },
  ),
  makeAction(
    "skydove_clear_notes",
    "Remove every blue note and drawing SkyDove has put on the screen.",
  ),
  makeAction(
    "skydove_pause_listening",
    "Stop listening to the user's voice once your answer is in. Use it only when the user asks SkyDove to stop listening.",
  ),
  makeAction(
    "skydove_close",
    "Close SkyDove once your answer is in. Use it only when the user asks SkyDove to close.",
  ),
  make(
    "skydove_remember",
    "Remember a rule for future tasks when the user corrects you or states a preference.",
    { rule: Schema.String },
  ),
  make("skydove_forget", "Drop remembered rules that contain these words.", {
    words: Schema.String,
  }),
);
