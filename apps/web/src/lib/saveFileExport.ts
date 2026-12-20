export interface FileExport {
  readonly fileName: string;
  readonly mimeType: string;
  /** Text, or base64 when `encoding` says so. */
  readonly contents: string;
  readonly encoding: "utf8" | "base64";
}

function bytesOf(file: FileExport): Uint8Array<ArrayBuffer> {
  if (file.encoding === "utf8") return new TextEncoder().encode(file.contents);
  return Uint8Array.from(atob(file.contents), (character) => character.charCodeAt(0));
}

/**
 * Desktop shows a save dialog. The web app downloads the file. Resolves false when the user
 * cancels the desktop dialog.
 */
export async function saveFileExport(file: FileExport): Promise<boolean> {
  const bridge = window.desktopBridge;
  if (bridge) return bridge.saveFile(file);
  const url = URL.createObjectURL(new Blob([bytesOf(file)], { type: file.mimeType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.fileName;
  anchor.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
  return true;
}
