import {
  COMMANDER_THREAD_ID,
  ChatAttachmentId,
  CommandId,
  MessageId,
  OrchestratorMcpFailure,
  type ChatAttachment,
} from "@sparky/contracts";
import { type CommanderSendInput } from "@sparky/shared/commanderChat";
import { mediaMimeType } from "@sparky/shared/mediaPreview";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";

import {
  attachmentFileExtension,
  createPendingAttachmentId,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import {
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../orchestration-v2/AttachmentClaims.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { recordApproval } from "./CommanderApprovals.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/**
 * Copies one authored media file into the attachment store as a pending upload, then claims it for
 * the Commander. Pending copies are reclaimed by the stale-upload sweep if the send never lands.
 */
const storeMedia = Effect.fn("CommanderSend.storeMedia")(function* (sourcePath: string) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const name = sourcePath.split(/[\\/]/u).pop() ?? sourcePath;
  const mimeType = mediaMimeType(sourcePath);
  if (
    mimeType === null ||
    !(mimeType.startsWith("image/") || mimeType.startsWith("video/")) ||
    mimeType === "image/svg+xml"
  ) {
    return yield* invalid(`'${name}' is not an image or video.`);
  }
  const info = yield* fileSystem
    .stat(sourcePath)
    .pipe(Effect.mapError(() => invalid(`Media file not found: ${sourcePath}`)));
  if (info.type !== "File") return yield* invalid(`Media path is not a file: ${sourcePath}`);
  const attachmentId = createPendingAttachmentId(attachmentFileExtension(name));
  const destination = resolveAttachmentPathById({
    attachmentsDir: serverConfig.attachmentsDir,
    attachmentId,
  });
  if (destination === null) return yield* invalid(`Cannot store '${name}'.`);
  yield* fileSystem
    .makeDirectory(destination.replace(/[\\/][^\\/]*$/u, ""), { recursive: true })
    .pipe(Effect.mapError(() => invalid(`Cannot store '${name}'.`)));
  yield* fileSystem
    .copyFile(sourcePath, destination)
    .pipe(Effect.mapError(() => invalid(`Cannot copy '${name}'.`)));
  const sizeBytes = Number(info.size);
  return {
    type: mimeType.startsWith("image/") ? ("image" as const) : ("file" as const),
    id: ChatAttachmentId.make(attachmentId),
    name,
    mimeType,
    sizeBytes,
  };
});

/**
 * What `commander_send` does: stores the media, then dispatches one command. A tool call carries
 * no identity Sparky can see (the MCP request id stays in the transport), so each call gets a
 * fresh id. A provider that resends the same call sends twice; that beats losing a second "Done.".
 */
export const sendCommanderMessage = Effect.fn("CommanderSend.send")(function* (
  input: CommanderSendInput,
) {
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const key = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const messageId = MessageId.make(`commander-send:${key}`);
  const stored = yield* Effect.forEach(input.media ?? [], storeMedia, { concurrency: 1 });
  const claimed =
    stored.length === 0
      ? { attachments: [], claimedPaths: [] }
      : yield* claimPendingAttachments({
          threadId: COMMANDER_THREAD_ID,
          attachments: stored,
        }).pipe(Effect.mapError((cause) => invalid(cause.message)));
  const attachments: ReadonlyArray<ChatAttachment> = claimed.attachments;
  const text = input.message ?? "";
  yield* threadManagement
    .dispatch({
      type: "commander.message.send",
      commandId: CommandId.make(`command:mcp:commander-send:${key}`),
      threadId: COMMANDER_THREAD_ID,
      messageId,
      text,
      attachments,
      ...(input.buttons === undefined ? {} : { buttons: input.buttons }),
      ...(input.approves === undefined ? {} : { approves: input.approves }),
      withdraw: input.withdraw ?? [],
    })
    .pipe(
      // A refused send would otherwise leave its copies for the stale-upload sweep.
      Effect.tapError(() => releaseClaimedAttachments(claimed.claimedPaths)),
      Effect.mapError((cause) => invalid(`Unable to send the message: ${String(cause)}`)),
    );
  if (input.approves !== undefined) {
    yield* recordApproval({ messageId, approves: input.approves }).pipe(
      Effect.mapError((cause) => invalid(cause.message)),
    );
  }
  return {
    messageId: text === "" && attachments.length === 0 ? null : messageId,
  };
});
