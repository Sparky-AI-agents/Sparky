import { providerSkillSearchText } from "@sparky/client-runtime/providerSkills";

interface BundledSkill {
  readonly name: string;
  readonly description: string;
  /** Sent in place of `/name` so every provider gets the same instructions. */
  readonly instructions: string;
}

// One folder with a SKILL.md per bundled skill, inlined at build time so every client ships it.
const skillFiles = import.meta.glob<string>("./bundled-skills/*/SKILL.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

function parseBundledSkill(source: string): BundledSkill {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
  const fields = new Map(
    (match?.[1] ?? "").split(/\r?\n/).map((line) => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()] as const;
    }),
  );
  return {
    name: fields.get("name") ?? "",
    description: fields.get("description") ?? "",
    instructions: (match?.[2] ?? source).trim(),
  };
}

const BUNDLED_SKILLS: ReadonlyArray<BundledSkill> = Object.values(skillFiles)
  .map(parseBundledSkill)
  .filter((skill) => skill.name !== "");

/** Bundled skills that no skill or command of the provider already uses that name. */
export function unshadowedBundledSkills(
  providerNames: ReadonlyArray<string>,
): ReadonlyArray<BundledSkill> {
  const taken = new Set(providerNames.map((name) => providerSkillSearchText(name.trim())));
  return BUNDLED_SKILLS.filter((skill) => !taken.has(providerSkillSearchText(skill.name)));
}

/**
 * `/name [text]` at the start of a message becomes the skill's instructions, then the text.
 * Returns null when the message is not a bundled skill, or a provider command shadows it.
 */
export function expandBundledSkillCommand(
  text: string,
  providerNames: ReadonlyArray<string>,
): string | null {
  const match = /^\/([\w-]+)(?=\s|$)([\s\S]*)$/.exec(text.trim());
  if (!match) return null;
  const invoked = providerSkillSearchText(match[1] ?? "");
  const skill = unshadowedBundledSkills(providerNames).find(
    (candidate) => providerSkillSearchText(candidate.name) === invoked,
  );
  if (!skill) return null;
  const rest = (match[2] ?? "").trim();
  return rest ? `${skill.instructions}\n\n${rest}` : skill.instructions;
}

/** The `/name [text]` a sent message came from, so the chat shows that and not the instructions. */
export function collapseBundledSkillMessage(text: string): string {
  const skill = BUNDLED_SKILLS.find((candidate) => text.startsWith(candidate.instructions));
  return skill ? `/${skill.name} ${text.slice(skill.instructions.length).trim()}`.trim() : text;
}
