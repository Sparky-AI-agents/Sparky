import { type DesignId, OrchestratorMcpFailure, type ProjectId } from "@sparky/contracts";
import { hostedDesignLink } from "@sparky/shared/threadLinks";
import * as Effect from "effect/Effect";

import * as DesignService from "../../../design/DesignService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { DesignToolkit } from "./tools.ts";

const toFailure = (error: { readonly _tag: string; readonly message: string }) =>
  new OrchestratorMcpFailure({
    code:
      error._tag === "HtmlRenderLocalImagesDeniedError"
        ? "capability_denied"
        : error._tag === "DesignStorageError"
          ? "orchestration_error"
          : "invalid_request",
    message: error.message,
  });

const requireProject = Effect.fn("DesignToolkit.requireProject")(function* (
  requested: ProjectId | undefined,
) {
  const projectId = requested ?? (yield* loadCaller()).caller?.projectId;
  if (projectId === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Pass `projectId`: there is no calling thread to take it from.",
    });
  }
  return projectId;
});

// The link opens the design beside the calling thread, so a caller without a thread gets none.
const designLink = Effect.fn("DesignToolkit.designLink")(function* (designId: DesignId) {
  const { client, environmentId, thread } = yield* McpInvocationContext.McpInvocationContext;
  if (thread === undefined) return {};
  const ref = { environmentId, threadId: thread.threadId };
  return { link: hostedDesignLink(ref, designId, client?.hostedAppUrl) };
});

const linkedCallers = { refused: "change this environment's designs" };

export const layer = McpToolAccess.toLayer(DesignToolkit, {
  design_create: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const designs = yield* DesignService.DesignService;
        const projectId = yield* requireProject(input.projectId);
        const design = yield* designs
          .create({ projectId, title: input.title })
          .pipe(Effect.mapError(toFailure));
        return { designId: design.id, title: design.title, ...(yield* designLink(design.id)) };
      }),
    { linkedCallers },
  ),
  design_write: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const designs = yield* DesignService.DesignService;
        // Local images are read from this machine for the caller, as html_render does.
        const localImages = (yield* loadCaller()).limits.runtimeMode === "full-access";
        const written = yield* designs
          .write({ ...input, localImages })
          .pipe(Effect.mapError(toFailure));
        return { ...written, ...(yield* designLink(input.designId)) };
      }),
    { linkedCallers },
  ),
  design_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const designs = yield* DesignService.DesignService;
      const { designId, variationId } = input;
      if (designId === undefined) {
        const projectId = yield* requireProject(input.projectId);
        return yield* designs.list(projectId).pipe(Effect.mapError(toFailure));
      }
      const design = yield* designs.get(designId).pipe(Effect.mapError(toFailure));
      const link = yield* designLink(designId);
      if (variationId === undefined) return { design, ...link };
      const source = yield* designs
        .getSource({ designId, variationId })
        .pipe(Effect.mapError(toFailure));
      return { design, ...source, ...link };
    }),
  ),
});
