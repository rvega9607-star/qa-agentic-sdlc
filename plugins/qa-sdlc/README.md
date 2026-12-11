# QA Agentic SDLC

Paste a sanitized story, test diff or run summary into a new chat and ask for one task. The plugin prepares drafts and findings for the team. It has no accounts, background hooks or live actions.

| Skill | Try this |
| --- | --- |
| `workflow` | Our merge produced a different SHA. Which checks must we repeat? |
| `plan` | Reject blank draft titles and preserve the original. Valid edits must persist after reopening. Propose two focused tests and one E2E. |
| `automate` | Turn the supplied verified manual observations into a TypeScript Playwright patch. |
| `review` | Can this test pass when the saved title is lost? Show the smallest correction. |
| `triage` | We expected A, B and C. Both reporters show A passed once, B failed then passed and C is missing. Write the CI report. |

In Claude Code, invoke a skill as `/qa-sdlc:plan` or use plain language. In ChatGPT or Codex, select QA Agentic SDLC and describe the task. Optional local checks use Node.js 24.12+ in the 24.x series. A chat-only session can reason over supplied evidence without running scripts. The team's protected host handles permissions, approvals and all external effects.

## Install from the marketplace

Once this version is on the default branch, use this command in a recent Claude Code session.

```text
/plugin install qa-sdlc --marketplace rvega9607-star/qa-agentic-sdlc
```

For a review branch, check out that revision first. From the repository root run `claude plugin marketplace add "$PWD"` and `claude plugin install qa-sdlc@qa-workflows`. For Codex use `codex plugin marketplace add .` and `codex plugin add qa-sdlc@qa-workflows`. Start a new session.
