import type { Messages } from "./en";

export const sv: Messages = {
  layout: {
    defaultTitle: "Sparky",
    defaultDescription: "Sparky. Kontrollpanelen med öppen källkod för kodagenter.",
    socialImageAlt:
      "Sparky: kontrollpanelen med öppen källkod för kodagenter, med Claude Code, Codex, OpenCode, Grok Build, Muse Code och Antigravity.",
    homeLabel: "Sparkys startsida",
    docs: "Dokumentation",
    webApp: "Webbapp",
    download: "Ladda ned",
    starsLabel: "Ge Sparky en stjärna på GitHub, {stars} stjärnor",
    githubStars: "{stars} GitHub-stjärnor",
    language: "Språk",
    mitLicensed: "MIT-licensierad",
    terms: "Villkor",
    privacy: "Integritet",
    security: "Säkerhet",
  },
  home: {
    title: "Sparky | Kontrollpanelen med öppen källkod för kodagenter",
    description: "Sparky. Kontrollpanelen med öppen källkod för kodagenter.",
    heroTitle: ["Kontrollpanelen", "med öppen källkod", "för kodagenter."],
    heroSub:
      "Styr Claude Code, Codex, Antigravity, OpenCode, Grok Build och Muse Code från ett och samma ställe. Använd ditt eget abonnemang. Forka hela grejen.",
    downloadForMac: "Ladda ned för macOS",
    downloadForWindows: "Ladda ned för Windows",
    downloadForLinux: "Ladda ned för Linux",
    sourceLink: "Sno koden (lagligt)",
    screenshotAlt: "Sparky kör subagenter från Claude, Codex, Muse och Gemini i samma tråd",
    endorsementsTitle: "Tolererat av över {users} utvecklare",
    endorsementsSub: "Några har till och med tweetat om det.",
    endorsementsLabel: "Omdömen från utvecklare",
    readPost: "Läs inlägget från {handle} på X",
    harnessTitle: "Ta med eget abonnemang",
    harnessBody:
      "Sparky säljer inte vidare tokens. Anslut Claude Code, Codex, Antigravity, OpenCode, Grok Build eller Muse Code med de inloggningsuppgifter du redan har. Vi orkestrerar dem, du behåller ditt abonnemang.",
    googleSignIn: "Inloggning med Google",
    harnessPoints: [
      "Inga vidaresålda nycklar. Inga kvottak.",
      "Byt modell mitt i en tråd.",
      "Nya agenter tillkommer varje vecka.",
    ],
    gitVisualLabel:
      "Illustration av Git-flödet i Sparky: granska en diff, committa och pusha ändringar och öppna en pull request.",
    prReady: "Klar",
    prCommits: "3 commits",
    viewDiff: "Visa diff",
    openPullRequest: "Öppna pull request",
    commitPush: "Commit & push",
    gitTitle: "En knapp för commit, push och PR.",
    gitBody:
      "Varje agenttråd skriver till en egen gren. När allt ser bra ut öppnar en knapp PR:en på GitHub med genererad titel, beskrivning och ändringslogg. Inget krångel i terminalen.",
    gitPoints: [
      "Automatiskt genererade PR-titlar och -beskrivningar",
      "Granska diffen direkt innan du pushar",
      "Skapa utkast, stapla och ändra PR:er",
      "Fungerar med din befintliga GitHub-inloggning",
    ],
    openTitle: "Gillar du inte något? Forka det.",
    openPoints: [
      { lead: "Ändra gränssnittet.", rest: "Ge varje yta den stil du vill ha." },
      { lead: "Lägg till en agent.", rest: "Koppla in egna verktyg, modeller och flöden." },
      {
        lead: "Släpp ditt eget bygge.",
        rest: "Hosta det själv eller distribuera det som ditt eget.",
      },
    ],
    stars: "{stars} stjärnor",
    forkOnGithub: "Forka på GitHub",
    browseSource: "Visa källkoden",
    ctaTitle: "Dina agenter förtjänar bättre än en terminal.",
    ctaSub:
      "Sparky är gratis, har öppen källkod och är snabbt. Installera det, anslut det abonnemang du redan betalar för och låt dina agenter sätta igång.",
    otherPlatforms: "Andra plattformar",
  },
  download: {
    title: "Ladda ned Sparky för macOS, Windows och Linux | Sparky",
    description:
      "Ladda ned den officiella skrivbordsappen Sparky för macOS, Windows eller Linux. sparky.invalid är den enda officiella webbplatsen för nedladdning.",
    breadcrumb: "Ladda ned",
    heading: "Ladda ned Sparky",
    channelLabel: "Releasekanal",
    stable: "Stable",
    nightly: "Nightly",
    intelNote: "Har du en Mac med Intel? {link}.",
    intelLink: "Ladda ned x64-bygget",
    linuxNote:
      "Installera .deb-paketet eller kör AppImage-filen direkt för att få uppdateringar i appen. Uppackade kopior kan inte uppdatera sig själva.",
    terminal: "Terminal",
    tryOnce: "Eller testa en gång utan att installera:",
    allBuilds: "Alla byggen finns på {link}",
    releasesPage: "releasesidan på GitHub",
    builtAgo: "Byggd {age}",
    releasesFallback: "Releaser",
  },
};
