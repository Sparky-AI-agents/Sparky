import * as AWS from "@alchemy.run/aws";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";

/** The KMS alias the task-cache stack passes to `AWS.stateEncryption`. */
export const STATE_KEY_ALIAS = "alias/sparky-alchemy-state";

export default Alchemy.Stack(
  "SparkyStateKey",
  {
    providers: AWS.providers(),
    // Holds only ARNs, so it needs no encryption of its own.
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    // Losing the key loses every sealed secret, so it can never be planned away.
    const key = yield* AWS.KMS.Key("StateKey", {
      description: "Encrypts secrets in Sparky's Alchemy state (client-side, per-stage data keys)",
      enableKeyRotation: true,
      deletionWindow: "30 days",
    }).pipe(RemovalPolicy.protect());
    const alias = yield* AWS.KMS.Alias("StateKeyAlias", {
      aliasName: STATE_KEY_ALIAS,
      targetKeyId: key.keyId,
    });

    return { keyArn: key.keyArn, alias: alias.aliasName };
  }),
);
