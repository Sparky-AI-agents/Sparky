import type { EnvironmentId } from "@sparky/contracts";
import { modelPreviewFormat } from "@sparky/shared/filePreview";
import { useGT } from "gt-react";
import { type ComponentProps, lazy, Suspense, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { observeIntersection } from "~/lib/observeIntersection";
import type { ChatFileAttachment } from "~/types";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

// three.js loads only once a model is on screen.
const ModelViewer = lazy(() => import("./ModelViewer"));

export function ModelPreview(props: ComponentProps<typeof ModelViewer>) {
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

  // A WebGL context is held only while the model is on screen.
  const observe = (element: HTMLDivElement | null) => {
    if (!element) return;
    return observeIntersection(element, (entry) => setVisible(entry.isIntersecting));
  };

  return (
    <div
      ref={observe}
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
  // Parsing runs on the main thread, so larger files load only when opened.
  if (
    attachment.downloadable === false ||
    attachment.sizeBytes > 20 * 1024 * 1024 ||
    modelPreviewFormat(attachment.name) === null
  )
    return null;
  return <VisibleModel key={attachment.id} {...props} />;
}
