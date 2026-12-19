import { DesktopSaveFileInputSchema } from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

/** Asks where to save, then writes the file. False when the user cancels. */
export const saveFile = makeIpcMethod({
  channel: IpcChannels.SAVE_FILE_CHANNEL,
  payload: DesktopSaveFileInputSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.fileExport.saveFile")(function* (input, event) {
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const main = yield* electronWindow.main;
    if (Option.isNone(main) || event?.sender.id !== main.value.webContents.id) return false;
    const path = yield* Path.Path;
    const fileName = path.basename(input.fileName);
    const extension = path.extname(fileName).slice(1);
    const owner = yield* electronWindow.focusedMainOrFirst;
    const options: Electron.SaveDialogOptions = {
      defaultPath: path.join(Electron.app.getPath("downloads"), fileName),
      filters: extension === "" ? [] : [{ name: extension.toUpperCase(), extensions: [extension] }],
    };
    const result = yield* Effect.promise(() =>
      Option.match(owner, {
        onNone: () => Electron.dialog.showSaveDialog(options),
        onSome: (window) => Electron.dialog.showSaveDialog(window, options),
      }),
    );
    if (result.canceled || result.filePath === undefined) return false;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFile(result.filePath, Buffer.from(input.contents, input.encoding));
    return true;
  }),
});
