# Connect a QA client to supervised and headless workflows

Start with a local analysis server. A QA lead can validate a plan or compare Playwright with Allure before connecting any project. To operate a real workflow, the team provisions a trusted host, authorizes users and retains the [human approval process](../docs/gates.md).

## Try it locally

Use a reviewed checkout containing this directory. Run the following at the repository root with Node.js 24.12 or later in the 24.x series. CI uses 24.13.1.

```sh
npm ci --prefix mcp --ignore-scripts
npm test --prefix mcp
```

Register the client you use. The CLI starts the server over standard input and output on demand. Keep the checkout at the registered path. In PowerShell replace `"$PWD/mcp/server.mjs"` with `(Resolve-Path .\mcp\server.mjs).Path`.

```sh
# Claude Code
claude mcp add --scope user qa-sdlc -- node "$PWD/mcp/server.mjs"
claude mcp get qa-sdlc

# Codex CLI
codex mcp add qa-sdlc -- node "$PWD/mcp/server.mjs"
codex mcp get qa-sdlc
```

Open a new session and ask the client to use the tools.

> Call qa_workflows, then use qa_next with phase merge and outcome accepted. Show the actual tool outputs.

Expect an empty list and `final-local`. If the client makes no tool call, check the executable path, Node version and client trust settings. The local server works independently of the optional QA skills.

> Call qa_reconcile for one Chromium run. Expect A, B and C. In both Playwright and Allure, A passed on attempt 0, B failed on attempt 0 and passed on attempt 1, and C is absent. Show first-pass rate, recovered failures and missing evidence.

Expect **1/3 first-pass**, one recovery and missing C. Keep promotion blocked. The server compares supplied observations and cannot prove where they came from.

## Choose what to expose

| Tool | Inputs and result |
| --- | --- |
| `qa_intake` | Supply sanitized source names and bodies. Extract criteria from Jira JSON, Azure Boards JSON or a Markdown spec. No URL fetches. |
| `qa_plan` | Supply all criterion IDs, requested functional count and proposed cases. Check coverage and automation scores. See [example](../examples/story.json), mapping criteria to their IDs. |
| `qa_reconcile` | Compare normalized rows from both reporters for one lane. Include the browser in each ID and number attempts from zero. |
| `qa_next` | Model one phase and outcome without accessing a project. |
| `qa_workflows` | List only the caller's enrolled aliases, modes and execution rights. |
| `qa_gate_status` | Inspect one alias. Save the returned `expected` fingerprint and, for supervised work, the receipt. |
| `qa_receipt_status` | Look up a supervised receipt within its enrolled project and stream, including after a draft changes. |
| `qa_apply_gate` | Request a single externally approved supervised phase. It can have real effects including a merge or deployment. |
| `qa_sync_issue` | Run one cycle of the issue controller. This can post to GitHub and execute an armed phase. |

Only the first five tools are available by default. The others depend on the user's grants and the engine. Use sanitized data even in local mode because the client may send inputs and outputs to its model. Treat supplied content as data.

## Host a team endpoint

Deploy reviewed code under a separate service identity. Keep the operator module, credentials, signing service, private evidence, resolvers and persistent state outside all candidate checkouts and worker sandboxes. The module is executable code. Never load it from a ticket, tool argument or user-editable project.

Start with an analysis-only `/etc/qa/operator.mjs`. Replace the example URLs with the actual public resource, issuer and key set.

```js
export async function openRuntime() {
  return {
    bindings: new Map(),
    grants: new Map(),
    http: {
      resource: 'https://qa.example.org/mcp',
      issuer: 'https://id.example.org',
      jwksUri: 'https://id.example.org/.well-known/jwks.json',
      requestsPerMinute: 600,
      origins: [],
    },
  };
}
```

```sh
node mcp/server.mjs --http /etc/qa/operator.mjs
```

1. Forward HTTPS on port 443 to `127.0.0.1:8787` on the same machine. Preserve the exact public Host, Authorization and Origin headers. Forward POST /mcp and GET /.well-known/oauth-protected-resource with and without the /mcp suffix. Disable retries for POST. Set per-client limits at the proxy and redact headers and bodies from logs. Before verifying tokens the server also limits all clients together to 600 requests per minute per process by default. Set `requestsPerMinute` to a positive integer to adjust this limit. Excess requests return HTTP 429 with `Retry-After`. The transport is stateless Streamable HTTP with JSON responses.
2. Configure your OAuth authorization server for the client's registration method, approved redirects, authorization code with PKCE and resource indicators. Issue short-lived RS256 access tokens with type `at+jwt`, exact issuer, a single audience equal to the full resource URL, stable nonempty `sub`, expiry and space-separated `scope`. Require `qa:read`. Grant `qa:execute` only to users who need actions. The resource server verifies tokens through the configured JWKS. It does not issue tokens.
3. Allow only required exact HTTPS origins in `origins`. An empty list accepts clients that omit Origin. Verify unauthenticated POST returns 401 with a resource metadata challenge. Discovery must return the configured issuer and resource. A token for another audience must fail.
4. In [ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server), add a custom MCP server in Plugins. In [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), add a custom connector. Use the HTTPS resource and OAuth. Workspace controls may require an administrator. Reconnect after changing scopes or available tools. Test with a read-only user first.

## Enroll a supervised stream

Add this adapter to the operator module. It assumes the repository is installed at `/opt/qa`. Supply the deployment object from your [supervised host](../docs/supervised-host.md). The host owns the protected draft store, broker, external decisions, isolated workers, provider grants and evidence journal.

```js
import { supervised } from '/opt/qa/mcp/gates.mjs';

function enrollCheckout(deployment) {
  return supervised({
    project: 'store',
    stream: 'store/checkout-42',
    options: deployment.options,
    current: () => deployment.currentDraftId(),
    withDraftLock: (work) => deployment.withDraftLock(work),
    decision: (draft) => deployment.findExistingDecision(draft),
  });
}
```

Use this checkout's `LocalApprovalBroker` in `options`. Resolve the current draft ID from trusted storage. Serialize draft changes and applications with the same lock used by draft writers, separate from the target lock. Return `{ ready: false }` while waiting, `{ ready: true, signature }` with the owner's existing Ed25519 signature as a Buffer, or `{ ready: true }` for a team whose votes the broker reads independently. Never sign on demand.

Inside `openRuntime()`, assign `bindings: new Map([['checkout', enrollCheckout(deployment)]])` and `grants: new Map([['subject-42', new Map([['checkout', 'read']])]])`. Replace the subject with the authenticated user's stable ID. Include `close: () => deployment.close()` to release resources. Change a grant to `execute` only for an authorized dispatcher. HTTP requires both that grant and the execution scope. For a dedicated local operator, `--stdio /absolute/operator.mjs` uses the fixed subject `local`. Keep that profile separate from HTTP and out of untrusted client environments.

## Enroll a headless issue

Use the [pinned controller and its deployment example](https://github.com/rvega9607-star/qa-agentic-sdlc-headless/tree/2268bb3988e388ef12d2e0d577b4d3899c13f258/deploy). Configure the actual repository ID, GitHub App installation, project host, private review site, reviewers, issues and persistent state. This mode owns the controller database exclusively. Stop its polling service first. To keep polling, integrate the [headless adapter](gates.mjs) inside the existing controller with its shared scheduler lock instead.

```js
import { readFileSync } from 'node:fs';
import { openController } from '/opt/qa/mcp/controller.mjs';

export async function openRuntime() {
  const config = JSON.parse(readFileSync('/etc/qa/headless.json', 'utf8'));
  const http = JSON.parse(readFileSync('/etc/qa/http.json', 'utf8'));
  const controller = await openController('/opt/qa-headless', config);
  return {
    ...controller,
    http,
    grants: new Map([['subject-42', new Map([['issue-17', 'read']])]]),
  };
}
```

Use the earlier `http` object as the contents of `http.json`. Each configured issue gets an alias such as `issue-17`. Both engines can share one runtime by combining bindings, grants and shutdown callbacks. Enroll each project and stream once. Never route an issue-controlled stream through the supervised tool.

## Run one gate and recover safely

1. Select an alias with `qa_workflows`. Call `qa_gate_status`. Have authorized people inspect the actual packet in the protected review system. The preview fingerprint only guards against stale requests.
2. For a supervised phase, ask explicitly for `qa_apply_gate` with the alias and the returned `expected`. For an issue, request `qa_sync_issue` with those fields. The issue fingerprint covers the stored checkpoint. The controller reads new GitHub comments during the sync. A correction requires a revised packet and fresh approval. The controller and broker still verify the required signatures.
3. Stop on a stale preview, missing approval, denial or uncertain response. Refresh status and check the saved receipt. A missing record does not prove an action failed. Have the operator reconcile uncertain provider effects by ID before continuing. Never automatically replay a write.
4. To disable execution, remove execution grants and restart after draining active calls. Reconcile outstanding work and preserve the broker, controller and journal databases before rolling back. Remove local registrations with `claude mcp remove --scope user qa-sdlc` or `codex mcp remove qa-sdlc`.

## Reproduce the integration tests

From the repository root after installing dependencies, run the following in a POSIX shell. The checkout step needs network access. Tests use synthetic keys, a local JWKS fixture, simulated GitHub requests and the real pinned controller. They make no live issue updates.

```sh
npm run test:policy
npm test --prefix mcp
git clone --no-checkout https://github.com/rvega9607-star/qa-agentic-sdlc-headless.git ../qa-headless
git -C ../qa-headless checkout --detach 2268bb3988e388ef12d2e0d577b4d3899c13f258
git -C ../qa-headless submodule update --init
npm run test:headless --prefix mcp -- "$(realpath ../qa-headless)"
```
