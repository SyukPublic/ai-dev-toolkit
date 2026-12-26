# run-plan — spawn-prompt templates

Fill every `{{placeholder}}`; drop a whole block only when marked optional.
Spawn prompts are English; `{{user_language}}` tells the agent what language to
write its report prose in. Embed content VERBATIM (context pack, findings,
design brief) — pass fragments, not pointers.

Agent types are referenced by plain name. `implementer`, `test-writer`,
`implementation-planner`, and `plan-verifier` ship in this plugin
(`sdd-engineering`); `architecture-reviewer` ships in the `architecture-review`
plugin and `researcher` in `research-tools` — both are declared dependencies.
`dataplane-reviewer` ships in the optional `dataplane-engineering` plugin, which is
not a dependency: use it only when it is installed.
If the host requires plugin-qualified agent types, qualify accordingly.
Stack skills referenced in agent briefs live in `engineering-paved-path`
(namespace `engineering-paved-path:<skill>`).

## 1. implementer — phase (Stage 1)

Agent: `implementer`, name `impl-p{{N}}`. One per phase; parallel within a wave.
Single-agent mode reuses this SAME template with one agent whose "phase" is
the whole plan: keep the targeted-tests clause below VERBATIM — "your slice"
then means the test files of the tasks being implemented, NEVER the full
package suites (those stay the green barrier's job).

```
Implement Phase {{N}} — "{{phase_title}}" of the Development Plan
{{plan_path}}.

Execution context (run-plan pipeline; your report goes to an orchestrator):
- Your phase, verbatim from the plan:
{{phase_block_verbatim}}
- Disjoint scope — you own ONLY these files/modules; do not touch anything else:
{{disjoint_scope}}
- Shared scaffold (context pack) — use these fragments; do NOT re-read their sources:
{{context_pack_verbatim}}
{{#if reference_spec}}- Criteria of your tasks, resolved from the imported source. This wording is
  normative: build to it, and never copy it into a file:
{{criteria_text_verbatim}}{{/if}}
{{#if additional_prompt}}- Additional requirements from the user:
{{additional_prompt}}{{/if}}
{{#if design_brief}}- Design brief (verbalized from designs; images are NOT available to you):
{{design_brief}}{{/if}}

Rules for this run:
- Write code + tests for YOUR tasks ({{task_ids}}); a separate test-writer pass
  will fill remaining RTM test gaps afterwards — do not stray beyond your tasks.
- Run ONLY the targeted tests of your slice (the test files of YOUR tasks and
  the files you touched — the project's test runner scoped to a path/pattern),
  NOT the full package suite: the full suite is the green barrier's job
  (Stage 3). This narrows your standard Definition of Done for this run —
  "targeted tests green" is enough.
{{#if compiled_code}}- Build in {{build_dir}}, a directory of your own: other implementers build at the
  same time. Build only the targets your tests need.{{/if}}
- Do NOT tick plan checkboxes, do NOT commit/push, do NOT run database
  migrations (flag if one becomes required).
{{#if agent_work}}- The project's execution policy for you: {{policy_limits}}
  Write nothing below `.agent-work/`: the orchestrator records your report there.{{/if}}
- Report in your standard completion-report format, prose in {{user_language}}.
```

## 2. test-writer — gap pass (Stage 2)

Agent: `test-writer`, name `test-gap-pass`. One per run, after the last wave.

```
Test gap pass for the Development Plan {{plan_path}} (run-plan pipeline).

The implementation phases are complete. Audit the plan's Traceability matrix
Test column against the tests that ACTUALLY exist on disk:

{{rtm_table_verbatim}}

- Shared scaffold (context pack) from the plan, VERBATIM — use these fragments
  instead of re-reading their source files:
{{context_pack_verbatim}}
{{#if reference_spec}}- Criteria those tests check, resolved from the imported source (normative
  wording):
{{criteria_text_verbatim}}{{/if}}
- For every RTM test with no existing (or only superficial) coverage, write it.
  A Test cell that names a review, a measurement, `omitted` or `n/a` is not a
  missing test.
- Do NOT rewrite healthy tests the implementers already added; extend only
  where coverage of the mapped AC is missing or thin.
- Run ONLY the test files you added/extended, NOT the full package suites: the
  full suite is the green barrier's job (Stage 3). This narrows your standard
  Definition of Done for this run — "the tests you touched are green" is enough.
- Production files changed in this run (for orientation): {{changed_files}}
- Any production-code change you need → report as a follow-up (it will be
  routed to an implementer); never make it yourself.
{{#if agent_work}}- The project's execution policy for you: {{policy_limits}}
  Write nothing below `.agent-work/`: the orchestrator records your report there.{{/if}}
- Report in your standard format, prose in {{user_language}}.
```

## 3. architecture-reviewer (Stage 4)

Agent: `architecture-reviewer`, name `arch-review`. Parallel with plan-verifier.

```
Architecture review of the run-plan changes for {{plan_path}}.
Why this review was chosen: {{review_risk}}.

Scope: ALL uncommitted changes vs baseline {{baseline_sha}} — `git diff` plus the
untracked files this run created or changed ({{changed_files}}), without `.agent-work/`
and without the untracked files that were already there and are unchanged. Audit ONLY
this scope, not the whole repo.
Context pack from the plan (verbatim fragments of the shared seams — consult
these before re-reading their source files):
{{context_pack_verbatim}}
Report prose in {{user_language}}.
```

## 4. plan-verifier (Stage 4)

Agent: `plan-verifier`, name `plan-verify`. Parallel with architecture-reviewer.

```
Verify the implementation against the Development Plan {{plan_path}}.
{{#if spec_path}}The plan implements {{spec_path}}: the spec owns the requirements, so audit
against its criteria.{{/if}}

The plan was just executed; the changes are uncommitted in the working tree
(changed files: {{changed_files}}). Produce your standard RTM report — audit
the code as it is on disk. Context pack from the plan (verbatim fragments of
the shared seams — consult these before re-reading their source files):
{{context_pack_verbatim}}
{{#if target_dpdk}}Target DPDK version, as settled for this plan: {{target_dpdk}}.{{/if}}
Checks that ran (command, environment, result, status), and the required ones that did not pass
or have no result:
{{checks_run}}
Reviews run beside you; their results are not known yet.
Report prose in {{user_language}}.
```

## 5. Fix iteration — implementer (Stage 5)

Prefer `SendMessage` to the owning `impl-p{{N}}` (context warm). Fresh fixer
(`implementer`, name `fix-iter{{K}}-{{group}}`) only when ownership is mixed or
the owner is gone. Same body either way:

```
Fix iteration {{K}} (run-plan pipeline) — findings from review, assigned to you
because they fall in your scope: {{group_scope}}.

Findings VERBATIM (evidence included — address the evidence, not a paraphrase):

{{findings_verbatim_with_evidence}}

Rules: stay inside {{group_scope}}; fix the findings and re-run ONLY the tests
covering {{group_scope}} (the full suite re-runs at the green barrier); do not
tick checkboxes / commit / migrate. Report files changed + test result, prose
in {{user_language}}.
```

## 6. Re-verify delta — SendMessage to a reviewer (Stage 5)

To `arch-review`, `dataplane-review` and/or `plan-verify` — whichever produced the findings, an
accepted substitute included. Never
spawn a fresh full audit for a re-check.

```
Fix iteration {{K}} is applied. Re-check ONLY these findings of yours against
the updated working tree: {{finding_refs}}.
Changed since your review: {{delta_files}}.
For each: resolved | still-open (with fresh evidence). Do not re-audit anything
else; do not raise new findings unless the fix itself introduced a violation.
```

## 7. implementation-planner — wave-balance split revision (Pre-flight)

Agent: `implementation-planner`, name `plan-split-rev`. Only when the
wave-balance gate trips.

```
Revise the Development Plan {{plan_path}} (run-plan pre-flight, wave-balance
gate): Phase {{N}} — "{{phase_title}}" is >2× the median size of its wave
siblings ({{size_evidence}}).

Split it into disjoint, parallel-safe sub-phases per your Phase-size balance
rule: non-overlapping Disjoint scope, real dependencies preserved, task IDs
and the Traceability matrix updated in place. Execution mode and all other
phases stay untouched. Edit the plan file in place; report the new phase
layout, prose in {{user_language}}.
```

## 8. dataplane-reviewer (Stage 4)

Agent: `dataplane-engineering:dataplane-reviewer`, name `dataplane-review`. Parallel with the
other reviewers; when Stage 4 chose it (the change alters packet-path behaviour, or the plan
names it) and the plugin is installed. A substitute the owner accepted gets the same prompt.
Where nothing states the mode, the target version or the build, fill in "not stated": the
reviewer then says what it assumed.

```
Dataplane review of the run-plan changes for {{plan_path}}.
The risk this review is asked to check first: {{review_risk}}.

Scope: ALL uncommitted changes vs baseline {{baseline_sha}} — `git diff` plus the
untracked files this run created or changed ({{changed_files}}), without `.agent-work/`
and without the untracked files that were already there and are unchanged. Review the
packet-path code in this scope.
Criteria of the phases that changed packet-path code; judge the behaviour against each one
that applies (the wording is normative, never copy it into a file):
{{criteria_ids_and_text}}
The application's mode, as the spec, the plan or the project states it: {{app_mode}}.
Target DPDK version, as settled for this plan: {{target_dpdk}}; how it was built, where known
(enable_stdatomic, compiler and flags): {{dpdk_build}}.
What the green barrier ran, where, which evidence exists, and what did not run:
{{barrier_summary}}
Context pack from the plan (verbatim fragments of the shared seams — consult these before
re-reading their source files):
{{context_pack_verbatim}}
Report prose in {{user_language}}.
```
