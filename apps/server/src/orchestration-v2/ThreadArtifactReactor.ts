/**
 * Claude artifacts a thread published. A completed `Artifact` tool call is recorded on its thread
 * and on each subagent parent above it. A thread's stored history is read for them once, on its
 * first visit, and before its first live change.
 *
 * @module orchestration-v2/ThreadArtifactReactor
 */
import {
  CommandId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
  type ThreadArtifact,
  type ThreadId,
} from "@sparky/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const ARTIFACT_TOOL_NAME = "Artifact";
const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifacts?\/([A-Za-z0-9_-]+)/;

type ArtifactChange =
  | { readonly kind: "published"; readonly artifact: ThreadArtifact }
  | { readonly kind: "removed"; readonly artifactId: string };

type ArtifactUpdate = {
  readonly record?: ReadonlyArray<ThreadArtifact>;
  readonly remove?: ReadonlyArray<string>;
};

type ReactorError = Orchestrator.OrchestratorV2Error | ProjectionStore.ProjectionStoreV2Error;

/** What a completed `Artifact` call published or deleted; null for any other call. */
function artifactChangeOf(item: OrchestrationV2TurnItem): ArtifactChange | null {
  if (item.type !== "dynamic_tool" || item.toolName !== ARTIFACT_TOOL_NAME) return null;
  const input = item.input;
  if (item.status !== "completed" || !Predicate.isObject(input)) return null;
  if (input.action === "delete") {
    const artifactId = artifactIdOf(input.url);
    return artifactId === undefined ? null : { kind: "removed", artifactId };
  }
  if (input.action !== undefined && input.action !== "publish") return null;
  if (typeof input.file_path !== "string" && !Array.isArray(input.files)) return null;
  const output =
    typeof item.output === "string" ? item.output : (JSON.stringify(item.output) ?? "");
  const match = ARTIFACT_URL.exec(output);
  const artifactId = match?.[1];
  if (match === null || artifactId === undefined) return null;
  const named = typeof input.title === "string" ? input.title.trim() : "";
  const fromFile =
    typeof input.file_path === "string"
      ? (input.file_path.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "")
      : "";
  return {
    kind: "published",
    artifact: {
      artifactId,
      url: match[0],
      title: named || fromFile || artifactId,
      updatedAt: DateTime.formatIso(item.completedAt ?? item.updatedAt),
    },
  };
}

function artifactIdOf(url: unknown): string | undefined {
  return typeof url === "string" ? ARTIFACT_URL.exec(url)?.[1] : undefined;
}

const updateOf = (change: ArtifactChange): ArtifactUpdate =>
  change.kind === "published"
    ? { record: [change.artifact] }
    : { remove: [change.artifactId] };

/** The artifacts a thread's history leaves listed, and the ones its last change removed. */
function replayArtifacts(items: ReadonlyArray<OrchestrationV2TurnItem>): ArtifactUpdate {
  const listed = new Map<string, ThreadArtifact>();
  const removed = new Set<string>();
  const byCompletion = items.toSorted(
    (left, right) =>
      DateTime.toEpochMillis(left.completedAt ?? left.updatedAt) -
      DateTime.toEpochMillis(right.completedAt ?? right.updatedAt),
  );
  for (const item of byCompletion) {
    const change = artifactChangeOf(item);
    if (change === null) continue;
    if (change.kind === "removed") {
      listed.delete(change.artifactId);
      removed.add(change.artifactId);
    } else {
      listed.set(change.artifact.artifactId, change.artifact);
      removed.delete(change.artifact.artifactId);
    }
  }
  return { record: [...listed.values()], remove: [...removed] };
}

const subagentParentOf = (thread: OrchestrationV2AppThread): ThreadId | null =>
  thread.lineage.relationshipToParent === "subagent" ? thread.lineage.parentThreadId : null;

export class ThreadArtifactReactor extends Context.Service<
  ThreadArtifactReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("sparky/orchestration-v2/ThreadArtifactReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  /** Applies an update to the thread and each subagent parent above it. */
  const applyToFamily = Effect.fnUntraced(function* (
    origin: OrchestrationV2AppThread,
    update: ArtifactUpdate,
    key: string,
    scanned: boolean,
  ) {
    if (!scanned && (update.record?.length ?? 0) + (update.remove?.length ?? 0) === 0) return;
    let thread: OrchestrationV2AppThread | null = origin;
    while (thread !== null) {
      if (thread.deletedAt === null) {
        yield* engine.dispatch({
          type: "thread.artifacts.update",
          commandId: CommandId.make(`server:thread-artifacts:${thread.id}:${key}`),
          threadId: thread.id,
          ...update,
          ...(scanned && thread.id === origin.id ? { scanned: true } : {}),
        });
      }
      const parentId = subagentParentOf(thread);
      thread = parentId === null ? null : yield* projections.findThread(parentId);
    }
  });

  /** Reads a thread's stored history, then its unread subagents', once. */
  const scanTree: (thread: OrchestrationV2AppThread) => Effect.Effect<void, ReactorError> =
    Effect.fnUntraced(function* (thread: OrchestrationV2AppThread) {
      if (thread.artifactsScannedAt !== undefined || thread.deletedAt !== null) return;
      const { subagents } = yield* projections.getThreadRecords(thread.id, ["subagents"]);
      for (const subagent of subagents) {
        if (subagent.childThreadId === null) continue;
        const child = yield* projections.findThread(subagent.childThreadId);
        if (child !== null) yield* scanTree(child);
      }
      const { turnItems } = yield* projections.getThreadRecords(thread.id, ["turnItems"], {
        turnItemTypes: ["dynamic_tool"],
        turnItemStatuses: ["completed"],
        turnItemToolNames: [ARTIFACT_TOOL_NAME],
      });
      yield* applyToFamily(thread, replayArtifacts(turnItems), `scan:${thread.id}`, true);
    });

  const handle = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
    if (event.type === "thread.visit-recorded") {
      const thread = yield* projections.findThread(event.threadId);
      if (thread !== null) yield* scanTree(thread);
      return;
    }
    if (event.type !== "turn-item.updated") return;
    const change = artifactChangeOf(event.payload);
    if (change === null) return;
    const thread = yield* projections.findThread(event.threadId);
    if (thread === null || thread.deletedAt !== null) return;
    yield* scanTree(thread);
    yield* applyToFamily(thread, updateOf(change), `item:${event.payload.id}`, false);
  });

  const start: ThreadArtifactReactor["Service"]["start"] = Effect.fn(
    "ThreadArtifactReactor.start",
  )(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        handle(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("recording a thread's artifacts failed", {
              threadId: event.threadId,
              cause,
            }),
          ),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("thread artifact event stream failed", { cause }),
        ),
      ),
    );
  });

  return { start } satisfies ThreadArtifactReactor["Service"];
});

export const layer = Layer.effect(ThreadArtifactReactor, make);
