# Run the workflow headless

Use Node 24.12 or later in the 24.x series. The CLI executes one phase at a time through the [supervised host](supervised-host.md). A scheduler can submit the next draft when the project has approved it. The CLI runs without a chat session, browser window or terminal prompt.

## Try one phase

```sh
npm run --silent headless:demo
```

This offline example uses the DRAFT-17 story, a disposable signer and a deterministic worker. The approval broker, signature verification, scoped story read and SQLite receipt are real. The demo opens three separate CLI processes. Look for `result.next` equal to `intake`, `status.state` equal to `finished` and the `read-story` effect marked `applied`. The demo removes its temporary directory on exit. For an actual Chromium and Allure run, use the [browser pilot](qa-pilot.md).

## Connect a project

Install the reviewed runner and deployment module under operator control. Set `QA_HEADLESS_HOST` in the protected runner environment to the absolute path of an ES module exporting `openHeadlessHost()`. The factory returns a [HeadlessDeployment](../src/headless-cli.ts) with the project's existing `SupervisedHostOptions` and a `close()` hook. An async factory is supported. The [example module](../examples/headless/host.ts) shows the contract for a single synthetic phase.

Provide the project's protected draft resolver, worker transport, durable broker and evidence journal, signing identities and target lock as described in [host setup](supervised-host.md). Every invocation for the same deployment must open the same persistent state. The job running this CLI has operator privileges. Load its executable, module path and module dependencies from a trusted deployment outside candidate jobs. Use the optional `reportError(operation, error)` hook for private diagnostics. Reserve stdout for the response.

For example, set the module path in PowerShell or a POSIX shell.

```powershell
$env:QA_HEADLESS_HOST = 'C:\qa-host\deployment.mjs'
```

```sh
export QA_HEADLESS_HOST=/srv/qa-host/deployment.mjs
```

| Operation | Command | Result |
| --- | --- | --- |
| Prepare | `npm run --silent headless -- prepare DRAFT-17` | A private review packet with the envelope, action manifest, expected receipt and approval bytes. |
| Apply a solo decision | `npm run --silent headless -- apply DRAFT-17 --signature-file owner.sig` | Executes the exact approved phase and returns its receipt, outcome and next phase. |
| Apply a team decision | `npm run --silent headless -- apply DRAFT-17` | Resolves active votes from the protected approval service and enforces the project's quorum. |
| Look up a receipt | `npm run --silent headless -- status <receipt>` | Reads the broker's recorded state, outcome, revocation flag and effect states. |

Use an opaque draft ID from the project's protected resolver. For solo approval, show the reviewer the exact packet, decode `approval.signingBytes` from Base64 and have the owner's signer sign those bytes with Ed25519. Supply the resulting 64 raw bytes in the signature file. For teams, display the packet's approval requirements and submit votes to the protected service for `approval.payloadDigest`. The broker checks the current draft and approval when applying. Keep review packets and signatures in private storage.

## Drive CI and recover interrupted work

Each command emits one versioned JSON object on stdout. Run `node src/headless-cli.ts` directly or use npm's `--silent` flag to suppress its banner.

| Exit code | Meaning |
| --- | --- |
| `0` | The command succeeded. For apply, inspect `next` for the next approval or closure. For status, inspect the returned state and outcome. |
| `1` | Input, deployment, lookup, approval or execution failed. The `error` field identifies the operation. Consult the protected host diagnostics. |
| `2` | The phase completed with an adverse outcome or a blocked route. Read `outcome` and `next` to route diagnosis, rework or clarification. |

Save the expected `receipt` from prepare before dispatching apply. If the process loses its response, query that receipt. A prepared-only or unauthorized request can have no registered receipt. A finished receipt retains its outcome across restarts. For active, pending or reconciliation states, use the broker's [recovery procedure](approval-broker.md) before retrying any provider work. Each subsequent phase requires its own reviewed draft. The repository's existing QA core workflow runs the headless contract tests and produces its usual per-run [Markdown report](ci-reports.md).
