import { makeSecretProviderDefinitionRegistry } from "@sparky/secret-provider-core/shared/definition";
import * as OnePassword from "@sparky/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
