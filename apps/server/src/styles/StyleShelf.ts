import {
  type OrchestrationMessageContext,
  SAVED_STYLE_LIMITS,
  type SavedStyle,
  SavedStyleError,
  SavedStyleId,
  type SavedStyleSummary,
} from "@sparky/contracts";
import { writeFileStringAtomically } from "@sparky/shared/atomicWrite";
import {
  collectComposerContextReferences,
  projectComposerContextForProvider,
  savedStyleIdFromContextId,
  toComposerContextId,
} from "@sparky/shared/composerContextReferences";
import { imageMimeTypeFromBytes } from "@sparky/shared/image";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

const StyleFile = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    name: Schema.String,
    description: Schema.String,
    directions: Schema.String,
    pictures: Schema.Array(Schema.String),
  }),
);
const decodeStyleFile = Schema.decodeUnknownEffect(StyleFile);
const encodeStyleFile = Schema.encodeEffect(StyleFile);
const isStyleId = Schema.is(SavedStyleId);

const STYLE_FILE_NAME = /^style-([a-z0-9_-]{1,80})\.json$/;
const PICTURE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/**
 * The file-safe id of a style name, which is also its own id. A name that ASCII
 * cannot spell gets a digest so two of them never share a file.
 */
export function savedStyleId(name: string): string {
  const normalized = name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const slug = normalized
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");
  if (slug && /^[\x20-\x7e]*$/.test(normalized)) return slug;
  return toComposerContextId(`style ${normalized}`).replace(/[^a-z0-9]+/g, "-");
}

export interface SaveStyleInput {
  readonly name: string;
  readonly description: string;
  readonly directions: string;
  /** Absolute paths of images to keep a copy of. */
  readonly pictures?: ReadonlyArray<string> | undefined;
  readonly replace?: boolean | undefined;
}

export interface StyleShelfShape {
  readonly list: () => Effect.Effect<ReadonlyArray<SavedStyleSummary>, SavedStyleError>;
  readonly read: (nameOrId: string) => Effect.Effect<Option.Option<SavedStyle>, SavedStyleError>;
  readonly save: (input: SaveStyleInput) => Effect.Effect<SavedStyle, SavedStyleError>;
  /** False when no style has that name. */
  readonly remove: (nameOrId: string) => Effect.Effect<boolean, SavedStyleError>;
  /** A message as a provider reads it, with each picked style's directions. Never fails. */
  readonly providerText: (message: {
    readonly text: string;
    readonly context?: OrchestrationMessageContext | undefined;
  }) => Effect.Effect<string>;
}

export class StyleShelf extends Context.Service<StyleShelf, StyleShelfShape>()(
  "sparky/styles/StyleShelf",
) {}

const failed = (message: string) => (cause: unknown) => new SavedStyleError({ message, cause });
const refuse = (message: string) => Effect.fail(new SavedStyleError({ message }));
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  // Serializes saves and deletes, so two cannot interleave one style's files.
  const writeLock = yield* Semaphore.make(1);

  const stylesDir = path.join(config.stateDir, "styles");
  const styleFile = (id: string) => path.join(stylesDir, `style-${id}.json`);
  // Under attachments because every provider may already read there.
  const pictureDir = (id: string) => path.join(config.attachmentsDir, "styles", `style-${id}`);

  const readStored = Effect.fnUntraced(function* (id: string) {
    const raw = yield* fileSystem.readFileString(styleFile(id)).pipe(
      Effect.map(Option.some),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(Option.none<string>()),
      ),
      Effect.mapError(failed("Could not read the saved style.")),
    );
    if (Option.isNone(raw)) return Option.none<SavedStyle>();
    const stored = yield* decodeStyleFile(raw.value).pipe(
      Effect.mapError(failed(`The saved style ${id} is damaged.`)),
    );
    return Option.some<SavedStyle>({
      id,
      name: stored.name,
      description: stored.description,
      directions: stored.directions,
      pictures: stored.pictures.map((file) => path.join(pictureDir(id), path.basename(file))),
    });
  });

  const readStoredOrNone = (id: string) =>
    readStored(id).pipe(
      Effect.catch((error) =>
        Effect.logWarning(error.message, error).pipe(Effect.as(Option.none<SavedStyle>())),
      ),
    );

  const storedIds = fileSystem.readDirectory(stylesDir).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed([] as Array<string>),
    ),
    Effect.mapError(failed("Could not list saved styles.")),
    Effect.map((entries) =>
      entries.flatMap((entry) => {
        const id = STYLE_FILE_NAME.exec(entry)?.[1];
        return id === undefined ? [] : [id];
      }),
    ),
  );

  const list = Effect.fn("StyleShelf.list")(function* () {
    const styles: Array<SavedStyleSummary> = [];
    for (const id of yield* storedIds) {
      const style = yield* readStoredOrNone(id);
      if (Option.isSome(style)) {
        const { name, description } = style.value;
        styles.push({ id, name, description });
      }
    }
    return styles.toSorted((a, b) => a.name.localeCompare(b.name));
  });

  const read = Effect.fn("StyleShelf.read")(function* (nameOrId: string) {
    return yield* readStored(savedStyleId(nameOrId));
  });

  const readPicture = Effect.fnUntraced(function* (source: string) {
    if (!path.isAbsolute(source)) {
      return yield* refuse(`Give an absolute path for the reference picture ${source}.`);
    }
    const unreadable = failed(`Could not read the reference picture ${source}.`);
    const info = yield* fileSystem.stat(source).pipe(Effect.mapError(unreadable));
    if (info.type !== "File" || Number(info.size) > SAVED_STYLE_LIMITS.pictureBytes) {
      return yield* refuse(`The reference picture ${source} must be an image of 2 MB or less.`);
    }
    const bytes = yield* fileSystem.readFile(source).pipe(Effect.mapError(unreadable));
    const extension = PICTURE_EXTENSIONS[imageMimeTypeFromBytes(bytes) ?? ""];
    if (extension === undefined) {
      return yield* refuse(`The reference picture ${source} is not a PNG, JPEG, GIF or WebP.`);
    }
    return { bytes, extension };
  });

  const save = Effect.fn("StyleShelf.save")(
    function* (input: SaveStyleInput) {
      // Brackets would break the chip that carries the name in a message.
      const name = oneLine(input.name.replace(/[[\]\\]/g, " "));
      const description = oneLine(input.description);
      const directions = input.directions.trim();
      for (const [field, value, limit] of [
        ["name", name, SAVED_STYLE_LIMITS.nameChars],
        ["description", description, SAVED_STYLE_LIMITS.descriptionChars],
        ["directions", directions, SAVED_STYLE_LIMITS.directionsChars],
      ] as const) {
        if (value.length === 0 || value.length > limit) {
          return yield* refuse(`A style's ${field} must be 1 to ${limit} characters.`);
        }
      }
      const sources = input.pictures ?? [];
      if (sources.length > SAVED_STYLE_LIMITS.pictures) {
        return yield* refuse(
          `A style keeps at most ${SAVED_STYLE_LIMITS.pictures} reference pictures.`,
        );
      }
      const id = savedStyleId(name);
      const unwritable = failed("Could not save the style.");
      const exists = yield* fileSystem
        .exists(styleFile(id))
        .pipe(Effect.mapError(unwritable));
      if (exists && input.replace !== true) {
        return yield* refuse(
          `A style named "${name}" already exists. Ask the user whether to replace it, and save with replace: true only if they say yes.`,
        );
      }
      if (!exists && (yield* storedIds).length >= SAVED_STYLE_LIMITS.styles) {
        return yield* refuse(
          `There are already ${SAVED_STYLE_LIMITS.styles} saved styles. Ask the user which to delete.`,
        );
      }
      const pictures = yield* Effect.forEach(sources, readPicture);
      // New names each save: the old pictures stay valid until the style file stops listing them.
      const savedAt = yield* Clock.currentTimeMillis;
      const files = pictures.map(
        (picture, index) => `picture-${savedAt}-${index + 1}.${picture.extension}`,
      );
      const directory = pictureDir(id);
      yield* fileSystem
        .makeDirectory(directory, { recursive: true })
        .pipe(Effect.mapError(unwritable));
      for (const [index, picture] of pictures.entries()) {
        yield* fileSystem
          .writeFile(path.join(directory, files[index]!), picture.bytes)
          .pipe(Effect.mapError(unwritable));
      }
      const contents = yield* encodeStyleFile({
        version: 1,
        name,
        description,
        directions,
        pictures: files,
      }).pipe(Effect.mapError(unwritable));
      yield* writeFileStringAtomically({ filePath: styleFile(id), contents }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.mapError(unwritable),
      );
      yield* fileSystem.readDirectory(directory).pipe(
        Effect.flatMap((entries) =>
          Effect.forEach(
            entries.filter((entry) => !files.includes(entry)),
            (entry) => fileSystem.remove(path.join(directory, entry), { force: true }),
          ),
        ),
        Effect.catch((cause) => Effect.logWarning("Could not remove a style's old pictures.", cause)),
      );
      return {
        id,
        name,
        description,
        directions,
        pictures: files.map((file) => path.join(directory, file)),
      } satisfies SavedStyle;
    },
    writeLock.withPermits(1),
  );

  const remove = Effect.fn("StyleShelf.remove")(
    function* (nameOrId: string) {
      const id = savedStyleId(nameOrId);
      const unwritable = failed("Could not delete the style.");
      const exists = yield* fileSystem.exists(styleFile(id)).pipe(Effect.mapError(unwritable));
      if (!exists) return false;
      yield* fileSystem.remove(styleFile(id)).pipe(Effect.mapError(unwritable));
      yield* fileSystem
        .remove(pictureDir(id), { recursive: true, force: true })
        .pipe(Effect.mapError(unwritable));
      return true;
    },
    writeLock.withPermits(1),
  );

  const providerText = Effect.fn("StyleShelf.providerText")(function* (message: {
    readonly text: string;
    readonly context?: OrchestrationMessageContext | undefined;
  }) {
    // Only this service may say what a style holds, so a sender's own style records are dropped.
    const records = (message.context?.records ?? []).filter((record) => record.kind !== "style");
    const picked = new Set(
      collectComposerContextReferences(message.text).flatMap((reference) =>
        reference.kind === "style" ? [reference.contextId] : [],
      ),
    );
    for (const contextId of picked) {
      const id = savedStyleIdFromContextId(contextId);
      if (!isStyleId(id)) continue;
      const style = yield* readStoredOrNone(id);
      if (Option.isNone(style)) continue;
      records.push({
        version: 1,
        contextId,
        kind: "style",
        label: style.value.name,
        payload: style.value,
      });
    }
    return projectComposerContextForProvider({ text: message.text, records });
  });

  return StyleShelf.of({ list, read, save, remove, providerText });
});

export const layer = Layer.effect(StyleShelf, make);

/** No styles, for tests of services that only expand messages. */
export const layerEmpty = Layer.succeed(
  StyleShelf,
  StyleShelf.of({
    list: () => Effect.succeed([]),
    read: () => Effect.succeed(Option.none()),
    save: () => refuse("Saved styles are not available."),
    remove: () => Effect.succeed(false),
    providerText: (message) =>
      Effect.succeed(
        projectComposerContextForProvider({
          text: message.text,
          records: message.context?.records ?? [],
        }),
      ),
  }),
);
