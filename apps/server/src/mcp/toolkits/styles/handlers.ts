import { OrchestratorMcpFailure, type SavedStyleError } from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as StyleShelf from "../../../styles/StyleShelf.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { StylesToolkit } from "./tools.ts";

const styleFailure = (error: SavedStyleError) =>
  new OrchestratorMcpFailure({
    code: error.cause === undefined ? "invalid_request" : "orchestration_error",
    message: error.message,
  });

const linkedCallers = { refused: "change this environment's saved styles" };

export const layer = McpToolAccess.toLayer(StylesToolkit, {
  sparky_style_save: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const styles = yield* StyleShelf.StyleShelf;
        const { directions: _, ...saved } = yield* styles
          .save(input)
          .pipe(Effect.mapError(styleFailure));
        return saved;
      }),
    { linkedCallers },
  ),
  sparky_style_read: McpToolAccess.reads(({ name }) =>
    Effect.gen(function* () {
      const styles = yield* StyleShelf.StyleShelf;
      if (name === undefined) {
        return { styles: yield* styles.list().pipe(Effect.mapError(styleFailure)) };
      }
      const style = yield* styles.read(name).pipe(Effect.mapError(styleFailure));
      if (Option.isNone(style)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `No saved style is named "${name}". Call without a name to list them.`,
        });
      }
      return { style: style.value };
    }),
  ),
  sparky_style_delete: McpToolAccess.writes(
    ({ name }) =>
      Effect.gen(function* () {
        const styles = yield* StyleShelf.StyleShelf;
        return { deleted: yield* styles.remove(name).pipe(Effect.mapError(styleFailure)) };
      }),
    { linkedCallers },
  ),
});
