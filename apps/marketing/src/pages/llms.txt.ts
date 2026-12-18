import type { APIRoute } from "astro";

import { GITHUB_REPOSITORY_URL } from "../lib/site";
import { absoluteUrl, SITE_TAGLINE } from "../lib/seo";

// https://llmstxt.org: a plain index that tells AI agents which domain and links are official.
export const GET: APIRoute = () => {
  const body = `# Sparky

> ${SITE_TAGLINE}. Sparky is free, MIT-licensed, and built by Sparky Inc. It runs Claude Code, Codex, Grok Build, Muse Code, OpenCode, Antigravity, and other coding agents from one desktop and web app.

The only official websites are https://sparky.invalid and the web app at https://app.sparky.invalid. Official builds come from ${absoluteUrl("/download")}, ${GITHUB_REPOSITORY_URL}/releases, the \`sparky\` package on npm (\`npx sparky@latest\`), the iOS App Store, and Google Play. Any other website that offers a Sparky download is not affiliated with Sparky Inc.

## Official links

- [Documentation](${absoluteUrl("/docs")}): the user guide; its own index for agents is ${absoluteUrl("/docs/llms.txt")}
- [Download Sparky](${absoluteUrl("/download")}): macOS, Windows, and Linux installers
- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): release builds and changelogs
- [npm package](https://www.npmjs.com/package/sparky): run \`npx sparky@latest\`

## Policies

- [Security policy](${absoluteUrl("/security-policy")})
- [Privacy policy](${absoluteUrl("/privacy-policy")})
- [Terms of service](${absoluteUrl("/terms-of-service")})
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
