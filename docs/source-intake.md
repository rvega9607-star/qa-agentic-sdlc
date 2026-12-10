# Use a story from Azure DevOps, Jira or a specification

Use this guide for one logical story at a time. The CLI reads authorized local files, extracts candidate acceptance criteria and saves a reviewable draft. It does not sign a decision, contact the trackers or start a browser run.

## First successful run

From the repository root on Node 24.12+ in the 24.x line:

```sh
npm run intake -- --jira examples/intake/jira.json --spec examples/intake/spec.md
```

Expect `ready-for-review | 2 source(s) | 2 criterion ID(s)` and a path ending in `.qa-private/intake/<fingerprint>.json`. Open that private file. Both AC-1 and AC-2 should contain two source references and one statement variant. Review the statement against each original. Save the fingerprint alongside the intake approval in the team's protected receipt store.

## Choose the input combination

All seven commands use checked-in synthetic inputs. Run any row from the repository root. On Windows PowerShell, use `npm.cmd` if local script execution policy blocks `npm.ps1`.

| Sources | Complete command |
| --- | --- |
| Azure DevOps only | `npm run intake -- --ado examples/intake/ado.json` |
| Jira only | `npm run intake -- --jira examples/intake/jira.json` |
| Spec only | `npm run intake -- --spec examples/intake/spec.md` |
| Azure DevOps + spec | `npm run intake -- --ado examples/intake/ado.json --spec examples/intake/spec.md` |
| Jira + spec | `npm run intake -- --jira examples/intake/jira.json --spec examples/intake/spec.md` |
| Azure DevOps + Jira | `npm run intake -- --ado examples/intake/ado.json --jira examples/intake/jira.json --primary ado` |
| Azure DevOps + Jira + spec | `npm run intake -- --ado examples/intake/ado.json --jira examples/intake/jira.json --spec examples/intake/spec.md --primary jira` |

A single tracker is the default primary source even when a spec supplies the criteria. Use `--primary spec` if the approved document governs. With both trackers present, choose `ado`, `jira` or an included `spec` explicitly. The choice identifies the canonical reference. It does not settle conflicting text. Repeat `--spec <file>` for additional documents. Spec filenames must be distinct. If multiple specs are primary, the first spec argument is the canonical reference; all documents still contribute provenance.

## Prepare real inputs

Keep real exports in a private directory such as `.qa-private/inputs/` or an operator-owned workspace outside the checkout. Confirm the approved sources and fields before retrieving any private record. Export one work item or issue per file.

| Input | Expected shape | Criterion selection |
| --- | --- | --- |
| Azure DevOps work item | JSON with numeric or string `id`, `rev` and `fields["System.Title"]` | Prefer `Microsoft.VSTS.Common.AcceptanceCriteria`. For custom processes, pass the field reference name using `--ado-ac-field Custom.AcceptanceCriteria`. When the field is empty, look in `System.Description` for labeled criteria or a recognized section. Basic HTML paragraphs, line breaks and lists are supported. |
| Jira issue | Jira Cloud v3 issue object with `key`, `fields.summary`, and preferably `fields.updated` | Set `--jira-ac-field customfield_12345` when your project has a separate criteria field. Otherwise use labeled criteria or a recognized section in `fields.description`. The reader handles strings and common ADF paragraphs, headings, lists, inline text and hard breaks. |
| Spec Kit or plain Markdown | File containing textual requirements or acceptance scenarios | Use headings such as `Acceptance Criteria`, `Acceptance Scenarios`, `Functional Requirements` or `Success Criteria`. Bullets, numbered Given/When/Then items, explicit AC/FR/SC IDs and the bold Spec Kit acceptance-scenarios label are supported. Fenced code examples are skipped. |
| Another platform | Export the relevant behavior into the same Markdown convention, retaining a controlled source reference in your project | For a recurring integration, implement the project's [StorySource interface](../src/ports.ts), preserve the provider revision and validate against a scrubbed export. |

The files in [examples/intake](../examples/intake/) demonstrate the shape without credentials. Batch API wrappers, Jira search result envelopes, spreadsheets, images, PDFs and arbitrary rich-text rendering require an adapter or a reviewed text export. The importer does not follow attachments or external links. Retain the original file in private storage for verification.

The Azure DevOps reader accepts plain text and a limited rich-text format. Supported elements are paragraphs, divisions, headings (h1–h6), line breaks, ordered and unordered lists, list items, block quotes, preformatted text, links, spans, code and inline emphasis (b, strong, i, em, u, s). Close nested elements in order. Line breaks accept either HTML or self-closing syntax. Attributes are ignored, including link destinations. The reader decodes amp, lt, gt, nbsp, quot and apos entities once and returns plain text. A downstream UI must display criteria as text. An unsupported element, mismatched closing tag or incomplete tag stops the import with exit code 1. Export the field as plain text or provide the equivalent approved Markdown spec and retain the original for traceability.

## Review the draft

- **sources** lists provider, key, title, provider revision and SHA-256 of the UTF-8 source text. Without a provider revision, the hash identifies the import.
- **criteria** contains each canonical criterion ID, its distinct statements and their source references. For each variant, `sources` lists the contributing sources and `locations` points to each occurrence in the original revision. AC1, AC-1 and AC-001 normalize to AC-1. Identical unlabelled statements receive a deterministic text ID. Similar prose with different wording or IDs still needs semantic review.
- **primary** records the selected source kind. Confirm that supplied tickets and documents refer to the same story. A context-only ticket is valid when the accompanying spec supplies observable criteria.
- **questions** lists blocking disagreements or missing requirements. **notes** flags context-only sources. A ready draft still needs the owner's decision before case generation.
- **fingerprint** covers the normalized draft and the contributing source hashes. Editing even the source formatting can invalidate the old fingerprint. Identical inputs in the same order reuse the same draft path.

For example, change AC-2 in a private copy of the spec to say the old title is shown. Run the Jira + spec command using that copy. Expect exit 2, two AC-2 variants with source references and a question. Ask the owner which behavior governs. Update the inputs or record the resolution in an approved revised source, then produce a new fingerprint. Keep the original draft for the project's retention period.

### Verify individual criteria

Two sibling paragraphs in a dedicated acceptance field can specify different roles. If the first says “Editors can save drafts.” and the second says “Viewers can read drafts.”, the draft contains two IDs. Each needs its own oracle during review. The reader also preserves separate list items, inline text and wrapped statements. Markdown paragraphs are separated by a blank line. A sentence-ending mark followed by another capitalized sentence on an unindented continuation line raises a clarification question. Resolve it by marking separate criteria as list items or paragraphs, or by joining the text when both sentences belong to one criterion. Reviewers still decide whether the statements are independently testable.

| Source format | How to locate the original |
| --- | --- |
| Markdown | Open the named file at its recorded revision. `L4` denotes physical line 4, counting from 1. |
| ADO or Jira plain-text field | Follow the JSON Pointer to the field. `#L4` denotes the fourth physical line in that decoded string. |
| ADO rich text | Follow the field pointer. `#offset=18` denotes a block starting at UTF-16 code-unit offset 18 in the decoded HTML field, counting from 0. Criteria in the same rich-text block can share its location. |
| Jira ADF | Follow the JSON Pointer from the issue object through the field and content array indexes to the paragraph or heading. A field name containing a slash or tilde uses standard JSON Pointer escaping. |

Keep the original source hash and draft fingerprint with the owner decision. Re-import older exports to generate the new location records and review the resulting fingerprint before using them for a new approval.

## Pass an approved input to case design

The TypeScript helper `prepareStorySnapshot(draft, details)` converts a complete draft to the existing StorySnapshot shape. The reviewer supplies project, feature, actors and a concrete oracle and risk for **every** criterion. The helper rejects a changed fingerprint, unresolved questions and incomplete decisions. Its output is the candidate artifact for the broker's signed intake gate. After approval, the case designer maps criterion IDs to one through six focused cases and one E2E.

## Exit codes and recovery

| Exit | Meaning | Operator action |
| --- | --- | --- |
| 0 | Draft ready for human review, or help displayed | Review the draft and record owner approval for the next phase. |
| 2 | Valid files with a decision still needed | Inspect the saved draft and resolve the named conflict, missing criteria or authority. |
| 1 | Files, fields, arguments or workspace invalid | Check the file path, single-record export shape, exact custom field name, permissions and Node version. Retry the same inputs after correction. |

Use `--workspace <directory>` to store drafts under a separate private host directory. Relative input paths resolve from the current working directory. For a live connector, the trusted host must perform approved retrieval and schema validation before calling the same normalization logic.

Provider formats are documented by [Azure DevOps](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/get-work-item?view=azure-devops-rest-7.1), [Jira Cloud](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/), [Atlassian Document Format](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/) and [Spec Kit](https://github.com/github/spec-kit/blob/main/templates/spec-template.md).
