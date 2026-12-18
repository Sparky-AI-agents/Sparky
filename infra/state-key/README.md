# Alchemy state key

The task-cache stack keeps its Alchemy state in Cloudflare. Its secrets are sealed client-side before
they reach the store: each stage gets data keys from the AWS KMS key this stack owns, bound to its
stack and stage through the KMS encryption context. Reading a secret from state then takes
`kms:Decrypt` on this key, and every decrypt is logged in CloudTrail. Values that aren't secrets stay
readable, so plans and `alchemy state` keep working.

`SparkyStateKey` provisions the KMS key (`alias/sparky-alchemy-state`, yearly rotation,
`RemovalPolicy.protect()`).

It lives apart from the stacks it protects because their state can't load until the key exists.

## Deploy

This stack is deployed by an account administrator, never from CI:

```sh
aws sso login
cd infra/state-key
vp exec alchemy deploy --stage prod
```

Never delete the key: every sealed secret becomes unreadable. To stop encrypting, deploy each stage
with `AWS.stateEncryption({ disable: true })` first, then remove the layer.
