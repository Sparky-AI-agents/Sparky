import type { ThreadId } from "@sparky/contracts";
import * as Effect from "effect/Effect";

import type { PreparedConnection } from "../connection/model.ts";
import {
  executeAuthenticatedEnvironmentHttpRequest,
  withOrchestrationProtocolHeader,
} from "./environmentHttpAuth.ts";

export const fetchEnvironmentThreadMarkdownExport = Effect.fn(
  "clientRuntime.state.fetchEnvironmentThreadMarkdownExport",
)(function* (input: { readonly prepared: PreparedConnection; readonly threadId: ThreadId }) {
  return yield* executeAuthenticatedEnvironmentHttpRequest({
    ...input,
    group: "orchestration",
    method: "GET",
    url: (urls) => urls.threadMarkdownExport({ params: { threadId: input.threadId } }),
    timeoutMs: 60_000,
    request: ({ client, headers }) =>
      client.threadMarkdownExport({
        params: { threadId: input.threadId },
        headers: withOrchestrationProtocolHeader(headers),
      }),
  });
});

export const fetchEnvironmentThreadExportCount = Effect.fn(
  "clientRuntime.state.fetchEnvironmentThreadExportCount",
)(function* (input: { readonly prepared: PreparedConnection }) {
  return yield* executeAuthenticatedEnvironmentHttpRequest({
    ...input,
    group: "orchestration",
    method: "GET",
    url: (urls) => urls.threadExportCount(),
    timeoutMs: 60_000,
    request: ({ client, headers }) =>
      client.threadExportCount({ headers: withOrchestrationProtocolHeader(headers) }),
  });
});

export const fetchEnvironmentThreadsZipExport = Effect.fn(
  "clientRuntime.state.fetchEnvironmentThreadsZipExport",
)(function* (input: { readonly prepared: PreparedConnection }) {
  return yield* executeAuthenticatedEnvironmentHttpRequest({
    ...input,
    group: "orchestration",
    method: "GET",
    url: (urls) => urls.threadsZipExport(),
    // Every thread's transcript is read before the first byte goes out.
    timeoutMs: 300_000,
    request: ({ client, headers }) =>
      client.threadsZipExport({ headers: withOrchestrationProtocolHeader(headers) }),
  });
});
