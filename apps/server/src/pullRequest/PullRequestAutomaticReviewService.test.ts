import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  type CommandId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  type PullRequestDetail,
  type PullRequestListEntry,
  SourceControlProviderKind,
  type ThreadId,
} from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PullRequestAutomaticReviews from "../persistence/PullRequestAutomaticReviews.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PullRequestAutomaticReviewService from "./PullRequestAutomaticReviewService.ts";
import * as PullRequestService from "./PullRequestService.ts";

const projectId = ProjectId.make("project-1");
const TURNED_ON = "2026-07-02T00:00:00.000Z";

const pullRequest = (
  number: number,
  overrides: Partial<PullRequestDetail> = {},
): PullRequestDetail => ({
  provider: SourceControlProviderKind.make("github"),
  capabilities: {
    diff: true,
    comment: true,
    actions: [],
    mergeMethods: [],
    search: false,
    checksAlwaysReport: true,
    review: { inlineComment: true, reply: false, resolve: false, verdicts: ["comment"] },
    reviewers: { request: false, listCandidates: false },
  },
  viewerPermissions: {
    actions: [],
    comment: true,
    resolve: true,
    verdicts: ["comment"],
    requestReviewers: false,
  },
  projectId,
  projectTitle: "App",
  workspaceRoot: "/workspace/app",
  repository: "acme/app",
  headRepositoryNameWithOwner: "acme/app",
  number,
  title: `Change ${number}`,
  body: "",
  url: `https://github.com/acme/app/pull/${number}`,
  author: { login: "octocat", name: null, avatarUrl: null },
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  headBranch: `change-${number}`,
  headSha: `head-${number}`,
  baseBranch: "main",
  createdAt: "2026-07-03T00:00:00.000Z",
  updatedAt: "2026-07-03T00:00:00.000Z",
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [],
  mergeCapabilities: { merge: true, squash: true, rebase: true },
  ...overrides,
});

// A list entry's reviewDecision cannot be null, unlike a detail's.
const listEntry = ({ reviewDecision: _, ...detail }: PullRequestDetail): PullRequestListEntry => ({
  ...detail,
  host: "github.com",
  viewerReviewRequested: false,
});

it.effect("reviews each head once, only where it is on and never for a fork", () => {
  const open = new Map<number, PullRequestDetail>();
  const receipts = new Set<CommandId>();
  const reviewThreads = new Set<ThreadId>();
  const reviews: string[] = [];

  const layerTest = PullRequestAutomaticReviewService.layer.pipe(
    Layer.provide([
      PullRequestAutomaticReviews.layer.pipe(Layer.provide(SqlitePersistence.layerMemory)),
      ProviderRegistry.layerEmpty,
      NodeCrypto.layer,
      Layer.succeed(ProjectService.ProjectService, {
        listShells: () =>
          Effect.succeed([
            {
              id: projectId,
              title: "App",
              workspaceRoot: "/workspace/app",
              defaultModelSelection: null,
              scripts: [],
              createdAt: TURNED_ON,
              updatedAt: TURNED_ON,
            },
          ]),
      } as unknown as ProjectService.ProjectService["Service"]),
      Layer.succeed(PullRequestService.PullRequestService, {
        withSharedProjectReads: <A, E, R>(effect: Effect.Effect<A, E, R>) => effect,
        list: () =>
          Effect.sync(() => ({
            viewers: {},
            providers: [],
            entries: [...open.values()].map(listEntry),
            errors: [],
            truncated: false,
            nextCursors: {},
          })),
        detail: ({ number }: { readonly number: number }) =>
          Effect.sync(() => open.get(number)!),
      } as unknown as PullRequestService.PullRequestService["Service"]),
      Layer.succeed(ThreadManagement.ThreadManagementService, {
        getThreadShell: (threadId: ThreadId) =>
          Effect.sync(() =>
            reviewThreads.has(threadId)
              ? ({
                  id: threadId,
                  status: "completed",
                  archivedAt: null,
                  deletedAt: null,
                } as OrchestrationV2ThreadShell)
              : null,
          ),
        hasReceipt: (commandId: CommandId) => Effect.sync(() => receipts.has(commandId)),
        sendToThread: (input: { readonly commandId: CommandId }) =>
          Effect.sync(() => {
            receipts.add(input.commandId);
            reviews.push(`again ${input.commandId.split(":").at(-1)}`);
            return {} as ThreadManagement.ThreadManagementSendResult;
          }),
      } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      Layer.succeed(ThreadLaunch.ThreadLaunchService, {
        launch: (input: { readonly commandId: CommandId; readonly threadId?: ThreadId }) =>
          Effect.sync(() => {
            receipts.add(input.commandId);
            reviewThreads.add(input.threadId!);
            reviews.push(`first ${input.commandId.split(":").at(-1)}`);
            return {} as ThreadLaunch.ThreadLaunchResult;
          }),
      } as unknown as ThreadLaunch.ThreadLaunchService["Service"]),
    ]),
    Layer.provideMerge(
      ServerSettings.layerTest({
        defaultModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      }),
    ),
  );

  return Effect.gen(function* () {
    const service = yield* PullRequestAutomaticReviewService.PullRequestAutomaticReviewService;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* TestClock.setTime(Date.parse(TURNED_ON));

    open.set(1, pullRequest(1, { createdAt: "2026-07-01T00:00:00.000Z" }));
    open.set(2, pullRequest(2));
    open.set(3, pullRequest(3, { headRepositoryNameWithOwner: "stranger/app" }));
    open.set(4, pullRequest(4, { headRepositoryNameWithOwner: null }));
    yield* service.sweep;
    assert.deepStrictEqual(reviews, []);

    yield* settings.updateSettings({
      projectSettingsOverrides: { [projectId]: { automaticPullRequestReview: true } },
    });
    yield* service.sweep;
    yield* service.sweep;
    assert.deepStrictEqual(reviews, ["first head-2"]);

    open.set(2, pullRequest(2, { headSha: "head-2b", updatedAt: "2026-07-04T00:00:00.000Z" }));
    yield* service.sweep;
    yield* service.sweep;
    assert.deepStrictEqual(reviews, ["first head-2", "again head-2b"]);
  }).pipe(Effect.provide(layerTest));
});
