import {
  COMMANDER_PICTURES,
  type Commander,
  Commander as CommanderSchema,
  COMMANDER_NOTES_CONTEXT_MAX_LENGTH,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ThreadId,
} from "@sparky/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  BUILTIN_COMMANDERS,
  commanderNotesContext,
  findCommander,
  isCommanderPeerSend,
  LEAD_COMMANDER_ID,
  resolveCommanders,
} from "./commanders.ts";
import { resolveProjectSettings } from "./projectSettings.ts";
import { applyServerSettingsPatch } from "./serverSettings.ts";

const decodeCommanders = Schema.decodeSync(Schema.Array(CommanderSchema));

const custom = (id: string, instructions: string): Commander => ({
  id,
  name: id,
  role: "Custom",
  picture: "programmer",
  instructions,
  readOnly: false,
});

describe("resolveCommanders", () => {
  it("ships one valid built-in per picture", () => {
    expect(() => decodeCommanders(BUILTIN_COMMANDERS)).not.toThrow();
    expect(BUILTIN_COMMANDERS.map((commander) => commander.picture)).toEqual([
      ...COMMANDER_PICTURES,
    ]);
  });

  it("lets the project beat the environment, and the environment beat the built-ins, by id", () => {
    const resolved = resolveCommanders({
      global: [custom("programmer", "global"), custom("docs", "global docs")],
      project: [custom("programmer", "project"), custom("docs", "project docs")],
    });

    expect(findCommander(resolved, "programmer")?.instructions).toBe("project");
    expect(findCommander(resolved, "docs")?.instructions).toBe("project docs");
    expect(findCommander(resolved, "planner")).toEqual(
      BUILTIN_COMMANDERS.find((commander) => commander.id === "planner"),
    );
    expect(resolved).toHaveLength(BUILTIN_COMMANDERS.length + 1);
  });

  it("keeps the lead read-only even when a list overrides it", () => {
    const resolved = resolveCommanders({ global: [custom(LEAD_COMMANDER_ID, "mine")] });

    expect(findCommander(resolved, LEAD_COMMANDER_ID)).toMatchObject({
      instructions: "mine",
      readOnly: true,
    });
  });

  it("gives a project the environment's list with its own entries on top", () => {
    const projectId = ProjectId.make("project-a");
    const { settings } = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        commanders: [custom("programmer", "global"), custom("docs", "global docs")],
        projectSettingsOverrides: { [projectId]: { commanders: [custom("docs", "project docs")] } },
      },
      projectId,
    );

    expect(settings.commanders.map((commander) => commander.instructions)).toEqual([
      "global",
      "project docs",
    ]);
  });

  it("replaces the whole list when settings are patched", () => {
    const first = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      commanders: [custom("docs", "one"), custom("ops", "two")],
    });
    const second = applyServerSettingsPatch(first, { commanders: [custom("docs", "three")] });

    expect(DEFAULT_SERVER_SETTINGS.commanders).toEqual([]);
    expect(second.commanders.map((commander) => commander.instructions)).toEqual(["three"]);
  });
});

describe("isCommanderPeerSend", () => {
  const planner = BUILTIN_COMMANDERS.find((commander) => commander.id === "planner")!;
  const thread = (id: string, parentThreadId: string | null, commander?: typeof planner) => ({
    id: ThreadId.make(id),
    ...(commander === undefined ? {} : { commander }),
    lineage: { parentThreadId: parentThreadId === null ? null : ThreadId.make(parentThreadId) },
  });

  it("treats two unrelated Commander threads as peers, but not a parent and its delegate or a plain thread", () => {
    const lead = thread("thread:lead", null, planner);
    const helper = thread("thread:helper", null, planner);
    const delegate = thread("thread:delegate", "thread:lead", planner);
    const plain = thread("thread:plain", null);

    expect(isCommanderPeerSend(lead, helper)).toBe(true);
    expect(isCommanderPeerSend(lead, delegate)).toBe(false);
    expect(isCommanderPeerSend(delegate, lead)).toBe(false);
    expect(isCommanderPeerSend(lead, plain)).toBe(false);
    expect(isCommanderPeerSend(plain, lead)).toBe(false);
  });
});

describe("commanderNotesContext", () => {
  it("is absent without notes and keeps the newest notes that fit the budget, in order", () => {
    expect(commanderNotesContext([])).toBeUndefined();

    const long = "x".repeat(180);
    const notes = Array.from({ length: 8 }, (_, index) => ({
      id: `n${index}`,
      text: `${index} ${long}`,
    }));
    const context = commanderNotesContext(notes);
    expect(context).toBeDefined();
    expect(context!.length).toBeLessThanOrEqual(COMMANDER_NOTES_CONTEXT_MAX_LENGTH);
    expect(context).not.toContain("[n0]");
    expect(context).toContain("[n7]");
    expect(context!.indexOf("[n5]")).toBeLessThan(context!.indexOf("[n7]"));
  });
});
