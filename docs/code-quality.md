# Verify TypeScript, lint, formatting and code duplication

The four pull-request checks run independently against the TypeScript QA core in `src/` and the offline checks in `checks/`. ESLint and Prettier also cover the JavaScript quality runner and its tests under `quality/`. The separate browser pilot has its own toolchain and application checks. Raw private handoffs, report directories and generated dependencies are outside this scan.

## Run the checks locally

Use the same Node.js 24.13.1 version as the repository workflow. Run from the repository root.

```sh
npm ci --prefix quality --ignore-scripts --no-audit --no-fund
node quality/check.mjs types
node quality/check.mjs lint
node quality/check.mjs format
node --test quality/clones.test.mjs
node quality/check.mjs duplicates
```

PowerShell users can invoke `npm.cmd`. The lockfile records exact transitive versions and integrity hashes. A dependency update should include its reviewed manifest and lockfile together. Every check returns a nonzero exit code on a violation.

After a clean check, CI invokes `node quality/prove-gate.mjs <check>` using `types`, `lint`, `format` or `duplicates`. The probe creates a temporary synthetic file, checks that the same production command rejects it with the expected path and diagnostic, and removes the fixture. The four probes cover a type error, a debugger statement, formatting drift and repeated source code. Run a probe by itself in a local checkout to see this behavior. The CI jobs use separate checkouts so their probes cannot see each other's temporary files.

| GitHub check | What it enforces |
| --- | --- |
| QA TypeScript | Strict, no-emit compilation of the core and tests with indexed access checks, Node ESM resolution and Node types. |
| QA ESLint | TypeScript-aware syntax checking and rules for equality, fallthrough, unsafe cleanup, dynamic code evaluation and promise executors. Inline rule suppression is disabled and warnings fail CI. |
| QA Prettier | New and edited source files follow the pinned formatter and shared configuration. JSON configuration for the quality toolchain is also checked. |
| QA duplicate code | Repeated sequences of 100 consecutive TypeScript tokens in runtime source. The detector ignores comments and whitespace and retains identifiers and literals. Positive and negative self-tests run before scanning. |

## Work with the baselines

The [format baseline](../quality/format-baseline.json) lists exact repository-relative paths and Git blob IDs from [the audited revision](https://github.com/rvega9607-star/qa-agentic-sdlc/commit/ac52d8c1da55b8bf2e60ecc68f67ce8c93ca0868). An unchanged historical file keeps its original formatting. When a source file changes it must format cleanly in full. The comparison normalizes Windows checkout line endings. To format affected files, run the following command and review the diff.

```sh
node quality/check.mjs format-write
```

The [clone baseline](../quality/clone-baseline.json) starts empty. A clone must cover two non-overlapping windows in the same file or matching windows in two runtime files. Tests often share setup intentionally and are excluded from the clone scan. Reviewers still compare case intent, assertion strength and POM responsibilities. Token matching cannot identify equivalent behavior written with different identifiers.

To inspect existing duplicate windows, use `node quality/check.mjs duplicates --print-baseline`. It prints candidate entries for review and leaves the checked-in baseline untouched. An exception must identify the token-window hash and the exact paths and occurrence counts that the owner accepts. A new location or additional occurrence fails the check. Include the reason and a removal plan in the PR for any exception. Keep the audited format baseline frozen or shrink it as legacy files are formatted.

## Require the checks

The main verification workflow calls the four quality jobs and the synthetic browser pilot on every pull request or push targeting main. The required **QA core policy tests** check succeeds only when the offline contracts, all four quality jobs and the browser pilot succeed. Failed, cancelled and skipped dependencies block the aggregate. A team adopting this template must require the aggregate in its own branch ruleset. Manual runs of the quality workflow are also available.

## Signature regression checks

The offline policy suite includes three targeted mutation tests. Run `node --test checks/signature-mutations.test.ts` to reproduce them. Each probe copies the relevant suite and core to a temporary directory, runs a clean control, then disables one signature check in that copy. The reviewer, owner and run-evidence checks must each fail at the expected assertion (3 of 3). An unrelated crash, a missing mutation target or a surviving mutation fails the probe. Keep the target strings aligned with the corresponding verification calls during refactors. This measures those three controls only.
