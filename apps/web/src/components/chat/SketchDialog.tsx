import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { isConfirmDialogActive, requestConfirmDialog } from "../../confirmDialog";
import { isContextMenuOpen } from "../../contextMenuFallback";
import { createCanvas } from "../../lib/imageCanvas";
import { encodeCanvas, readFileAsDataUrl } from "../../lib/imageCompression";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { composerFloatingLayerProps } from "./composerEventScope";
import {
  type EditedImage,
  ImageAnnotationOverlay,
  type ImageAnnotationStatus,
} from "./ImageAnnotationOverlay";
import { MEDIA_EDITOR_POPUP_CLASS_NAME, ZoomableImage } from "./ZoomableImage";

// The sheet is white in every theme, so these are fixed colors that read on white.
const SKETCH_COLORS = ["#000000", "#2563eb", "#ef4444", "#f59e0b", "#22c55e"];

/** A blank white picture to draw on, upright in an upright window. */
export async function createSketchSheet(view: Window): Promise<EditedImage | null> {
  const upright = view.innerHeight > view.innerWidth;
  const width = upright ? 1000 : 1600;
  const height = upright ? 1400 : 1000;
  const surface = createCanvas(width, height, "srgb");
  if (!surface) return null;
  surface.context.fillStyle = "#ffffff";
  surface.context.fillRect(0, 0, width, height);
  const blob = await encodeCanvas(surface.canvas, "srgb", 1, "image/png");
  if (!blob) return null;
  const file = new File([blob], "sketch.png", { type: "image/png" });
  return { src: await readFileAsDataUrl(file), file };
}

/** The picture editor over a blank sheet. */
export function SketchDialog({
  sheet,
  onAttach,
  onClose,
}: {
  readonly sheet: EditedImage;
  /** Adds the drawn picture to the message; false when the message could not take it. */
  readonly onAttach: (file: File) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const [status, setStatus] = useState<ImageAnnotationStatus>({ dirty: false, saving: false });

  const requestClose = () => {
    if (status.saving || isConfirmDialogActive()) return;
    const confirmation = status.dirty
      ? requestConfirmDialog(gt`Discard this sketch?`, { variant: "destructive" }, view)
      : undefined;
    if (!confirmation) {
      onClose();
      return;
    }
    void confirmation.then((confirmed) => {
      if (confirmed) onClose();
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Only Escape and the close button leave, so a stray click never loses a drawing.
        eventDetails.cancel();
        if (eventDetails.reason === "escape-key" && !isContextMenuOpen()) requestClose();
      }}
    >
      <DialogPopup
        {...composerFloatingLayerProps}
        data-sketch-sheet
        variant="media"
        mediaControlsPlacement="inside"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className={MEDIA_EDITOR_POPUP_CLASS_NAME}
      >
        <DialogTitle className="sr-only">{gt`Draw a sketch`}</DialogTitle>
        <div className="absolute end-0 top-0 z-20">
          <Button
            type="button"
            size="icon"
            variant="media-action"
            onClick={requestClose}
            aria-label={gt`Close sketch`}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
        <div className="relative z-10 flex max-h-full max-w-[var(--media-width)] flex-col items-center">
          <ZoomableImage
            src={sheet.src}
            name={sheet.file.name}
            mimeType={sheet.file.type}
            onError={onClose}
            overlay={
              <ImageAnnotationOverlay
                target={{
                  file: sheet.file,
                  name: sheet.file.name,
                  mimeType: sheet.file.type,
                  save: async (file) =>
                    (await onAttach(file)) ? { src: sheet.src, file } : null,
                }}
                colors={SKETCH_COLORS}
                doneLabel={gt`Add to message`}
                requiresMarks
                onStatusChange={setStatus}
                onSaved={onClose}
                // An empty sheet has nothing to add.
                onUnchanged={() => {}}
                onExit={requestClose}
              />
            }
          />
        </div>
      </DialogPopup>
    </Dialog>
  );
}
