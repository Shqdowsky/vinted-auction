# Testing tasks — Phase 1: Foundation

Read first: [api.md](api.md). The contract is the oracle: a mismatch between app and api.md is a bug, reported to the Team Lead (not fixed by you).
Stack: Vitest or Jest + Supertest for API, Playwright for UI/e2e. npm. Indent with tabs.
Run against a clean seeded database (`npm run seed`) with `docker compose up -d`.
Skills (superpowers plugin, via the Skill tool): use `superpowers:systematic-debugging` when a test fails and you must find which side is wrong, `superpowers:verification-before-completion` before reporting "done".
Where and how you work: session in your own git worktree `app/testing` (launched with `--add-dir ../backend --add-dir ../frontend --add-dir ../../docs --add-dir ../../status`). Your tests live in `app/testing`. You may read and run `../backend` and `../frontend` but never edit them; bugs go to the Team Lead in the format below, and also as `ERROR:` lines in `../../status/testing.md`. Create branch `feature/p1-testing` from the detached `development` before the first commit; commit in your worktree only; never merge or push. Put long logs in `../../status/logs/`.
Scope: only this phase. Starts when the backend/frontend report B1.x/F1.x done.

Status legend: [ ] todo · [~] in progress · [x] done

## Bug report format (send to Team Lead)

```
ID:        BUG-<n>
Phase/Task: e.g. P1 / B1.5
Severity:  blocker | major | minor
Steps:     numbered, exact requests or clicks
Expected:  quote api.md section
Actual:    status, body, screenshot
Owner:     backend | frontend | unclear
```

- [ ] T1.1 Smoke: `docker compose up`, server boots, `/health` ok, migrations apply twice without error, seed is repeatable.
- [ ] T1.2 Auth API: register happy path; duplicate email -> 409 `email_taken`; bad email/short password -> 400; login ok; wrong password -> 401 `invalid_credentials`; `/auth/me` with valid, missing, malformed, expired token.
- [ ] T1.3 UI: register, login, logout, refresh keeps session, protected route redirect, header shows correct state, category links navigate.

## Rules of engagement

- Verify against api.md, not against what the code does.
- A task is done only when happy path **and** error cases are green. Report "T<n> done" with counts (passed/failed) or the bug list.
