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

Share only sanitized inputs approved for the host. Keep credentials, private recordings, signing keys and raw evidence outside chat. This plugin has no hooks, MCP servers or provider grants. The skills prepare drafts. They cannot establish an independent review, authenticate a comment, issue a receipt, run CI or change a deployment. The [supervised host](supervised-host.md) and [human approval protocol](gates.md) govern those actions. The separate headless service remains optional.

For maintainers, edit the [shared skills](../plugins/qa-sdlc/skills) once. The installed directory must be self-contained. Run `npm run plugin:sync` after changing the source scoring, plan validation, health comparison, example story or license. Review the generated differences. Update both manifest versions together and keep the archive allowlist in [the packager](../scripts/package-plugins.py) current. Run the checks below before distributing a new build.

```sh
node --test checks/plugins.test.ts
npm run plugin:pack
claude plugin validate --strict .
claude plugin validate --strict --profile directory ./plugins/qa-sdlc
```

Reinstall a changed local package and open a fresh session. To roll back, remove the plugin in the host and reinstall a previously reviewed revision. In the CLIs use `claude plugin uninstall qa-sdlc@qa-workflows` or `codex plugin remove qa-sdlc@qa-workflows`. For a managed web upload, use your workspace's update controls.
