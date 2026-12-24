import {
  SPARKY_PROJECT_FILE_NAME,
  type EnvironmentId,
  type SparkyProjectFile,
  type SparkyProjectFileScript,
} from "@sparky/contracts";
import { parseSparkyProjectFile } from "@sparky/shared/sparkyProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<SparkyProjectFileScript> = [];

export interface SparkyProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: SparkyProjectFile | null;
  scripts: ReadonlyArray<SparkyProjectFileScript>;
  refresh: () => void;
}

export function useSparkyProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): SparkyProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    SPARKY_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseSparkyProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
