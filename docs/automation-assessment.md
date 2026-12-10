# Case design and automation decisions

The spec validator resolves conflicting requirements against the authoritative revision and records the actor, trigger, preconditions and observable acceptance criteria. Return an unresolved outcome to intake before scoring. For each case the designer provides criterion IDs, the reviewed behavior, setup, data recipe, ordered actions, expected result and why the case matters. The signed plan records the design, evidence behind each rating and the computed score. The host recalculates it at case acceptance.

| Dimension | Points and anchors |
| --- | --- |
| Oracle | 25 for an observable assertion, 0 for subjective judgment |
| Repeatability | 25 for an isolated fixture, 15 for verifiable reset, 0 for uncontrolled state |
| Frequency | 20 on every relevant change, 10 per release, 0 for a one-off |
| Business impact | 20 for a blocked core journey, 10 for a degraded function, 0 for a minor issue |
| Implementation and upkeep | 10 for an existing fixture, 5 for a bounded new fixture, 0 for costly upkeep |

Human judgment or uncontrolled data caps the total at 49. Below 50 retain a manual case. From 50 through 79 retain manual coverage and review the trade-off. Script a borderline case only after new evidence changes the signed assessment into the high band. From 80 through 100 include the case in the author's scoped packet after manual validation. Example: a critical save checked each change with isolated data and an existing fixture scores 100. The same journey with a subjective oracle is capped at 49.

The reviewer compares script IDs against the approved automation IDs. A story with no eligible cases retains its manual evidence and closes as manual-complete before any coding assignment. The owner can submit a revised plan if new evidence changes the decision. For in-flight plans created before these fields existed, preserve the previous receipts and approve a newly assessed plan before resuming authoring.
