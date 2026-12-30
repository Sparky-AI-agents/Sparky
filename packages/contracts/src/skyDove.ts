import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** The pop-out name the desktop app opens as the SkyDove bar. */
export const SKYDOVE_FRAME_NAME = "sparky-skydove";
export const SKYDOVE_RULE_MAX_CHARS = 240;
export const SKYDOVE_RULES_MAX = 100;

export const SkyDoveRule = TrimmedNonEmptyString.check(Schema.isMaxLength(SKYDOVE_RULE_MAX_CHARS));

const Point = { x: Schema.Int, y: Schema.Int };
const Name = { name: TrimmedNonEmptyString };

/** What the desktop app does on the screen. Points are pixels of the last screenshot. */
export const SkyDoveCall = Schema.Union([
  Schema.Struct({ tool: Schema.Literal("look") }),
  Schema.Struct({ tool: Schema.Literal("controls") }),
  Schema.Struct({
    tool: Schema.Literal("look_through"),
    ...Point,
    pages: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    tool: Schema.Literal("click"),
    ...Point,
    button: Schema.optionalKey(Schema.Literals(["left", "right", "middle"])),
    count: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    tool: Schema.Literal("click_name"),
    ...Name,
    right: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ tool: Schema.Literal("point_at"), ...Point }),
  Schema.Struct({ tool: Schema.Literal("scroll"), ...Point, notches: Schema.Int }),
  Schema.Struct({
    tool: Schema.Literal("drag"),
    x1: Schema.Int,
    y1: Schema.Int,
    x2: Schema.Int,
    y2: Schema.Int,
  }),
  Schema.Struct({ tool: Schema.Literal("press"), keys: TrimmedNonEmptyString }),
  Schema.Struct({
    tool: Schema.Literal("type_text"),
    text: Schema.String,
    replace: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    tool: Schema.Literal("open_program"),
    ...Name,
    new_window: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ tool: Schema.Literal("open_folder"), ...Name }),
  Schema.Struct({ tool: Schema.Literal("switch_window"), ...Name }),
  Schema.Struct({
    tool: Schema.Literal("close_window"),
    ...Name,
    all_of_them: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ tool: Schema.Literal("close_tab"), ...Name }),
  Schema.Struct({ tool: Schema.Literal("minimize"), ...Name }),
  Schema.Struct({ tool: Schema.Literal("maximize"), ...Name }),
  Schema.Struct({
    tool: Schema.Literal("side_by_side"),
    left: TrimmedNonEmptyString,
    right: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    tool: Schema.Literal("write_on_screen"),
    ...Point,
    text: TrimmedNonEmptyString,
    big: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type SkyDoveCall = typeof SkyDoveCall.Type;

export const SkyDoveImage = Schema.Struct({
  data: Schema.String,
  mimeType: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
});
export type SkyDoveImage = typeof SkyDoveImage.Type;

export const SkyDoveResult = Schema.Struct({
  ok: Schema.Boolean,
  text: Schema.String,
  images: Schema.Array(SkyDoveImage),
});
export type SkyDoveResult = typeof SkyDoveResult.Type;

/** SkyDove's open session, as the desktop app reports it. */
export const SkyDoveSession = Schema.Struct({
  threadId: ThreadId,
  open: Schema.Boolean,
  /** Messages the SkyDove bar sent. The tools answer only while one of them is the newest. */
  messageIds: Schema.Array(Schema.String),
});
export type SkyDoveSession = typeof SkyDoveSession.Type;

/** What the SkyDove bar sends the desktop app for each task. */
export const SkyDoveTaskContext = Schema.Struct({
  image: Schema.NullOr(SkyDoveImage),
  /** Open windows and visible controls. */
  text: Schema.String,
});
export type SkyDoveTaskContext = typeof SkyDoveTaskContext.Type;

/** The "…" menu of the bar: model choices, Settings and Close. The answer is the chosen item's id. */
export const SkyDoveMenu = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: TrimmedNonEmptyString,
      label: TrimmedNonEmptyString,
      kind: Schema.Literals(["radio", "action", "separator"]),
      checked: Schema.Boolean,
    }),
  ),
});
export type SkyDoveMenu = typeof SkyDoveMenu.Type;

export const SkyDoveNote = Schema.Struct({
  text: Schema.String,
  big: Schema.optionalKey(Schema.Boolean),
});
export type SkyDoveNote = typeof SkyDoveNote.Type;
