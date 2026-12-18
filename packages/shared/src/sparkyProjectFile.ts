import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { SparkyProjectFile, SPARKY_PROJECT_FILE_SCHEMA_URL } from "@sparky/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const SparkyProjectFileFromJson = fromLenientJson(SparkyProjectFile);

const decodeSparkyProjectFile = Schema.decodeExit(SparkyProjectFileFromJson);

export function parseSparkyProjectFile(contents: string): SparkyProjectFile | null {
  const decoded = decodeSparkyProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildSparkyProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(SparkyProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: SPARKY_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
