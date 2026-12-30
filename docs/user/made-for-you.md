# Made for you

The **Made for you** tab, next to Settings, Pull requests, Issues and Usage at the bottom of the sidebar, lists everything your agents made, across all your chats: videos, pictures, sounds, apps and games, documents, and web pages. Newest first.

## What appears

- **Files a reply showed**: a local file linked or shown in an agent's final reply, when it is a result you open (video, image, sound, `.exe`, `.msi`, `.dmg`, `.zip`, `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.html`, `.md`). Source code is not listed.
- **Claude artifacts**: web links a chat published through Claude's Artifacts.
- The same file mentioned several times is one item, dated by its latest mention.
- Chats you deleted are never listed. Archived chats are.

## Using it

- Search by name, path or chat title, or filter by kind.
- Click an item to open it the way Sparky opens that kind: pictures, video and sound open in the preview; HTML and PDF files open in the chat's browser pane; other files are shown in your file manager; web links open in your browser.
- Right-click (or the `…` button) for **Open**, **Show in folder**, **Copy path** or **Copy link**, and **Open chat**.
- A file that was moved or deleted is marked **Moved or deleted**. The list keeps working.

## Limits

- Only the newest chats' replies are read. The page looks at the most recent replies that mention a result file.
- Relative paths are not picked up. A path with spaces is picked up from a link or inline code, not from plain text.
- Pages and small apps from `html_render` are not listed yet.
- The page shows the primary environment only.
- A hidden tab: turn **Made for you** off under **Settings → General → Navigation entries**.
