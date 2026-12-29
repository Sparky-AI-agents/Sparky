import {
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  type ContextMenuSource,
  type EnvironmentId,
  type OrchestrationV2MadeItem,
} from "@sparky/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  AppWindowIcon,
  EllipsisIcon,
  FileQuestionIcon,
  FileTextIcon,
  FilmIcon,
  GlobeIcon,
  ImageIcon,
  MusicIcon,
} from "lucide-react";
import { memo, useCallback, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { isBrowserPreviewFile, openFileInPreview } from "~/browser/openFileInPreview";
import { isPreviewAvailableFor } from "~/browser/previewRuntime";
import {
  resolveMarkdownMediaPreview,
  type ExpandedImagePreview,
} from "~/components/chat/ExpandedImagePreview";
import { Button } from "~/components/ui/button";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { readLocalApi } from "~/localApi";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { assetEnvironment } from "~/state/assets";
import { useEnvironment } from "~/state/environments";
import { previewEnvironment } from "~/state/preview";
import { readPreparedConnection, useEnvironmentScope } from "~/state/session";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { buildThreadRouteParams } from "~/threadRoutes";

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
  const untitled = gt`Untitled chat`;
  const navigate = useNavigate();
  const [missing, setMissing] = useState(false);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor);
  const threadRef = { environmentId, threadId: item.threadId };
  const [KindIcon, kindLabel] = (
    {
      video: [FilmIcon, gt`Video`],
      image: [ImageIcon, gt`Picture`],
      audio: [MusicIcon, gt`Sound`],
      app: [AppWindowIcon, gt`App or game`],
      document: [FileTextIcon, gt`Document`],
      web: [GlobeIcon, gt`Web page`],
    } as const
  )[item.kind];
  const isFile = item.source === "file";
  // The same grants the chat asks for before it offers these on a file link.
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canPreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const serverConfig = useEnvironment(environmentId)?.serverConfig;
  const canReveal =
    canOperate &&
    serverConfig?.shellRevealInFileManager === true &&
    serverConfig.availableEditors.includes("file-manager");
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
    if (item.kind === "video" || item.kind === "image") {
      const preview = await resolveMarkdownMediaPreview({
        source: item.location,
        // Already a path: `#`, `?` and `%` in it are part of the name.
        resolvedFilePath: item.location,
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
    const isPage = isBrowserPreviewFile(item.location);
    if (isPage && canPreview && isPreviewAvailableFor(environmentId)) {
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
    if (!isPage && item.kind !== "audio" && canReveal) {
      reveal();
      return;
    }
    // Sounds, and files this client cannot preview or reveal, play or read in the chat's panel.
    useRightPanelStore.getState().openFile(threadRef, item.location);
    openChat();
  };

  const showMenu = async (position: { x: number; y: number }, source: ContextMenuSource) => {
    const api = readLocalApi();
    if (!api) return;
    const clicked = await api.contextMenu.show(
      [
        { id: "open", label: gt`Open` },
        ...(isFile && canReveal ? ([{ id: "reveal", label: gt`Show in folder` }] as const) : []),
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
      onContextMenu={(event) => {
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
          {item.kind === "image" && isFile ? (
            <MadeImageThumb environmentId={environmentId} item={item} />
          ) : (
            <KindIcon aria-hidden className="size-5" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{item.title}</span>
          <span className="truncate text-xs text-muted-foreground">
            {kindLabel} · {item.threadTitle || untitled} · {formatRelativeTimeLabel(item.updatedAt)}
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

/** A picture's thumbnail. Its URL is asked for only once it has been on screen. */
function MadeImageThumb({
  environmentId,
  item,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: OrchestrationV2MadeItem;
}) {
  const gt = useGT();
  const [seen, setSeen] = useState(false);
  const ref = useCallback((element: HTMLSpanElement) => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const state = useAssetUrlState(
    environmentId,
    seen ? { _tag: "media-file", threadId: item.threadId, path: item.location } : null,
  );
  return (
    <span ref={ref} className="flex size-full items-center justify-center">
      {state._tag === "Success" ? (
        <img src={state.url} alt="" decoding="async" className="size-full object-cover" />
      ) : state._tag === "Failure" ? (
        <FileQuestionIcon role="img" aria-label={gt`Moved or deleted`} className="size-5" />
      ) : (
        <ImageIcon aria-hidden className="size-5" />
      )}
    </span>
  );
}
