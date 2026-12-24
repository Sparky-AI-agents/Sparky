import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type IDisposable, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import symbolsFontUrl from "../fonts/SymbolsNerdFontMono-Regular.woff2?url";

export interface TerminalColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface TerminalTheme {
  readonly foreground: TerminalColor;
  readonly background: TerminalColor;
  readonly cursor: TerminalColor;
  readonly palette?: readonly TerminalColor[];
  readonly selectionBackground?: string;
}

export interface TerminalFont {
  readonly family?: string;
  readonly size?: number;
}

export interface TerminalFindMatch {
  readonly row: number;
  readonly index: number;
}

export interface TerminalSelectionPosition {
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
}

export interface XtermTerminalSurfaceOptions {
  readonly theme: TerminalTheme;
  readonly font?: TerminalFont;
  /** Read after font loading. */
  readonly visible?: boolean;
  readonly onData: (data: string) => void;
  /** Input bytes that are not UTF-8, one UTF-16 code unit per byte. */
  readonly onBinary: (data: string) => void;
  /** The terminal's own answers to PTY queries; xterm.js also sends them through onData. */
  readonly onReply: (data: string) => void;
  readonly onResize: (cols: number, rows: number) => void;
  readonly onSelectionChange: () => void;
  /** Return true to let the terminal handle the key, false when the app has consumed it. */
  readonly beforeKey: (event: KeyboardEvent) => boolean;
  readonly onLinkActivate: (text: string, event: MouseEvent) => void;
  readonly canActivateLink?: (text: string) => boolean;
  readonly validateLink?: (text: string) => Promise<boolean>;
  /** The terminal's working folder: an unquoted path under it may hold the folder's spaces. */
  readonly linkFolder?: string;
  readonly onLinkHover?: (text: string | null, ...fallbackTexts: string[]) => void;
  /** The host must prevent the default menu; native Paste cannot reach a canvas terminal. */
  readonly onContextMenu?: (event: MouseEvent) => void;
}

const DEFAULT_FONT_FAMILY =
  '"CaskaydiaCove Nerd Font", "PowerlineSymbols", "SFMono-Regular", Menlo, Consolas, monospace';
const DEFAULT_FONT_SIZE = 13;
const MAX_FIND_MATCHES = 1000;
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/g;
const PATH_PATTERN = /(?:\.{0,2}\/)?[\w@.+-]+(?:\/[\w@.+-]+)+/g;

const symbolsFontLoads = new WeakMap<Document, Promise<void>>();

function ensureSymbolsFont(doc: Document): Promise<void> {
  const loading = symbolsFontLoads.get(doc);
  if (loading !== undefined) return loading;
  const load = (async () => {
    try {
      const DocumentFontFace = doc.defaultView?.FontFace ?? FontFace;
      const url = new URL(symbolsFontUrl, doc.baseURI).href;
      const face = new DocumentFontFace("Symbols Nerd Font Mono", `url(${url})`);
      doc.fonts.add(await face.load());
    } catch {}
  })();
  symbolsFontLoads.set(doc, load);
  return load;
}

function hexColor(color: TerminalColor): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
}

const ANSI_COLOR_NAMES = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

function toXtermTheme(theme: TerminalTheme): ITheme {
  const palette = theme.palette ?? [];
  const ansi: Partial<Record<(typeof ANSI_COLOR_NAMES)[number], string>> = {};
  ANSI_COLOR_NAMES.forEach((name, index) => {
    const color = palette[index];
    if (color !== undefined) ansi[name] = hexColor(color);
  });
  return {
    foreground: hexColor(theme.foreground),
    background: hexColor(theme.background),
    cursor: hexColor(theme.cursor),
    ...(theme.selectionBackground === undefined
      ? {}
      : { selectionBackground: theme.selectionBackground }),
    ...ansi,
  };
}

function fontFamilyOf(font: TerminalFont | undefined): string {
  const family = font?.family?.trim();
  return family && family.length > 0 ? `${family}, ${DEFAULT_FONT_FAMILY}` : DEFAULT_FONT_FAMILY;
}

/** The web terminal surface, backed by xterm.js. Method names are the surface contract the drawer and sign-in terminal use. */
export class XtermTerminalSurface {
  private readonly term: Terminal;
  private readonly fitAddon: FitAddon;
  private readonly disposables: IDisposable[] = [];
  private readonly mount: HTMLElement;
  private options: XtermTerminalSurfaceOptions;
  private grid: { readonly cols: number; readonly rows: number } | null = null;

  private constructor(mount: HTMLElement, options: XtermTerminalSurfaceOptions) {
    this.mount = mount;
    this.options = options;
    this.term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      scrollback: 10_000,
      fontFamily: fontFamilyOf(options.font),
      fontSize: options.font?.size ?? DEFAULT_FONT_SIZE,
      theme: toXtermTheme(options.theme),
    });
    this.fitAddon = new FitAddon();
    this.term.loadAddon(this.fitAddon);
    this.term.open(mount);
    this.disposables.push(
      this.term.onData((data) => this.options.onData(data)),
      this.term.onBinary((data) => this.options.onBinary(data)),
      this.term.onResize(({ cols, rows }) => this.options.onResize(cols, rows)),
      this.term.onSelectionChange(() => this.options.onSelectionChange()),
      this.term.registerLinkProvider({
        provideLinks: (lineNumber, callback) => {
          void this.linksOnLine(lineNumber).then(callback);
        },
      }),
    );
    this.term.attachCustomKeyEventHandler((event) => this.options.beforeKey(event));
    this.term.textarea?.classList.add("sparky-terminal-input");
    const onContextMenu = (event: MouseEvent) => this.options.onContextMenu?.(event);
    mount.addEventListener("contextmenu", onContextMenu);
    this.disposables.push({
      dispose: () => mount.removeEventListener("contextmenu", onContextMenu),
    });
    if (options.visible !== false) this.fit();
  }

  static async create(
    mount: HTMLElement,
    options: XtermTerminalSurfaceOptions,
  ): Promise<XtermTerminalSurface> {
    await ensureSymbolsFont(mount.ownerDocument);
    return new XtermTerminalSurface(mount, options);
  }

  private async linksOnLine(lineNumber: number) {
    const line = this.term.buffer.active.getLine(lineNumber - 1);
    if (line === undefined) return undefined;
    const text = line.translateToString(true);
    const candidates: { text: string; start: number }[] = [];
    for (const match of text.matchAll(URL_PATTERN)) {
      candidates.push({ text: match[0], start: match.index ?? 0 });
    }
    for (const match of text.matchAll(PATH_PATTERN)) {
      candidates.push({ text: match[0], start: match.index ?? 0 });
    }
    const links = [];
    for (const candidate of candidates) {
      const isUrl = candidate.text.startsWith("http");
      if (
        !isUrl &&
        this.options.validateLink &&
        !(await this.options.validateLink(candidate.text))
      ) {
        continue;
      }
      const { text: linkText } = candidate;
      links.push({
        range: {
          start: { x: candidate.start + 1, y: lineNumber },
          end: { x: candidate.start + linkText.length, y: lineNumber },
        },
        text: linkText,
        activate: (event: MouseEvent) => {
          if (this.options.canActivateLink && !this.options.canActivateLink(linkText)) return;
          this.options.onLinkActivate(linkText, event);
        },
        hover: () => this.options.onLinkHover?.(linkText),
        leave: () => this.options.onLinkHover?.(null),
      });
    }
    return links.length > 0 ? links : undefined;
  }

  setVisible(visible: boolean): void {
    this.options = { ...this.options, visible };
    if (visible) this.fit();
  }

  write(data: string): void {
    this.term.write(data);
  }

  resetAndWrite(data: string): void {
    this.term.reset();
    this.term.write(data);
  }

  setTheme(theme: TerminalTheme): void {
    this.term.options.theme = toXtermTheme(theme);
  }

  /** Links are resolved on each render from the current options, so there is nothing to refresh. */
  refreshLinkActivation(): void {}

  heightForRows(rows: number): number {
    const fontSize = this.term.options.fontSize ?? DEFAULT_FONT_SIZE;
    const lineHeight = this.term.options.lineHeight ?? 1;
    return Math.ceil(rows * fontSize * lineHeight * 1.2);
  }

  async setFont(font: TerminalFont): Promise<void> {
    this.term.options.fontFamily = fontFamilyOf(font);
    this.term.options.fontSize = font.size ?? DEFAULT_FONT_SIZE;
    await ensureSymbolsFont(this.mount.ownerDocument);
    this.fit();
  }

  resendSize(): void {
    this.options.onResize(this.term.cols, this.term.rows);
  }

  /** Returns true when the terminal's size changed. */
  fit(): boolean {
    const before = `${this.term.cols}x${this.term.rows}`;
    if (this.grid !== null) {
      this.term.resize(this.grid.cols, this.grid.rows);
    } else {
      this.fitAddon.fit();
    }
    return `${this.term.cols}x${this.term.rows}` !== before;
  }

  /** A shared grid pins the terminal to the PTY's size; null returns to fitting the container. */
  setSharedGrid(grid: { readonly cols: number; readonly rows: number } | null): void {
    this.grid = grid;
    this.fit();
  }

  /** The hidden textarea that receives keyboard input and IME composition. */
  get input(): HTMLTextAreaElement {
    return this.term.textarea as HTMLTextAreaElement;
  }

  focus(): void {
    this.term.focus();
  }

  /** Pastes what `read` returns, unless `isCurrent` says a newer paste request has superseded it. */
  async pasteFromClipboard(
    read: () => Promise<string>,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    const text = await read();
    if (!isCurrent() || text.length === 0) return;
    this.term.paste(text);
  }

  hasSelection(): boolean {
    return this.term.hasSelection();
  }

  getSelection(): string {
    return this.term.getSelection();
  }

  getSelectionCellCount(): number {
    return this.term.getSelection().length;
  }

  getSelectionPosition(): TerminalSelectionPosition | null {
    return this.term.getSelectionPosition() ?? null;
  }

  /** The selected rows as text, one line per row, blank rows included so line offsets hold. */
  getSelectionRows(): string {
    const position = this.term.getSelectionPosition();
    if (position === undefined) return "";
    const buffer = this.term.buffer.active;
    const rows: string[] = [];
    for (let row = position.start.y; row <= position.end.y; row += 1) {
      rows.push(buffer.getLine(row)?.translateToString(true) ?? "");
    }
    return rows.join("\n");
  }

  selectAll(): void {
    this.term.selectAll();
  }

  clearSelection(_options: { source?: "user" | "output" } = {}): void {
    this.term.clearSelection();
  }

  clearFindCache(): void {}

  findMatches(query: string): readonly TerminalFindMatch[] {
    const needle = query.toLowerCase();
    if (needle.length === 0) return [];
    const buffer = this.term.buffer.active;
    const matches: TerminalFindMatch[] = [];
    for (let row = 0; row < buffer.length && matches.length < MAX_FIND_MATCHES; row += 1) {
      const text = buffer.getLine(row)?.translateToString(true).toLowerCase() ?? "";
      let index = text.indexOf(needle);
      while (index !== -1 && matches.length < MAX_FIND_MATCHES) {
        matches.push({ row, index });
        index = text.indexOf(needle, index + needle.length);
      }
    }
    return matches;
  }

  revealMatch(match: TerminalFindMatch, query: string): void {
    this.term.select(match.index, match.row, query.length);
    this.term.scrollToLine(Math.max(0, match.row - Math.floor(this.term.rows / 2)));
  }

  scrollToBottom(): void {
    this.term.scrollToBottom();
  }

  isAtBottom(): boolean {
    const buffer = this.term.buffer.active;
    return buffer.viewportY >= buffer.baseY;
  }

  isAlternateScreen(): boolean {
    return this.term.buffer.active.type === "alternate";
  }

  dispose(): void {
    for (const disposable of this.disposables.splice(0)) disposable.dispose();
    this.term.dispose();
  }
}
