// The bar is a pop-out the main page draws. This sets the window up; the page closes the session.
import * as Electron from "electron";

const BAR_WIDTH = 520;
const BAR_HEIGHT = 74;

export function skyDoveBarOptions(): Electron.BrowserWindowConstructorOptions {
  const { workArea } = Electron.screen.getPrimaryDisplay();
  return {
    x: Math.round(workArea.x + (workArea.width - BAR_WIDTH) / 2),
    y: workArea.y,
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // Takes clicks without taking focus from the app the user is in.
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
  };
}

const TEXT_BOX_SHORTCUT = "CommandOrControl+Shift+Space";

export function setUpSkyDoveBar(window: Electron.BrowserWindow): void {
  window.setAlwaysOnTop(true, "screen-saver");
  window.setContentProtection(true);
  window.showInactive();
  window.on("blur", () => window.setFocusable(false));
  // Works from any app while the bar is open. The bar's page shows its text box when it gets focus.
  Electron.globalShortcut.register(TEXT_BOX_SHORTCUT, () => {
    window.setFocusable(true);
    window.focus();
  });
  window.once("closed", () => Electron.globalShortcut.unregister(TEXT_BOX_SHORTCUT));
}
