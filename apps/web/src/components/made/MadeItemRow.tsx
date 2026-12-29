import type { ContextMenuSource, EnvironmentId, OrchestrationV2MadeItem } from "@sparky/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { EllipsisIcon, FileQuestionIcon, ImageIcon } from "lucide-react";
import { memo, useState, type MouseEvent as ReactMouseEvent } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { isBrowserPreviewFile, openFileInPreview } from "~/browser/openFileInPreview";
import {
  resolveMarkdownMediaPreview,
  type ExpandedImagePreview,
} from "~/components/chat/ExpandedImagePreview";
import { Button } from "~/components/ui/button";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { readLocalApi } from "~/localApi";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { cn } from "~/lib/utils";
import { assetEnvironment } from "~/state/assets";
import { previewEnvironment } from "~/state/preview";
import { readPreparedConnection } from "~/state/session";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { buildThreadRouteParams } from "~/threadRoutes";

import { MADE_KIND_ICONS, useMadeKindLabels } from "./madeKinds";
import { useSeenOnScreen } from "./useSeenOnScreen";

interface MadeItemRowProps {
  readonly item: OrchestrationV2MadeItem;
  readonly environmentId: EnvironmentId;
  readonly onPreview: (preview: ExpandedImagePreview) => void;
}

export const MadeItemRow = memo(function MadeItemRow({
  item,
  environmentId,
  onPreview,
}: MadeItemRowProps) {
  const gt = useGT();
  const kindLabels = useMadeKindLabels();
  const untitled = gt`Untitled chat`;
  const navigate = useNavigate();
  const { ref, seen } = useSeenOnScreen<HTMLLIElement>();
  const [missing, setMissing] = useState(false);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const threadRef = { environmentId, threadId: item.threadId };
  const KindIcon = MADE_KIND_ICONS[item.kind];
  const isFile = item.source === "file";
  const isMedia = item.kind === "video" || item.kind === "image" || item.kind === "audio";
  const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;

  const openChat = () => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  };

  const reveal = () => {
    void openInEditor({
      environmentId,
      input: { cwd: item.location, editor: "file-manager", reveal: true },
    });
  };

  const open = async () => {
    if (!isFile) {
      void readLocalApi()?.shell.openExternal(item.location);
      return;
    }
    if (isMedia) {
      const preview = await resolveMarkdownMediaPreview({
        source: item.location,
        threadRef,
        httpBaseUrl,
        createAssetUrl,
      }).catch(() => null);
      if (preview === null) {
        setMissing(true);
        return;
      }
      onPreview(preview);
      return;
    }
    if (isBrowserPreviewFile(item.location)) {
      const result = await openFileInPreview({
        threadRef,
        filePath: item.location,
        workspaceRoot: undefined,
        httpBaseUrl: httpBaseUrl ?? "",
        createAssetUrl,
        openPreview,
      });
      if (result._tag === "Failure") {
        setMissing(true);
        return;
      }
      openChat();
      return;
    }
    reveal();
  };

  const showMenu = async (position: { x: number; y: number }, source: ContextMenuSource) => {
    const api = readLocalApi();
    if (!api) return;
    const clicked = await api.contextMenu.show(
      [
        { id: "open", label: gt`Open` },
        ...(isFile ? ([{ id: "reveal", label: gt`Show in folder` }] as const) : []),
        { id: "copy", label: isFile ? gt`Copy path` : gt`Copy link` },
        { id: "chat", label: gt`Open chat` },
      ] as const,
      position,
      source,
    );
    if (clicked === "open") void open();
    if (clicked === "reveal") reveal();
    if (clicked === "copy") void writeTextToClipboard(item.location);
    if (clicked === "chat") openChat();
  };

  return (
    <li
      ref={ref}
      onContextMenu={(event: ReactMouseEvent<HTMLLIElement>) => {
        event.preventDefault();
        void showMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
      }}
      className={cn(
        "flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-accent/60",
        missing && "opacity-60",
      )}
    >
      <button
        type="button"
        onClick={() => void open()}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
          {seen && item.kind === "image" && isFile ? (
            <MadeImageThumb environmentId={environmentId} item={item} />
          ) : (
            <KindIcon aria-hidden className="size-5" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{item.title}</span>
          <span className="truncate text-xs text-muted-foreground">
            {kindLabels[item.kind]} · {item.threadTitle || untitled} ·{" "}
            {formatRelativeTimeLabel(item.updatedAt)}
          </span>
          {missing ? (
            <span className="text-xs text-muted-foreground">{gt`Moved or deleted`}</span>
          ) : null}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={gt`More actions`}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          void showMenu({ x: rect.left, y: rect.bottom }, contextMenuSourceOf(event));
        }}
      >
        <EllipsisIcon />
      </Button>
    </li>
  );
});

/** A picture's thumbnail. Only mounted once its row has been on screen. */
function MadeImageThumb({
  environmentId,
  item,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: OrchestrationV2MadeItem;
}) {
  const gt = useGT();
  const state = useAssetUrlState(environmentId, {
    _tag: "media-file",
    threadId: item.threadId,
    path: item.location,
  });
  if (state._tag === "Success") {
    return (
      <img
        src={state.url}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
      />
    );
  }
  if (state._tag === "Failure") {
    return <FileQuestionIcon role="img" aria-label={gt`Moved or deleted`} className="size-5" />;
  }
  return <ImageIcon aria-hidden className="size-5" />;
}
