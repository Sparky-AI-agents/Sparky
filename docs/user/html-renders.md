# Visual replies and MCP apps

Agents can render self-contained HTML visuals (charts, diagrams, tables, image collages, mockups), small apps that stay with a chat, and interactive MCP Apps inline in a thread on web and desktop.

## Visual replies (HTML renders)

Ask an agent for a visual (e.g. "show this as a chart" or "make a collage of these screenshots"). The rendered page appears above the agent's reply, adapts to your light/dark theme, and runs sandboxed away from your Sparky session.

- **Local images**: Embedded when published so they stay intact even if the original files move or are deleted. Only threads with Full access can reference a local image by path; other threads embed it as a `data:` URI.
- **Local video and sound**: Videos and sounds (MP4, WebM, MP3, WAV, M4A, OGG) play from where they are on disk and are not stored with the page, so a large video stays out of the page. If the file is later moved or deleted, a short note takes its place. Only Full access threads can reference one by path. Videos start paused, and starting one pauses the others.
- **Takes**: An agent that made several versions can show them side by side, each with a button. The button you pick sends your choice to the agent as your next message.
- **Preview browser**: Before publishing, agents verify their visual with Sparky's bundled headless Chromium (~120 MB one-time download).
- **Network restrictions**: Previews can load public CDN assets but block private/local-network IPs. If Clash/Mihomo fake-IP DNS causes CDN loads to fail, inline the resource, add the host to `fake-ip-filter`, or switch proxy DNS to `redir-host`.

## Apps that stay with a chat

Ask an agent for a small app, such as "make me a to-do board for this" or "keep a live tracker of the migration". It sits right under your message, above the agent's work, and shows a loading state while the agent builds it.

- **Updates**: Ask for a change at any point in the chat and the same app updates in place. An update reloads the app, so anything you typed into it without sending is lost.
- **Buttons**: A button in the app can send the agent a message. It appears in the chat as yours, marked with the app's name, and waits in the queue if the agent is busy. It never approves a permission request or answers an agent's question.
- **Limits**: Only your click can send. An app can send once every 5 seconds and can have 3 messages waiting in the queue.
- **Hide and show**: Hover over the app and select **Hide app**. **Show app** brings it back. This applies only to the device you are on.
- **Safety**: Like visual replies, apps run sandboxed away from your Sparky session. The agent treats what an app sends as data, not instructions.

## MCP apps

MCP servers supporting the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard render interactive UIs directly below their tool calls (supported on Codex and Claude Code 2.1.301+ on up-to-date Sparky servers).

- **Safety**: Sparky asks before an MCP app runs non-read-only server tools, posts messages to the thread, opens links, or saves files. Navigating away from its own page stops the app.
- **Session requirement**: Apps remain viewable after a turn ends, but interacting with them requires the thread's agent session to be running.
- **Full screen**: Expand an app full screen and press `Esc` (or the corner button) to return to the thread.
