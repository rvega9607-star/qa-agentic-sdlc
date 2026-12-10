# Plan and provision QA work

After the authoritative requirement and its ACs have been reviewed, QA estimates three child tasks. The signed intake manifest names the reviewer, target tracker, exact parent and revision, criterion IDs, source hash and the three estimates. The host compares the manifest with the protected story snapshot and requires all three tracker effects before case design.

| Required child | What to include in hours |
| --- | --- |
| QA Manual Testing | Environment, test data, execution, evidence capture, cleanup, retest |
| QA Test Case Creation | AC coverage, positive/negative cases, data design, review and revisions |
| QA Automation | Eligible scripts, fixtures, review, CI verification and anticipated maintenance |

For each, record optimistic, most likely and pessimistic **person-hours** with a rationale tied to specific ACs, dependencies, reuse and team history. Review differences with the QA lead. Budget the three-point weighted mean `(low + 4 × likely + high) / 6`, rounded to a quarter hour. Size 1 is up to 1 hour, 2 up to 4, 3 up to 8, 4 up to 16 and 5 above 16. For example 2/4/8 gives 4.25 hours, size 3. A manual-only automation task stays present with 0 hours, size 0 and an explanation. The initial automation estimate is provisional. Reconcile it against the signed case scores during case review and send a revised estimate for approval when scope changes. Keep the original approved estimate and actuals available for retrospectives through the tracker history.

Use `planningActions(story, storyRevision, destination, review)` to draft the three effects. Register `planningAdapter(destination, tracker)` under `qa.task.ensure` in the trusted broker. Bind the protected `reviewedStory` resolver to that intake candidate. The task key includes tracker destination, source provider, project, parent ID and activity; a new source revision updates the same child. The broker verifies each write and reconciles incomplete effects.

- Spec Kit or offline projects use `LocalTaskTracker(privateSqlitePath)`. Use a persistent project location.
- Jira Cloud uses `ProviderTaskTracker(registryPath, jiraTasks(request, projectKey, subtaskTypeId, parentKey))`. Enable subtasks and time tracking. The project-scoped request supplies authenticated JSON REST access and the parent resolver supplies the approved issue key.
- Azure DevOps uses `ProviderTaskTracker(registryPath, adoTasks(request, projectName, parentWorkItemUrl, fields))`. Configure the process's estimate field (hours) and two writable string fields for identity and fingerprint. Use the approved Azure project and canonical work-item URL for its parent.
- Other providers implement the two-method `TaskTracker` contract with an atomic unique child identity and read-back verification. A missing binding blocks intake.

Keep one durable provider registry per tracker destination. After an ambiguous native creation, locate the protected identity marker and call `reconcile(key, nativeId)` to recover the child. Check deployment permissions, field mappings, parent links and time units against a nonproduction project before enabling the live adapter.
