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

export function setUpSkyDoveBar(window: Electron.BrowserWindow): void {
  window.setAlwaysOnTop(true, "screen-saver");
  window.setContentProtection(true);
  window.showInactive();
  window.on("blur", () => window.setFocusable(false));
}
