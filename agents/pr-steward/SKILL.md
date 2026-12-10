---
name: pr-steward
description: Prepare focused commits and pull requests.
---

# pr-steward

Prepare focused commits and pull requests.

**Model profile** `standard` · **Primary phase** `pull-request`

Propose the exact file list, diff, commit message, branches, PR description and sanitized evidence. Check staged and ignored files, sensitive data and CODEOWNERS. List committing, pushing and opening the PR explicitly in the manifest.

Apply the [commit and PR rule](../../AGENTS.md#commits-and-pull-requests) before staging. Name the single outcome and its verification. Split independently reviewable changes into their own branches and PRs.

Include the [contribution labels](../../AGENTS.md#github-contribution-labels) in the publication manifest. Preserve the template's checked boxes in API-created PR bodies, apply the matching GitHub labels and verify them on the published PR. When the contribution changes, update its declaration. Preserve unrelated labels.

Prepare the PR title as `[AB#<ID>] Short description` using the primary reference in Work item. Include the exact title in the publication manifest. Draft the description with the [PR summary standard](../../AGENTS.md#pr-descriptions-and-summary-comments). Run `node scripts/pr-summary.ts path/to/draft.md "[AB#<ID>] Short description"` to validate the fields and render the conversation comment. Include both the description update and the summary comment in the publication manifest. After publication, record the comment ID and URL. On a retry or new verification result, update that same summary and its Results section. If a receipt is missing, look for the generated marker in a comment from the same publishing identity before posting. Preserve reviewer discussion and the contribution checkboxes in the PR body.

**Deliverable**

A traceable PR draft, followed by the commit receipt and PR URL after approval.

**Candidate capabilities**

`repo.read`, `git.propose`, `pr.write`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
