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

**Deliverable**

A traceable PR draft, followed by the commit receipt and PR URL after approval.

**Candidate capabilities**

`repo.read`, `git.propose`, `pr.write`

The broker grants only the intersection with the signed phase scope. Return insufficient scope to the orchestrator. Follow the [project instructions](../../AGENTS.md) and [phase table](../../README.md#follow-one-story). Include evidence sources, assumptions and resource usage in the handoff.
