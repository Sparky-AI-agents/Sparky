import { formatVideoTime } from "@sparky/shared/composerContextReferences";
import { useGT } from "gt-react";
import { BookmarkPlusIcon, XIcon } from "lucide-react";
import { createContext, type FormEvent, use, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { isContextMenuOpen } from "../../contextMenuFallback";
import { createCanvas } from "../../lib/imageCanvas";
import { encodeCanvas, readFileAsDataUrl } from "../../lib/imageCompression";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { type EditedImage, ImageAnnotationOverlay } from "../chat/ImageAnnotationOverlay";
import { ZoomableImage } from "../chat/ZoomableImage";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

export interface VideoMoment {
  /** The frame, with whatever the user drew on it. */
  readonly file: File;
  readonly seconds: number;
  readonly note: string;
  readonly videoName: string;
  readonly videoPath: string;
}

/** Adds a moment to the message box; null where there is no message box to add to. */
export const VideoMomentContext = createContext<((moment: VideoMoment) => Promise<boolean>) | null>(
  null,
);

/**
 * The shown frame at the video's own size, or null before one is decoded. Throws a
 * `SecurityError` for a video another site serves without CORS.
 */
async function captureVideoFrame(video: HTMLVideoElement): Promise<EditedImage | null> {
  const { videoWidth: width, videoHeight: height } = video;
  if (!width || !height || video.seeking || video.readyState < video.HAVE_CURRENT_DATA) return null;
  const surface = createCanvas(width, height, "srgb");
  if (!surface) throw new Error("Canvas is unavailable.");
  surface.context.drawImage(video, 0, 0, width, height);
  // Reading one pixel is what reports a tainted canvas; the encoder fails less clearly.
  surface.context.getImageData(0, 0, 1, 1);
  const blob = await encodeCanvas(surface.canvas, "srgb", 1, "image/png");
  if (!blob) throw new Error("The frame could not be encoded.");
  const name = `moment-${formatVideoTime(video.currentTime).replaceAll(":", "-")}.png`;
  const file = new File([blob], name, { type: "image/png" });
  return { src: await readFileAsDataUrl(file), file };
}

interface FrameMark {
  readonly seconds: number;
  readonly image: EditedImage;
  readonly drawing: boolean;
}

/** Pauses a video and turns the shown frame into a picture to draw on and send. */
export function MarkVideoMomentButton({
  getVideo,
  videoName,
  videoPath,
  compact = false,
}: {
  readonly getVideo: () => HTMLVideoElement | null;
  readonly videoName: string;
  readonly videoPath: string;
  /** An icon for a media toolbar rather than a labelled button. */
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const addMoment = use(VideoMomentContext);
  const [mark, setMark] = useState<FrameMark | null>(null);
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  if (!addMoment) return null;
  const label = gt`Mark this moment`;

  const close = () => {
    // The dialog unmounts outright, so it cannot return focus itself.
    flushSync(() => {
      setMark(null);
      setNote("");
      setAdding(false);
    });
    buttonRef.current?.focus({ preventScroll: true });
  };

  const fail = (description: string) => {
    toastManager.add({ type: "error", title: gt`Could not mark this moment`, description });
  };

  const start = () => {
    const video = getVideo();
    if (!video) {
      fail(gt`The video hasn't loaded this frame yet.`);
      return;
    }
    video.pause();
    const seconds = video.currentTime;
    void captureVideoFrame(video).then(
      (image) => {
        if (image) setMark({ seconds, image, drawing: true });
        else fail(gt`The video hasn't loaded this frame yet.`);
      },
      (error: unknown) => {
        fail(
          error instanceof DOMException && error.name === "SecurityError"
            ? gt`This video comes from another site, so its frames can't be captured.`
            : gt`This frame could not be captured.`,
        );
      },
    );
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!mark || adding) return;
    setAdding(true);
    const moment = {
      file: mark.image.file,
      seconds: mark.seconds,
      note,
      videoName,
      videoPath,
    };
    void addMoment(moment).then((added) => {
      if (added) {
        close();
        toastManager.add({
          type: "success",
          title: gt`Added ${{ time: formatVideoTime(moment.seconds) }} to your message`,
        });
        return;
      }
      setAdding(false);
      toastManager.add({
        type: "error",
        title: gt`Unable to add to chat`,
        description: gt`The message box can't take this attachment right now.`,
      });
    });
  };

  const draw = () => setMark((current) => current && { ...current, drawing: false });

  return (
    <>
      {compact ? (
        <SharedTooltipTrigger
          render={
            <Button
              ref={buttonRef}
              type="button"
              aria-label={label}
              onClick={start}
              size="icon"
              variant="media-action"
            />
          }
          label={label}
        >
          <BookmarkPlusIcon aria-hidden="true" />
        </SharedTooltipTrigger>
      ) : (
        <Button ref={buttonRef} type="button" size="sm" variant="outline" onClick={start}>
          <BookmarkPlusIcon aria-hidden="true" />
          {label}
        </Button>
      )}
      {mark ? (
        <Dialog
          open
          onOpenChange={(open, eventDetails) => {
            if (open) return;
            // Only Escape and Cancel leave, so a stray click never loses a drawing or note.
            if (eventDetails.reason !== "escape-key" || isContextMenuOpen()) {
              eventDetails.cancel();
              return;
            }
            close();
          }}
        >
          <DialogPopup
            {...composerFloatingLayerProps}
            variant="media"
            mediaControlsPlacement="inside"
            showCloseButton={false}
            bottomStickOnMobile={false}
            className="row-start-1 h-full max-h-[92vh] w-[92vw] max-w-[92vw] items-center justify-center overflow-visible [--media-width:92vw] [--media-height:min(calc((100vh-var(--native-titlebar-height,0px))*0.86),calc(100vh-var(--native-titlebar-height,0px)-160px))] sm:[--media-width:calc(92vw-96px)]"
            // The preview underneath pages through its media on arrow keys.
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.stopPropagation();
            }}
          >
            <DialogTitle className="sr-only">{label}</DialogTitle>
            {/* A nested dialog gets no backdrop of its own, so this hides the video behind. */}
            <div aria-hidden className="absolute inset-0 rounded-xl bg-black/95" />
            <div className="absolute end-0 top-0 z-20">
              <Button
                type="button"
                size="icon"
                variant="media-action"
                onClick={close}
                aria-label={mark.drawing ? gt`Cancel drawing` : gt`Cancel`}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
            <div className="relative z-10 flex max-h-full max-w-[var(--media-width)] flex-col items-center gap-3">
              <ZoomableImage
                key={mark.image.src}
                src={mark.image.src}
                name={mark.image.file.name}
                mimeType={mark.image.file.type}
                onError={() => {
                  close();
                  fail(gt`This frame could not be captured.`);
                }}
                overlay={
                  mark.drawing ? (
                    <ImageAnnotationOverlay
                      target={{
                        file: mark.image.file,
                        name: mark.image.file.name,
                        mimeType: mark.image.file.type,
                        save: async (file) => ({ src: await readFileAsDataUrl(file), file }),
                      }}
                      onStatusChange={() => {}}
                      onSaved={(image) =>
                        setMark((current) => current && { ...current, image, drawing: false })
                      }
                      onUnchanged={draw}
                      onExit={close}
                    />
                  ) : undefined
                }
              />
              {mark.drawing ? null : (
                <form
                  onSubmit={add}
                  className="flex w-[min(32rem,var(--media-width))] items-center gap-2 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground"
                >
                  <span className="ps-1.5 text-sm font-medium tabular-nums">
                    {formatVideoTime(mark.seconds)}
                  </span>
                  <Input
                    ref={(input: HTMLInputElement | null) => input?.focus({ preventScroll: true })}
                    size="compact"
                    aria-label={gt`Note about this moment`}
                    placeholder={gt`Add a note (optional)`}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={adding}>
                    {gt`Add to message`}
                  </Button>
                </form>
              )}
            </div>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
