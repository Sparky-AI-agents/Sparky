import type { ChatFileAttachment, EnvironmentId } from "@sparky/contracts";
import { modelPreviewFormat } from "@sparky/shared/filePreview";
import { useGT } from "gt-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

// three.js loads only once a model is on screen.
const ModelViewer = lazy(() => import("./ModelViewer"));

// Parsing runs on the main thread, so larger files load only when opened.
const INLINE_MODEL_MAX_BYTES = 20 * 1024 * 1024;

export function ModelPreview(props: {
  readonly src: string;
  readonly name: string;
  readonly interactive: boolean;
  readonly onError: () => void;
}) {
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <ModelViewer key={props.src} {...props} />
    </Suspense>
  );
}

function VisibleModel({
  environmentId,
  attachment,
}: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatFileAttachment;
}) {
  const gt = useGT();
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const asset = useAssetUrlState(
    visible ? environmentId : null,
    visible
      ? {
          _tag: "attachment",
          attachmentId: attachment.id,
          fileName: attachment.name,
          mimeType: attachment.mimeType,
          disposition: "inline",
        }
      : null,
  );
  const src = asset._tag === "Success" ? asset.url : null;
  const failed = asset._tag === "Failure" || (src !== null && failedSrc === src);

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- IntersectionObserver keeps a WebGL context only while the model is on screen
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) setVisible(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={container}
      className="h-48 min-w-56 basis-full overflow-hidden rounded-xl bg-background/60"
    >
      {failed ? (
        <p className="flex size-full items-center justify-center px-3 text-center text-xs text-muted-foreground">
          {gt`Could not load this file.`}
        </p>
      ) : visible && src ? (
        <ModelPreview
          src={src}
          name={attachment.name}
          interactive={false}
          onError={() => setFailedSrc(src)}
        />
      ) : null}
    </div>
  );
}

/** A 3D view of a message's file; renders nothing for other files. */
export function InlineModelPreview(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatFileAttachment;
}) {
  const { attachment } = props;
  if (
    attachment.downloadable === false ||
    attachment.sizeBytes > INLINE_MODEL_MAX_BYTES ||
    modelPreviewFormat(attachment.name) === null
  )
    return null;
  return <VisibleModel key={attachment.id} {...props} />;
}
