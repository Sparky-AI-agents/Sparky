import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { SPARKY_PROJECT_FILE_NAME, type SparkyProjectFile } from "@sparky/contracts";
import { SparkyProjectFileFromJson } from "@sparky/shared/sparkyProjectFile";

const decodeSparkyProjectFileJson = Schema.decodeEffect(SparkyProjectFileFromJson);

export class SparkyProjectFileLoadError extends Schema.TaggedError<SparkyProjectFileLoadError>()(
  "SparkyProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${SPARKY_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class SparkyProjectFileLoader extends Context.Service<
  SparkyProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<SparkyProjectFile>>;
  }
>()("sparky/project/SparkyProjectFileLoader") {}

const logSparkyProjectFileLoadError = (error: SparkyProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: SparkyProjectFileLoader["Service"]["load"] = Effect.fn("SparkyProjectFileLoader.load")(
    function* (workspaceRoot) {
      const filePath = path.join(workspaceRoot, SPARKY_PROJECT_FILE_NAME);
      const raw = yield* fileSystem.readFileString(filePath).pipe(
        Effect.asSome,
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound"
              ? Effect.succeed(Option.none<string>())
              : logSparkyProjectFileLoadError(
                  new SparkyProjectFileLoadError({
                    operation: "read",
                    workspaceRoot,
                    filePath,
                    cause: error,
                  }),
                ).pipe(Effect.as(Option.none<string>())),
        }),
      );
      if (Option.isNone(raw)) {
        return Option.none<SparkyProjectFile>();
      }
      return yield* decodeSparkyProjectFileJson(raw.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logSparkyProjectFileLoadError(
              new SparkyProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<SparkyProjectFile>())),
        }),
      );
    },
  );

  return SparkyProjectFileLoader.of({ load });
});

export const layer = Layer.effect(SparkyProjectFileLoader, make);
