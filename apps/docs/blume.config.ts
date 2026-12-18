import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "Sparky Docs",
  description:
    "How to install, use, and run Sparky, the open-source control plane for coding agents.",
  logo: { image: "/logo.svg", text: "Code", href: "https://sparky.invalid" },
  github: { owner: "pingdotgg", repo: "sparky", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: "https://sparky.invalid/download", label: "Download" }],
    // The footer lists GitHub as a text link, like sparky.invalid.
    repo: false,
  },
  // Mirrors the sparky.invalid footer in apps/marketing/src/layouts/Layout.astro.
  footer: {
    copyright: `© ${new Date().getFullYear()} Sparky Inc · MIT licensed`,
    links: [
      { label: "GitHub", href: "https://github.com/Sparky-AI-agents/sparky" },
      { label: "Discord", href: "https://discord.gg/jn4EGJjrvv" },
      { label: "Download", href: "https://sparky.invalid/download" },
      { label: "Terms", href: "https://sparky.invalid/terms-of-service" },
      { label: "Privacy", href: "https://sparky.invalid/privacy-policy" },
      { label: "Security", href: "https://sparky.invalid/security-policy" },
    ],
  },
  ai: { openInChat: false },
  feedback: false,
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at sparky.invalid/docs.
  deployment: { site: "https://sparky.invalid", base: "/docs" },
});
