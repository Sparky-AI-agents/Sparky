import {
  Design,
  DesignCommentId,
  DesignId,
  DesignLimitError,
  DesignNotFoundError,
  DesignPageId,
  DesignStorageError,
  DesignVariationId,
  type DesignAddCommentInput,
  type DesignError,
  type DesignListResult,
  type DesignPage,
  type DesignRefInput,
  type DesignSetCommentResolvedInput,
  type DesignSource,
  type DesignVariation,
  type DesignVariationInput,
  type ProjectId,
} from "@sparky/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import * as HtmlRender from "../htmlRender/HtmlRender.ts";

/** The saved form. A later shape gets a new version and a decoder for this one. */
const StoredDesign = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), design: Design }),
);
const decodeStored = Schema.decodeUnknownEffect(StoredDesign);
const encodeStored = Schema.encodeEffect(StoredDesign);

const MAX_VARIATIONS = 100;
const MAX_COMMENTS = 500;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 800;

const clampFrame = (value: number) => Math.min(8_000, Math.max(80, Math.round(value)));

export class DesignHtmlRequiredError extends Schema.TaggedError<DesignHtmlRequiredError>()(
  "DesignHtmlRequiredError",
  {},
) {
  override get message(): string {
    return "Pass `html` to add a page or variation.";
  }
}

export interface DesignWriteInput {
  readonly designId: DesignId;
  /** Without `variationId`, adds a variation to this page. */
  readonly pageId?: DesignPageId | undefined;
  /** Updates this variation. */
  readonly variationId?: DesignVariationId | undefined;
  /** Names the new page, or the variation when `pageId` or `variationId` is given. */
  readonly name?: string | undefined;
  readonly html?: string | undefined;
  readonly css?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  /** Whether the caller may have local image files read into the page. */
  readonly localImages: boolean;
}

type WriteError =
  | DesignError
  | DesignHtmlRequiredError
  | HtmlRender.HtmlRenderImagesNotFoundError
  | HtmlRender.HtmlRenderLocalImagesDeniedError
  | HtmlRender.HtmlRenderImageTooLargeError
  | HtmlRender.HtmlRenderPageTooLargeError;

export class DesignService extends Context.Service<
  DesignService,
  {
    readonly list: (projectId: ProjectId) => Effect.Effect<DesignListResult, DesignError>;
    /** The project's designs now, then again after each change to one of them. */
    readonly subscribeList: (projectId: ProjectId) => Stream.Stream<DesignListResult, DesignError>;
    readonly get: (designId: DesignId) => Effect.Effect<Design, DesignError>;
    readonly getSource: (input: DesignVariationInput) => Effect.Effect<DesignSource, DesignError>;
    readonly create: (input: {
      readonly projectId: ProjectId;
      readonly title: string;
    }) => Effect.Effect<Design, DesignError>;
    readonly write: (
      input: DesignWriteInput,
    ) => Effect.Effect<
      { readonly pageId: DesignPageId; readonly variationId: DesignVariationId },
      WriteError
    >;
    readonly delete: (input: DesignRefInput) => Effect.Effect<void, DesignError>;
    readonly duplicateVariation: (
      input: DesignVariationInput,
    ) => Effect.Effect<Design, DesignError>;
    /** Deletes its comments too, and the page when it was the last variation. */
    readonly deleteVariation: (input: DesignVariationInput) => Effect.Effect<Design, DesignError>;
    readonly addComment: (input: DesignAddCommentInput) => Effect.Effect<Design, DesignError>;
    readonly setCommentResolved: (
      input: DesignSetCommentResolvedInput,
    ) => Effect.Effect<Design, DesignError>;
  }
>()("sparky/design/DesignService") {}

const findVariation = (design: Design, variationId: DesignVariationId) => {
  for (const page of design.pages) {
    const variation = page.variations.find((entry) => entry.id === variationId);
    if (variation) return Effect.succeed({ page, variation });
  }
  return Effect.fail(new DesignNotFoundError({ missing: "variation", id: variationId }));
};

const withPage = (design: Design, page: DesignPage): ReadonlyArray<DesignPage> =>
  design.pages.map((entry) => (entry.id === page.id ? page : entry));

const variationCount = (design: Design) =>
  design.pages.reduce((total, page) => total + page.variations.length, 0);

const roomForVariation = (design: Design) =>
  variationCount(design) < MAX_VARIATIONS
    ? Effect.void
    : Effect.fail(new DesignLimitError({ limit: "variations", max: MAX_VARIATIONS }));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<ProjectId>();
  // Every change reads the whole document and writes it back, so changes take turns.
  const lock = yield* Semaphore.make(1);

  const storage = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.mapError((cause) => new DesignStorageError({ cause })));

  const nextId = storage(random.uuidV4());
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const load = Effect.fnUntraced(function* (designId: DesignId) {
    const rows = yield* storage(
      sql<{ readonly document: string }>`
        SELECT document_json AS "document" FROM designs WHERE design_id = ${designId}
      `,
    );
    const row = rows[0];
    if (!row) return yield* new DesignNotFoundError({ missing: "design", id: designId });
    return (yield* storage(decodeStored(row.document))).design;
  });

  const save = Effect.fnUntraced(function* (design: Design) {
    const document = yield* storage(encodeStored({ version: 1, design }));
    yield* storage(sql`
      INSERT INTO designs (design_id, project_id, document_json)
      VALUES (${design.id}, ${design.projectId}, ${document})
      ON CONFLICT (design_id) DO UPDATE SET document_json = excluded.document_json
    `);
  });

  const readSource = Effect.fnUntraced(function* (input: DesignVariationInput) {
    const rows = yield* storage(
      sql<{ readonly html: string; readonly css: string }>`
        SELECT html, css FROM design_sources
        WHERE design_id = ${input.designId} AND variation_id = ${input.variationId}
      `,
    );
    const row = rows[0];
    if (!row) {
      return yield* new DesignNotFoundError({ missing: "variation", id: input.variationId });
    }
    return { html: row.html, css: row.css };
  });

  const writeSource = (
    designId: DesignId,
    variationId: DesignVariationId,
    source: DesignSource,
  ) =>
    storage(sql`
      INSERT INTO design_sources (design_id, variation_id, html, css)
      VALUES (${designId}, ${variationId}, ${source.html}, ${source.css})
      ON CONFLICT (design_id, variation_id)
      DO UPDATE SET html = excluded.html, css = excluded.css
    `);

  /** Saves what `change` returns, with the next revision, and tells subscribers. */
  const mutate = <E>(
    designId: DesignId,
    change: (design: Design, revision: number) => Effect.Effect<Design, E>,
  ) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const next = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const current = yield* load(designId);
              const revision = current.revision + 1;
              const changed = yield* change(current, revision);
              const saved: Design = { ...changed, revision, updatedAt: yield* now };
              yield* save(saved);
              return saved;
            }),
          )
          .pipe(
            Effect.catchIf(SqlError.isSqlError, (cause) =>
              Effect.fail(new DesignStorageError({ cause })),
            ),
          );
        yield* PubSub.publish(changes, next.projectId);
        return next;
      }),
    );

  const list = Effect.fn("DesignService.list")(function* (projectId: ProjectId) {
    const rows = yield* storage(
      sql<{ readonly document: string }>`
        SELECT document_json AS "document" FROM designs WHERE project_id = ${projectId}
      `,
    );
    const designs = yield* Effect.forEach(rows, (row) => storage(decodeStored(row.document)));
    return {
      designs: designs
        .map(({ design: { id, title, revision, updatedAt } }) => ({
          id,
          title,
          revision,
          updatedAt,
        }))
        .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    };
  });

  const subscribeList: DesignService["Service"]["subscribeList"] = (projectId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading to buffer concurrent changes.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list(projectId)),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((changed) => changed === projectId),
            Stream.mapEffect(() => list(projectId)),
          ),
        );
      }),
    );

  const create = Effect.fn("DesignService.create")(function* (input: {
    readonly projectId: ProjectId;
    readonly title: string;
  }) {
    const design: Design = {
      id: DesignId.make(yield* nextId),
      projectId: input.projectId,
      title: input.title,
      revision: 1,
      updatedAt: yield* now,
      pages: [],
      comments: [],
    };
    yield* save(design);
    yield* PubSub.publish(changes, design.projectId);
    return design;
  });

  // The same local-image inlining html_render uses, so a saved page stands on its own.
  const inline = Effect.fnUntraced(function* (source: DesignSource, localImages: boolean) {
    const read = (markup: string) =>
      HtmlRender.inlineLocalImages(markup, localImages).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
      );
    const page = yield* read(source.html);
    const sheet = yield* read(`<style>${source.css}</style>`);
    const missing = [...page.missing, ...sheet.missing];
    if (missing.length > 0) {
      return yield* new HtmlRender.HtmlRenderImagesNotFoundError({ paths: missing });
    }
    const inlined = {
      html: page.html,
      css: sheet.html.slice("<style>".length, -"</style>".length),
    };
    if (Buffer.byteLength(inlined.html) + Buffer.byteLength(inlined.css) > MAX_PAGE_BYTES) {
      return yield* new DesignLimitError({ limit: "pageBytes", max: MAX_PAGE_BYTES });
    }
    return inlined;
  });

  const write = Effect.fn("DesignService.write")(function* (input: DesignWriteInput) {
    const variationId = input.variationId ?? DesignVariationId.make(yield* nextId);
    const pageId = input.pageId ?? DesignPageId.make(yield* nextId);
    const saved = yield* mutate(input.designId, (design, revision) =>
      Effect.gen(function* () {
        const frame = (current: DesignVariation): DesignVariation => ({
          ...current,
          width: input.width === undefined ? current.width : clampFrame(input.width),
          height: input.height === undefined ? current.height : clampFrame(input.height),
        });

        if (input.variationId !== undefined) {
          const { page, variation } = yield* findVariation(design, input.variationId);
          let next = frame({ ...variation, name: input.name ?? variation.name });
          if (input.html !== undefined || input.css !== undefined) {
            const current = yield* readSource({ designId: design.id, variationId });
            const source = yield* inline(
              { html: input.html ?? current.html, css: input.css ?? current.css },
              input.localImages,
            );
            yield* writeSource(design.id, variationId, source);
            next = { ...next, revision };
          }
          return {
            ...design,
            pages: withPage(design, {
              ...page,
              variations: page.variations.map((entry) => (entry.id === variationId ? next : entry)),
            }),
          };
        }

        if (input.html === undefined) return yield* new DesignHtmlRequiredError();
        yield* roomForVariation(design);
        const existing = design.pages.find((entry) => entry.id === input.pageId);
        if (input.pageId !== undefined && !existing) {
          return yield* new DesignNotFoundError({ missing: "page", id: input.pageId });
        }
        const source = yield* inline(
          { html: input.html, css: input.css ?? "" },
          input.localImages,
        );
        yield* writeSource(design.id, variationId, source);
        const added = frame({
          id: variationId,
          name:
            (existing ? input.name : undefined) ??
            `Variation ${(existing?.variations.length ?? 0) + 1}`,
          width: existing?.variations[0]?.width ?? DEFAULT_WIDTH,
          height: existing?.variations[0]?.height ?? DEFAULT_HEIGHT,
          revision,
        });
        return {
          ...design,
          pages: existing
            ? withPage(design, { ...existing, variations: [...existing.variations, added] })
            : [
                ...design.pages,
                {
                  id: pageId,
                  name: input.name ?? `Page ${design.pages.length + 1}`,
                  variations: [added],
                },
              ],
        };
      }),
    );
    const { page } = yield* findVariation(saved, variationId);
    return { pageId: page.id, variationId };
  });

  const remove = Effect.fn("DesignService.delete")(function* ({ designId }: DesignRefInput) {
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const design = yield* load(designId);
        yield* storage(
          sql.withTransaction(
            sql`DELETE FROM design_sources WHERE design_id = ${designId}`.pipe(
              Effect.andThen(sql`DELETE FROM designs WHERE design_id = ${designId}`),
            ),
          ),
        );
        yield* PubSub.publish(changes, design.projectId);
      }),
    );
  });

  const duplicateVariation = Effect.fn("DesignService.duplicateVariation")(function* (
    input: DesignVariationInput,
  ) {
    const copyId = DesignVariationId.make(yield* nextId);
    return yield* mutate(input.designId, (design, revision) =>
      Effect.gen(function* () {
        yield* roomForVariation(design);
        const { page, variation } = yield* findVariation(design, input.variationId);
        yield* writeSource(design.id, copyId, yield* readSource(input));
        const copy = {
          ...variation,
          id: copyId,
          name: `Variation ${page.variations.length + 1}`,
          revision,
        };
        return {
          ...design,
          pages: withPage(design, {
            ...page,
            variations: page.variations.flatMap((entry) =>
              entry.id === variation.id ? [entry, copy] : [entry],
            ),
          }),
        };
      }),
    );
  });

  const deleteVariation = Effect.fn("DesignService.deleteVariation")(function* (
    input: DesignVariationInput,
  ) {
    return yield* mutate(input.designId, (design) =>
      Effect.gen(function* () {
        const { page } = yield* findVariation(design, input.variationId);
        yield* storage(sql`
          DELETE FROM design_sources
          WHERE design_id = ${input.designId} AND variation_id = ${input.variationId}
        `);
        const variations = page.variations.filter((entry) => entry.id !== input.variationId);
        return {
          ...design,
          pages:
            variations.length > 0
              ? withPage(design, { ...page, variations })
              : design.pages.filter((entry) => entry.id !== page.id),
          comments: design.comments.filter((entry) => entry.variationId !== input.variationId),
        };
      }),
    );
  });

  const addComment = Effect.fn("DesignService.addComment")(function* (input: DesignAddCommentInput) {
    const id = DesignCommentId.make(yield* nextId);
    const createdAt = yield* now;
    return yield* mutate(input.designId, (design) =>
      Effect.gen(function* () {
        yield* findVariation(design, input.variationId);
        if (design.comments.length >= MAX_COMMENTS) {
          return yield* new DesignLimitError({ limit: "comments", max: MAX_COMMENTS });
        }
        const { designId: _designId, ...comment } = input;
        return {
          ...design,
          comments: [...design.comments, { ...comment, id, createdAt, resolvedAt: null }],
        };
      }),
    );
  });

  const setCommentResolved = Effect.fn("DesignService.setCommentResolved")(function* (
    input: DesignSetCommentResolvedInput,
  ) {
    const resolvedAt = input.resolved ? yield* now : null;
    return yield* mutate(input.designId, (design) =>
      Effect.gen(function* () {
        if (!design.comments.some((entry) => entry.id === input.commentId)) {
          return yield* new DesignNotFoundError({ missing: "comment", id: input.commentId });
        }
        return {
          ...design,
          comments: design.comments.map((entry) =>
            entry.id === input.commentId ? { ...entry, resolvedAt } : entry,
          ),
        };
      }),
    );
  });

  return DesignService.of({
    list,
    subscribeList,
    get: Effect.fn("DesignService.get")(function* (designId: DesignId) {
      return yield* load(designId);
    }),
    getSource: Effect.fn("DesignService.getSource")(function* (input: DesignVariationInput) {
      return yield* readSource(input);
    }),
    create,
    write,
    delete: remove,
    duplicateVariation,
    deleteVariation,
    addComment,
    setCommentResolved,
  });
});

export const layer = Layer.effect(DesignService, make);
