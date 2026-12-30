const PICTURE_WIDTH = 640;
const PICTURE_QUALITY = 0.6;

/** Holds the video of one program window, to take pictures from. No audio, and nothing is saved. */
export async function openWindowFrames(sourceId: string, onClosed: () => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      // Electron's window capture constraints, which the DOM types don't describe.
      mandatory: {
        chromeMediaSource: "desktop",
        chromeMediaSourceId: sourceId,
        maxWidth: 1280,
        maxHeight: 720,
        maxFrameRate: 2,
      },
    } as object as MediaTrackConstraints,
  });
  const stop = () => stream.getTracks().forEach((track) => track.stop());
  const video = document.createElement("video");
  video.muted = true;
  video.srcObject = stream;
  try {
    await video.play();
  } catch (error) {
    stop();
    throw error;
  }
  for (const track of stream.getTracks()) {
    track.addEventListener("ended", onClosed, { once: true });
  }

  return {
    stop,
    capture: async (): Promise<Uint8Array | null> => {
      if (video.videoWidth === 0) return null;
      const scale = Math.min(1, PICTURE_WIDTH / video.videoWidth);
      const canvas = new OffscreenCanvas(
        Math.round(video.videoWidth * scale),
        Math.round(video.videoHeight * scale),
      );
      const surface = canvas.getContext("2d");
      if (!surface) return null;
      surface.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: PICTURE_QUALITY });
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
}
