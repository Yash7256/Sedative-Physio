# Remediation scope & change-history review (Phase 8)

Report only. **Nothing in this review restores, deletes, or rewrites any
file.** Cleanup actions at the end require explicit owner approval.

## Origin of the out-of-scope changes

All five changes arrived in a single commit, distinct from the
authentication remediation commits (`af9962c9`…`320bfd2b`):

```
e4ab243e982c903d8834104736f0aaa6e11f2a9a 2026-12-29
chore: push remaining docs changes and notes script
```

That commit was made at the repository owner's explicit instruction
("Push to GitHub everything") to push the then-current worktree state.
The deletions and additions below were already present in the worktree
before that commit; the auth-remediation commits themselves never touched
these paths. No history was rewritten and no force-push was used.

## File-by-file findings

| File | Change in `e4ab243e` | Belongs to auth remediation? | Content preserved elsewhere? |
|---|---|---|---|
| `docs/1.md` | Added (1768 lines) | No — owner-supplied source plan for the remediation | n/a (it *is* the source) |
| `docs/security.md` | Deleted (135 lines) | No | **No.** Phase-status table for the completed OPENCODE P1–P8 work plus runbook. Superseded in substance by `docs/auth-production-readiness-report.md` + `docs/security-operations.md` (Phase 6), but the verbatim phase table exists only in git history (`e4ab243e^:docs/security.md`). |
| `docs/api-latency.md` | Deleted (187 lines) | No | **No.** SLA definition + latency runbook. `implmentation/API_LATENCY_IMPLEMENTATION_PLAN.md` covers the plan, but this status/SLA doc is unique. **Dangling references remain**: `README.md:72` and five references in the implmentation plan point readers to a missing file. |
| `docs/resource-flow-analytics.md` | Deleted (42 lines) | No | **Partially.** The event contract is embodied in `server/src/analytics/payload.ts` and its tests, but the prose contract doc itself is not duplicated anywhere. |
| `server/scripts/replace-notes-with-cardio.ts` | Added (54 lines) | No | n/a. One-off maintenance script: deletes **all** `Note` rows and inserts one Cardio Assessment note. Self-referenced only; nothing in the repo invokes it. Contains env-var *names* only, no values. Destructive if run casually against a real database. |

All deleted content remains recoverable from git history
(`git show e4ab243e^:<path>`) without any history rewrite.

## Proposed cleanup (owner approval required — none applied)

1. **Dangling references (recommended regardless of choice):** either
   restore `docs/api-latency.md` (and its siblings) or update
   `README.md:72` and the implmentation-plan references to point at the
   replacement docs. Broken links should not ship.
2. **Deleted docs:** choose one —
   a. Restore all three from `e4ab243e^` (preserves the record; the
      latency/analytics docs describe still-live systems), or
   b. Keep the deletions and accept that the historical phase table and
      SLA/runbook prose live only in git history.
3. **Notes script:** choose one —
   a. Keep in repo as an intentional one-off (consider a header warning
      that it deletes all notes — already partly documented in its
      comment block), or
   b. Remove it from the repo (it remains in git history and in the
      owner's worktree copies) if it was a local experiment.
4. **`docs/1.md`:** keep tracked (the remediation report references it as
   the source plan) or move it out of the repo if it was scratch material.

## Owner decisions (applied on this branch)

1. **Deleted docs: keep deletions.** `docs/security.md`,
   `docs/api-latency.md`, `docs/resource-flow-analytics.md` stay deleted.
   Dangling README references updated: security references now point to
   `docs/security-operations.md` (Phase 6), and the latency/analytics
   clauses were removed. Historical mentions inside
   `implmentation/API_LATENCY_IMPLEMENTATION_PLAN.md` are left as-is
   (that document describes the plan era).
2. **Notes script: removed** from the repository
   (`server/scripts/replace-notes-with-cardio.ts` deleted; still in git
   history at `e4ab243e`).
3. **`docs/1.md`: moved out of the repository** (untracked; still in git
   history at `e4ab243e`).

## Acceptance check

- Every changed file above has an identified origin and purpose. ✔
- No user work is lost by this review (report-only). ✔
- **Final PRs contain only approved changes — pending owner decision on
  items 1–3 above.** Phase 9 (final verification) cannot fully pass its
  "no unexplained repository changes" criterion until this decision is
  made.
