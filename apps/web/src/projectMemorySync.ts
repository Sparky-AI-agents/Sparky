import { threadKey } from "@sparky/client-runtime/state/entities";
import { remoteWorkerRefs } from "@sparky/client-runtime/state/project-workers";
import { runAtomCommand } from "@sparky/client-runtime/state/runtime";
import {
  type EnvironmentId,
  PROJECT_INSTRUCTIONS_FILE,
  PROJECT_MEMORY_FILE,
  type ProjectId,
  type ThreadId,
} from "@sparky/contracts";
import * as Equal from "effect/Equal";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { environmentProjects, projectEnvironment } from "./state/projects";
import { environmentQueryDataAtom } from "./state/query";
import { environmentThreadShells } from "./state/threads";

const memoryAtom = Atom.family((key: string) => {
  const [environmentId, projectId, file] = JSON.parse(key) as [EnvironmentId, ProjectId, string];
  return projectEnvironment.readMemory({ environmentId, input: { owner: { projectId }, file } });
});

const files = [PROJECT_INSTRUCTIONS_FILE, PROJECT_MEMORY_FILE];

/** What each remote worker's environment should hold. A thread that left gets empty files. */
const copiesAtom = Atom.make((get) =>
  get(environmentProjects.projectsAtom).flatMap((project) => {
    const { environmentId, id: projectId, coordinator, workers = [] } = project;
    if (coordinator == null && workers.length === 0) return [];
    const targets =
      coordinator == null
        ? []
        : remoteWorkerRefs({
            coordinator: { environmentId, threadId: coordinator.threadId },
            workers,
            threads: get(environmentThreadShells.quietThreadShellsAtom),
          });
    const departed = workers.flatMap((worker) =>
      worker.environmentId !== undefined && (coordinator == null || !worker.linked)
        ? [{ environmentId: worker.environmentId, threadId: worker.threadId }]
        : [],
    );
    return files.flatMap((file) => {
      const memory =
        targets.length === 0
          ? null
          : get(
              environmentQueryDataAtom(
                memoryAtom(JSON.stringify([environmentId, projectId, file])),
              ),
            );
      return [
        ...(memory === null
          ? []
          : targets.map((target) => ({ target, file, contents: memory.contents }))),
        ...departed.map((target) => ({ target, file, contents: "" })),
      ];
    });
  }),
).pipe(Atom.withEquality(Equal.equals));

/** Each coordinator's last finished run: its agents may have edited the files. */
const finishedRunsAtom = Atom.make((get) =>
  get(environmentProjects.projectsAtom).flatMap(({ environmentId, id, coordinator }) => {
    if (coordinator == null) return [];
    const ref = { environmentId, threadId: coordinator.threadId };
    const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
    return files.map((file) => ({
      key: JSON.stringify([environmentId, id, file]),
      completedAt: shell?.latestRun?.completedAt ?? null,
    }));
  }),
).pipe(Atom.withEquality(Equal.equals));

/**
 * Servers cannot read each other's files, so a client connected to both copies a coordinator's
 * instructions and memory index to the environments its remote workers run in.
 */
export function startProjectMemorySync(registry: AtomRegistry.AtomRegistry) {
  const write = (
    target: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
    file: string,
    contents: string,
  ) =>
    runAtomCommand(
      registry,
      projectEnvironment.writeMemory,
      {
        environmentId: target.environmentId,
        input: { owner: { threadId: target.threadId }, file, contents },
      },
      { reportFailure: false },
    );
  const sent = new Map<string, string>();
  registry.subscribe(
    copiesAtom,
    (copies) => {
      for (const { target, file, contents } of copies) {
        const key = `${threadKey(target)}:${file}`;
        if (sent.get(key) === contents) continue;
        sent.set(key, contents);
        void write(target, file, contents).then((result) => {
          if (result._tag === "Failure" && sent.get(key) === contents) sent.delete(key);
        });
      }
    },
    { immediate: true },
  );
  registry.subscribe(finishedRunsAtom, (runs) => {
    for (const { key } of runs) {
      const atom = memoryAtom(key);
      if (registry.getNodes().has(atom)) registry.refresh(atom);
    }
  });
}
