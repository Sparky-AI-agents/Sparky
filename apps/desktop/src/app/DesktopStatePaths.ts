import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(sparkyHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(sparkyHome)) {
    return Option.none();
  }
  const trimmed = sparkyHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly sparkyHome: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.sparkyHome), () =>
    input.joinPath(input.homeDirectory, ".sparky"),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly sparkyHome: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.sparkyHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
