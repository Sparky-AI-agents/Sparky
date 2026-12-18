import { OtlpHeadersFromString, OtlpProtocol } from "@sparky/shared/observability";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Option from "effect/Option";

const trimNonEmptyOption = (value: string): Option.Option<string> => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
};

export const trimmedString = (name: string) =>
  Config.String(name).pipe(Config.option, Config.map(Option.flatMap(trimNonEmptyOption)));

const optionalBoolean = (name: string) =>
  Config.Boolean(name).pipe(Config.option, Config.map(Option.getOrElse(() => false)));

const compactEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

export const DesktopConfig = Config.all({
  appDataDirectory: trimmedString("APPDATA"),
  xdgConfigHome: trimmedString("XDG_CONFIG_HOME"),
  xdgDataHome: trimmedString("XDG_DATA_HOME"),
  sparkyHome: trimmedString("SPARKY_HOME"),
  devServerUrl: Config.URL("VITE_DEV_SERVER_URL").pipe(Config.option),
  appUserModelIdOverride: trimmedString("SPARKY_DESKTOP_APP_USER_MODEL_ID"),
  configuredBackendPort: Config.Port("SPARKY_PORT").pipe(Config.option),
  commitHashOverride: trimmedString("SPARKY_COMMIT_HASH"),
  otlpTracesUrl: trimmedString("SPARKY_OTLP_TRACES_URL"),
  otlpMetricsUrl: trimmedString("SPARKY_OTLP_METRICS_URL"),
  otlpLogsUrl: trimmedString("SPARKY_OTLP_LOGS_URL"),
  otlpExportIntervalMs: Config.Int("SPARKY_OTLP_EXPORT_INTERVAL_MS").pipe(
    Config.withDefault(10_000),
  ),
  otlpHeaders: Config.schema(OtlpHeadersFromString, "SPARKY_OTLP_HEADERS").pipe(Config.option),
  otlpProtocol: Config.schema(OtlpProtocol, "SPARKY_OTLP_PROTOCOL").pipe(
    Config.withDefault("http/json"),
  ),
  desktopLauncherPath: trimmedString("SPARKY_DESKTOP_LAUNCHER_PATH"),
  appImagePath: trimmedString("APPIMAGE"),
  disableAutoUpdate: optionalBoolean("SPARKY_DISABLE_AUTO_UPDATE"),
  mockUpdates: optionalBoolean("SPARKY_DESKTOP_MOCK_UPDATES"),
  mockUpdateServerPort: Config.Port("SPARKY_DESKTOP_MOCK_UPDATE_SERVER_PORT").pipe(
    Config.withDefault(3000),
  ),
});

export const layerTest = (env: Readonly<Record<string, string | undefined>>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: compactEnv(env) }));
