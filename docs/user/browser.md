# Built-in browser

Sparky includes a built-in preview browser beside your conversation so you and your agents can inspect local dev servers, annotate UI issues, record flows, and test web apps without leaving the thread.

## Open and navigate

- Open the right panel in a thread and choose **Browser** (or click a running dev server in the thread's **Servers** list).
- **Find on page**: Press `mod+f` inside a desktop browser tab (or use its **⋮** menu if the page intercepts `mod+f`).
- **Default browser (macOS)**: You can set the desktop app as your [default web browser](./default-browser.md).
- **From the terminal**: On Linux hosts, pages that commands in a thread's terminal open, like sign-in links, can open as tabs here. On the desktop app this follows **Open links in** ([details](./terminal.md#links-that-open-a-browser)).

## Profiles, viewports, and settings

Configure defaults in **Settings → Browser**:

- **Browser profiles**: Maintain separate cookie/storage profiles and set a **Default browser profile**. Desktop users can copy signed-in cookies from Chrome, Safari, Firefox, Zen, or Helium ([Import browser sessions](./browser-import.md)).
- **Viewport, zoom & appearance**: Set **Default browser viewport** (fill, freeform, or phone/tablet presets with portrait/landscape rotation), **Default browser zoom**, and **Default browser appearance** (system/light/dark).
- **Links & search**: Configure **Open links in** and **Search engine**.

## Pick elements, annotate, and record

- **Element picker & annotations**: Pick elements or annotate regions on the page to attach them directly into the composer as inline context chips.
- **Hand a tab to your agent**: Drag a browser tab onto the message box, or right-click it and choose **Add to message**. The message gets a chip with the page's title. When the tab is still open in the same chat, the agent works in that exact tab instead of opening a new one; otherwise it only sees the title and address. Clicking a sent chip opens its tab if it still exists.
- **Screen recordings**: Record browser interactions directly from the tab toolbar. Configure **Browser recording frame rate**, **Show key presses in recordings**, and **Show mouse presses in recordings** in **Settings → Browser**.

## Game mode

In the desktop app, you can play a game your agent is building and hand the agent a record of what happened. Open the game in a browser tab, choose **Play and record** in the toolbar, and press **Start**. Nothing is recorded before that.

While you play, a small bar shows the time and lets you turn the microphone on or off, **Mark this moment** (or press `F8`), and **Stop**. When you stop, you can **Add to message** or **Throw away**. Nothing reaches your agent until you send the message. Recording stops by itself after 20 minutes.

What is recorded:

- Keys and mouse buttons you press in the game's tab. Keys typed into password fields and keys pressed outside the tab are not recorded.
- Page changes, console errors, freezes, and frame drops.
- A picture of the tab every few seconds, and at each mark and error. No pictures are taken while a password field is focused.
- What you say, as text, if you turn the microphone on. It uses your voice input from **Settings → Voice**, and the sound itself is not kept.

An AI model from your provider reads what you add to a message, so don't type passwords or other secrets while recording. Keys and mouse input inside a frame embedded in the page are not recorded.

Nothing is saved until you choose **Add to message**. The log and pictures are then stored on your computer in a `game-sessions` folder inside Sparky's `browser-artifacts` folder, and stay there until you delete them. If the chat's environment can't read that folder, the message gets a copy of the log and a few pictures.

### Programs (Windows)

For a game that runs in its own window, choose **A program window** and pick it. Sparky takes pictures of that one window and can record your voice, but not your keys or mouse. A game in exclusive fullscreen may come out black, so run it in a window or borderless.

## Agent browser access

Agents can open tabs, navigate, click, type, inspect accessibility snapshots, and take screenshots using Sparky's `preview_*` tools.

- Toggle **Settings → Browser → Agent browser access** (per environment or project override; takes effect when the next agent session starts). When it is off, Sparky also stops turning on [Claude in Chrome](./providers-claude.md#claude-in-chrome) automatically. Your own Claude in Chrome settings, such as `--chrome`, still apply.
- **Floating preview**: By default, agent-opened tabs float over chat, and closing the right panel floats its browser tab (**Settings → Browser → Auto-show floating preview**). Turn this off to open agent tabs in the right panel instead and to close the panel without a float.
- **Take control**: Click **Take control** before interacting with an agent's tab, and release control when you want the agent to resume.
