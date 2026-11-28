# Frontend tasks — Phase 1: Shell

Read first: [api.md](api.md). Build only what it says. Need a change? Ask the Team Lead.
Stack: React + **TypeScript (strict)**, Vite (port 5173), Redux Toolkit, RTK Query, React Router, socket.io-client. npm. Indent with tabs. Source files are `.ts`/`.tsx` (the brief's `.js` names mean `.ts`). Type API responses from docs/api.md shapes (money in cents).
Look: Vinted-inspired layout, **own name and logo, no Vinted assets**. White header bar, teal accent (`#007782`-ish, define as a CSS variable), clean spacing. Responsive down to phone width.
Every task: write tests (Vitest + Testing Library), run lint + typecheck (`tsc --noEmit`) + tests + `npm run build`, report results.
Until the backend reports done you may work against MSW mocks that mirror api.md exactly; switch to the real API afterwards.
Skills (superpowers plugin, via the Skill tool): use `superpowers:test-driven-development` before writing code, `superpowers:systematic-debugging` on any failure, `superpowers:verification-before-completion` before reporting "done".
Where and how you work: session in your own git worktree `app/frontend` (launched with `--add-dir ../../docs --add-dir ../../status`). Create branch `feature/p1-frontend` from the detached `development` before the first commit; commit in your worktree only; never merge or push. After each task append an entry to `../../status/frontend.md` (format in your agent definition). Project files (`package.json`, `src/`) live at the worktree root.
Scope: only this phase. Later phases are given after this one is merged.

Status legend: [ ] todo · [~] in progress · [x] done

- [ ] F1.1 Vite + React skeleton at the root of `app/frontend/`, folder structure from the brief, `app/store.ts`, router with all routes as placeholders (`/`, `/auctions/:id`, `/users/:id`, `/me/bids`, `/me/auctions`, `/sell`, `/login`, `/register`).
- [ ] F1.2 `authSlice` (user, token, persisted in localStorage) + `auth` endpoints in RTK Query; base query adds the Bearer header; a 401 clears the session.
- [ ] F1.3 Header: logo + app name (invent a name), search bar (submits to `/?q=`), nav (Browse, Ending soon, My bids, Sell), bell placeholder, avatar menu (Profile, My bids, My auctions, Log out) or Log in / Sign up. Second row: category links (`/?category=`). Protected routes redirect to `/login`.
- [ ] F1.4 `/login` and `/register` pages with validation and server error display (`invalid_credentials`, `email_taken`).
- [ ] F1.5 Shared helpers: `formatMoney(cents)`, `formatDate`, error-code-to-message map.

## Rules of engagement

- Never hardcode logic the contract owns (min bid, end time): use server values.
- Report each finished task as "F<n> done" with test output.
