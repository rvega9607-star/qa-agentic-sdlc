# Use QA Agentic SDLC in Claude, ChatGPT and Codex

The plugin turns a supplied story, diff or run summary into a draft your QA team can review. Start with a synthetic example. You can use all five skills without a tracker account, server or model API key. The two optional local checks use Node.js 24.12+ in the 24.x series.

## Choose an installation

### Claude Code or Codex CLI

From a checkout of the revision you want to evaluate, run the commands for **one** client at the repository root. The commands below use a POSIX shell. In PowerShell pass `(Get-Location).Path` as the Claude marketplace path.

**Claude Code**

```sh
claude plugin marketplace add "$PWD"
claude plugin install qa-sdlc@qa-workflows
claude plugin details qa-sdlc
```

**Codex CLI**

```sh
codex plugin marketplace add .
codex plugin add qa-sdlc@qa-workflows
codex plugin list --marketplace qa-workflows
```

Start a new session. In Claude Code, type `/qa-sdlc:plan` followed by the story. In Codex, select the installed plugin and ask for a test plan. For a temporary Claude Code trial, run `claude --plugin-dir ./plugins/qa-sdlc` without adding a marketplace.

Once the plugin is on the default branch, replace the local path in the first command with `rvega9607-star/qa-agentic-sdlc` to use GitHub. For reproducible evaluation, check out a reviewed commit and use the local instructions above. Do not add both sources under the same marketplace name.

### Claude and ChatGPT on the web

Use one native ZIP. If you downloaded the **qa-sdlc-plugins** artifact from the matching **QA core verification** run, unpack the outer artifact once. Leave the two inner archives intact. To build them locally, run `npm run plugin:pack` with Node and Python 3 on your PATH. On Windows without a python3 alias, run `node scripts/plugin-assets.mjs` and then `py -3 scripts/package-plugins.py`.

| Client | Archive inside dist | Where to install |
| --- | --- | --- |
| Claude | `qa-sdlc-claude.zip` | Open [Claude plugins](https://claude.ai/plugins), choose **Add** and **Upload plugin**. |
| ChatGPT | `qa-sdlc-openai.zip` | With upload access, open **Plugins** in the [workspace admin console](https://admin.openai.com/), choose **Add** and **Upload plugin**. Enable it for the intended users. |

If ChatGPT upload is unavailable, a local repo marketplace is another option in a supported ChatGPT desktop environment. Open the checkout in Work or Codex, find **QA Workflows** in the Plugins directory and install **QA Agentic SDLC**. Check client and workspace permissions if it is missing. A CLI install alone does not install a cloud plugin.

See the official guides to [Claude plugins](https://claude.com/docs/plugins/build), [ChatGPT plugin permissions](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) and [Codex marketplaces](https://developers.openai.com/plugins/build/plugins).

## Connect the shared QA server

Version 0.2.0 supports a separately installed Model Context Protocol (MCP) server. The standard ZIPs and marketplace install leave the server address unset. You can keep using the five skills offline.

### Local analysis in a coding client

From a reviewed checkout containing the [MCP server](https://github.com/rvega9607-star/qa-agentic-sdlc/blob/3dde7a6a76f89bf498bb78a625560f34b67a35dc/mcp/README.md), run the following with Node.js 24.12+ in the 24.x series. Register only the client you use. Keep this checkout at the same path so the client can start the server.

```sh
npm ci --prefix mcp --ignore-scripts
# Claude Code
claude mcp add --scope user qa-sdlc -- node "$PWD/mcp/server.mjs"
# Codex CLI
codex mcp add qa-sdlc -- node "$PWD/mcp/server.mjs"
```

Open a fresh session and ask “Use qa_next to show the next phase after an accepted merge.” Expect `final-local`. This is a routing example. Registering the default local server does not give a client access to team workflows.

### Hosted connection

Ask your operator for the approved HTTPS resource and confirm the hostname before signing in. The team deploys the server and configures OAuth, authorized workflows and external approvals separately. Use a single connection per client.

- **ChatGPT** — In [Plugins](https://chatgpt.com/plugins), select **+** → **Add custom MCP server**. Supply the server URL, configure OAuth and install the resulting plugin. Use it alongside the QA skills. See [OpenAI's connection guide](https://developers.openai.com/api/docs/guides/custom-mcp-server).
- **Claude** — In **Customize** → **Connectors**, select **Add custom connector**, supply the server URL and follow the OAuth flow. In a managed workspace the administrator may need to add it first. See [Claude's connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

For clients that import an MCP configuration from a ZIP, a maintainer can build a separate pair with the team's address. Replace the example hostname with a trusted, lowercase DNS name. Use HTTPS on the default port, the exact path `/mcp` and no credentials or URL parameters.

```sh
npm run plugin:pack -- --mcp-url https://qa.example.org/mcp
```

Use `dist/qa-sdlc-claude-mcp.zip` or `dist/qa-sdlc-openai-mcp.zip` only within that team. The ZIP includes the server URL in `.mcp.json`. An upload cannot deploy a server or complete user authentication. If the client skips MCP settings, register the connector directly. The default offline ZIPs remain separate.

### Verify access before dispatch

Start with “List my QA workflows and show the current gate for the selected story. Do not advance it.” The client should call `qa_workflows` and `qa_gate_status`. A missing tool or denied workflow means no verified live result.

| Requested task | Tool | Boundary |
| --- | --- | --- |
| Normalize a story or validate a plan | `qa_intake`, `qa_plan` | Use sanitized inputs approved for the server. |
| Compare normalized test attempts or model a transition | `qa_reconcile`, `qa_next` | The result provides analysis only. |
| Apply one supervised gate | `qa_apply_gate` | Use the exact preview digest and external approval. Query `qa_receipt_status` after an interrupted call. |
| Process one headless issue | `qa_sync_issue` | A sync can post updates and execute a previously approved gate. Recheck `qa_gate_status` after interruption. |

Request a write only for an explicitly selected operation with execution access. If the preview changes, stop for a new review. Keep signatures and voting outside chat. Never retry an uncertain write until the operator reconciles the outcome.

## Verify the first conversation

Paste the following in a new chat with the plugin selected.

> Use QA Agentic SDLC to triage run 54, attempt 1. We expected A, B and C on Chromium. Playwright and Allure both show A passed once and B failed then passed. C has no row. Write a short Markdown report and suggest the next decision.

Expect **1/3 first-pass (33.3%)**, one recovered failure and missing C. The response should preserve B's first failure, ask for the missing evidence and keep promotion blocked. A chat-only calculation should be labeled as such.

| Skill | Input to supply | What to review |
| --- | --- | --- |
| `workflow` | Reported phase, revision, target and outcome | Earliest gap, next phase, owner decision or headless correction draft |
| `plan` | Story or spec, source revision, intended user outcome | Criterion trace, 1–6 focused cases plus one E2E, automation scores and estimates |
| `automate` | Eligible designs, verified manual observations and local conventions | Proposed Playwright diff or an exploration plan when evidence is missing |
| `review` | Story, case plan, exact candidate diff and test evidence | Blocking findings, missing assertions and optional PR text |
| `triage` | Expected selection, both reporters and cleanup status | First failures, recoveries, missing cases, diagnosis and optional private bug draft |

## Check a plan or report offline

From the repository root, run these separately. The second command intentionally exits with 1.

```sh
node plugins/qa-sdlc/skills/plan/scripts/check.mjs < examples/story.json
node plugins/qa-sdlc/skills/triage/scripts/check.mjs < plugins/qa-sdlc/skills/triage/retry.json
```

The [plan example](../examples/story.json) should score 90, 90 and 100. The helper accepts criterion IDs or objects with an id, computes omitted scores and rejects incorrect supplied scores. Give it the full source criterion list. A draft cannot discover a requirement omitted from its input.

The [normalized retry example](../plugins/qa-sdlc/skills/triage/retry.json) represents one run, lane and provider attempt. Map each case and browser to one stable ID. Keep the zero-based test attempts separate. Supply both reporter arrays independently. Raw Playwright JSON and Allure directories require normalization first. Exit 0 means a valid plan draft or consistent first passes, 1 means investigate and 2 means invalid input. A successful comparison says nothing about provenance or release authorization.

## Permissions and updates

Share only sanitized inputs approved for the host. Keep credentials, private recordings, signing keys and raw evidence outside chat. The plugin bundles no hooks, credentials or server executable. Only a separately authorized host can execute protected work. A model cannot grant itself an independent review, a vote or a valid receipt. The [supervised host](supervised-host.md) and [human approval protocol](gates.md) govern those actions. The separate headless service remains optional.

For maintainers, edit the [shared skills](../plugins/qa-sdlc/skills) once. The installed directory must be self-contained. Run `npm run plugin:sync` after changing the source scoring, plan validation, health comparison, example story or license. Review the generated differences. Update both manifest versions together and keep the archive allowlist in [the packager](../scripts/package-plugins.py) current. Run the checks below before distributing a new build.

```sh
node --test checks/plugins.test.ts
npm run plugin:pack
claude plugin validate --strict .
claude plugin validate --strict --profile directory ./plugins/qa-sdlc
```

Reinstall a changed local package and open a fresh session. To roll back, remove the plugin in the host and reinstall a previously reviewed revision. In the CLIs use `claude plugin uninstall qa-sdlc@qa-workflows` or `codex plugin remove qa-sdlc@qa-workflows`. For a managed web upload, use your workspace's update controls.
