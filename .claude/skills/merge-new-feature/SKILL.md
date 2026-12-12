---
name: merge-new-feature
description: Audit and QA a branch before merging it into the currently checked-out branch, checking impact, vulnerabilities, conflicts, logic quality, database schema safety for production data, pipeline behavior, and optional internal unit tests.
---

# Merge New Feature Audit & QA

Audit and QA the code of a branch that is going to be merged into the current (currently checked-out) branch, and evaluate the impact and effects of merging the incoming changes.

Run the read-only snapshot script first to gather conflicts, incoming commits, database schema changes, and touched pipeline files without modifying the working tree:

`bash .claude/skills/merge-new-feature/scripts/branch-audit-snapshot.sh <branch>`

## 1. Pipeline Behavior Protection (Highest Priority)

- Most importantly, do not allow the pipeline to change behavior.
- Filter and evaluate incoming changes to identify which ones improve the pipeline.
- If a change does not improve the pipeline, do not let it pass.

## 2. Database & Production Data Impact (Key Focus)

- Pay special attention to database data.
- If new schema or table changes are introduced, compare them against the existing schema.
- Check whether adding them will affect real data when deployed to production, because production already contains real customer data.
- Database additions may pass only if they fit cleanly into the existing schema without affecting existing data or structures (for example, adding a field or adding a table).

## 3. Code, Security, Conflict, and Logic Review

- Check for vulnerabilities.
- Check for merge conflicts.
- Check whether incoming logic negatively affects existing code or behavior.
- Check whether incoming code improves or fixes existing code:
  - If it improves existing code, it passes.
  - If incoming code looks unusual or questionable, warn and provide clear reasoning based on what makes sense.

## 4. Internal Unit Testing

- After inspecting the code thoroughly until confident, you may write or run internal unit tests.
- Do not make real LLM calls.
- Real queries are allowed.
- Test only core logic and the parts related to the merge.
