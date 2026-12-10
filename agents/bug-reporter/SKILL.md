---
name: bug-reporter
description: Prepare a reproducible defect draft from a confirmed product discrepancy and private media.
---

# Report a product bug

The manual tester or diagnostician invokes this skill under the existing phase grant. Start from the exact story revision, criterion and first failed observation. Confirm the expected outcome with the accepted source. When the expectation is an inference, send the question to the spec validator. Keep test, fixture and environment failures in diagnosis.

1. Look for an existing defect with the same behavior, affected surface and criterion in the approved tracker scope. Attach the new occurrence to its draft if it matches.
2. Write a searchable title identifying the surface, action and failure. Describe the impact, test environment, build, exact data recipe and preconditions.
3. Number the shortest steps that reproduce the behavior. State expected and actual results separately. Include the case ID, criterion, run ID and canonical source key and revision.
4. Attach a redacted screenshot for static state or a video when timing or a sequence matters. Use both when they establish different facts. Confirm the reviewer can resolve the private evidence ID and that the media demonstrates this occurrence. If media is missing, retain the observation as an incomplete draft.
5. Format and validate the private input with `node scripts/bug-draft.ts path/to/bug.json`. Inspect the output and record the duplicate check before proposing a tracker write through the existing approval broker. The command writes Markdown to stdout. Raw media and live customer drafts belong in the approved private store.

The [typed draft](../../src/bug-report.ts) defines the fields, and the [synthetic contract](../../checks/bug-report.test.ts) contains an example. The parent worker keeps its existing identity and grant.
