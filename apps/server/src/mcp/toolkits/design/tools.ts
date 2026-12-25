import {
  Design,
  DesignId,
  DesignName,
  DesignPageId,
  DesignSummary,
  DesignVariationId,
  OrchestratorMcpFailure,
  ProjectId,
} from "@sparky/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as DesignService from "../../../design/DesignService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const Source = Schema.String.check(Schema.isMaxLength(512_000));

const projectId = Schema.optionalKey(
  ProjectId.annotate({ description: "Default: this thread's project." }),
);

const link = Schema.optionalKey(Schema.String);

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    DesignService.DesignService,
  ],
};

const DesignCreateTool = Tool.make("design_create", {
  ...shared,
  description:
    "Create a mockup canvas the user sees in the Design tab. Then add pages with design_write.",
  parameters: Schema.Struct({ title: DesignName, projectId }),
  success: Schema.Struct({ designId: DesignId, title: DesignName, link }),
})
  .annotate(Tool.Title, "Create design")
  .annotate(Tool.Destructive, false);

const DesignWriteTool = Tool.make("design_write", {
  ...shared,
  description:
    "Draw a mockup as HTML and CSS. No ids: new page. `pageId`: new variation of it, shown beside the others. `variationId`: update that one; omitted fields stay. Scripts never run, and only https: and data: images load.",
  parameters: Schema.Struct({
    designId: DesignId,
    pageId: Schema.optionalKey(DesignPageId),
    variationId: Schema.optionalKey(DesignVariationId),
    name: Schema.optionalKey(DesignName),
    html: Schema.optionalKey(Source.annotate({ description: "Body markup." })),
    css: Schema.optionalKey(Source),
    width: Schema.optionalKey(Schema.Int.annotate({ description: "Frame px. Default 1280." })),
    height: Schema.optionalKey(
      Schema.Int.annotate({ description: "Frame px, clips overflow. Default 800." }),
    ),
  }),
  success: Schema.Struct({ pageId: DesignPageId, variationId: DesignVariationId, link }),
})
  .annotate(Tool.Title, "Write design page")
  .annotate(Tool.Destructive, false);

const DesignReadTool = Tool.make("design_read", {
  ...shared,
  description:
    "Without `designId`, list designs. With it, its pages, variations, and the user's comments (`elementPath` is a CSS selector; resolved ones have `resolvedAt`). Add `variationId` for that HTML and CSS.",
  parameters: Schema.Struct({
    designId: Schema.optionalKey(DesignId),
    variationId: Schema.optionalKey(DesignVariationId),
    projectId,
  }),
  success: Schema.Struct({
    designs: Schema.optionalKey(Schema.Array(DesignSummary)),
    design: Schema.optionalKey(Design),
    html: Schema.optionalKey(Schema.String),
    css: Schema.optionalKey(Schema.String),
    link,
  }),
})
  .annotate(Tool.Title, "Read design")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

export const DesignToolkit = Toolkit.make(DesignCreateTool, DesignWriteTool, DesignReadTool);
