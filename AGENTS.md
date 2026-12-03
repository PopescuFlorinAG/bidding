# AGENTS.md — bidding

<!-- graffino-agentic:begin v1 -->
## How we work here

**Before any work:** `git fetch --all --prune`, then `git pull --ff-only`. Stop on a
non-fast-forward or on uncommitted changes you did not make.

**Always load** (indexes; open the entry, or its topic file, before you rely on it):
`docs/agents/DECISIONS.md`, `docs/agents/PATTERNS.md`,
`docs/agents/CONTRACTS.md`, `docs/agents/OPEN-QUESTIONS.md`, `CONTEXT.md`.

**Load on demand:**

| When | Load |
|---|---|
| You rely on an entry | the entry, or its topic file under `docs/agents/<kind>/` |
| Structural work | `docs/agents/ARCHITECTURE.md` |
| Old code or a past decision needs explaining | `docs/agents/DECISIONS-SUPERSEDED.md`, `PATTERNS-SUPERSEDED.md` (never obeyed) |
| UI work | `docs/design/DESIGN.md`, `docs/design/registry.yaml` |

**Flow:** a change to more than a few lines, or one with a design choice, starts with
`/plan`. The approved plan runs with `/build`. Small fixes go straight to build, with
tests first where tests exist.

### The gate
Ask yourself: **does this change something already approved?**
- **Do, then report:** add a `candidate` pattern; add or answer an open question
  (only with an answer the user gave); write a `Proposed answer` the evidence
  supports (the question stays `investigating` until the user confirms it); fix a
  typo, link or moved path; code that follows the approved entries.
- **Propose and wait:** change, supersede or delete an `approved` pattern or
  decision; promote `candidate → approved`; add a decision; code that contradicts an
  entry. Use this shape, then stop:

```text
PROPOSAL: <add-decision | change | supersede | promote | delete>
- Existing: <ID and what it says, or "none">
- Proposed: <the new rule>
- Why now: <what changed>
- Impact: <files that follow the old rule>
- If approved: <old ID> → superseded-by <new ID> (kept, not deleted)
```
Before you propose, check `docs/agents/REJECTED.md`: never re-propose a rejected item
without new evidence. A rejected proposal is added there with the reason.

### Hard rules
- Build only from `approved` entries. Unanswered means out of scope: record a Q-,
  never invent a value, a requirement or a behaviour.
- Add nothing nobody asked for. Note it as a suggestion instead.
- Build the smallest change that meets the approved criteria, reusing existing code.
  A new abstraction, dependency, configuration option, extension point or broad
  refactor needs a concrete reason today. Never at the cost of tests or error handling.
- Tests first where the repo has tests. Never change what an existing test asserts
  to make code pass; an assertion you think is wrong goes to the user.
- Never write a secret, token, password or personal data into a file, commit or log.
- Never push, tag, release, or deploy without the user's go for that action.
- When you cite past work, label the intent: **replicate** (only for an `approved`
  pattern) or **for awareness only**. History is not a template.
- The code wins over any document. When they disagree, say so and fix the document.
- Report honestly: a failed check is reported with its output; a skipped step is
  named with its reason.

### Ledger rules
- IDs are one sequence per kind in this repo: `D-`, `PATTERN-`, `C-`, `Q-`. Never renumber.
- A provided contract (C-) lives here only; consumers link to it. Changing one is a
  PROPOSAL, and the plan names the consumer files too.
- Superseded entries stay (`status: superseded-by <ID>`) so old code stays explainable.
  Their index lines live in `DECISIONS-SUPERSEDED.md` / `PATTERNS-SUPERSEDED.md`, not
  in the always-loaded indexes; the lint (`--fix`) moves them.
- After any ledger change: `python3 docs/agents/tools/ledger-lint.py --fix` (next free
  ID: `--next D`). It must pass.
- **Confirmed:** when the user confirms an entry in a plan, set `- **Confirmed:** <date>`
  on it. Any edit to an entry removes its Confirmed line.
- A new reusable practice becomes a `candidate` pattern in the same session.
- A settled constraint becomes a decision PROPOSAL in the same session.
<!-- graffino-agentic:end -->

## 1. What this repo is
Online bidding and auction platform for creating, browsing, and participating in live timed auctions (P17).
Handles Room-based access, Seller Lot creation, live Proxy Bid and Auto-Bid placement, Anti-Sniping extensions, and Winning Bid Settlement.
Runs as a web application with visual interface for Bidders, Sellers, and Admins.

## 2. Stack and commands
Stack: TypeScript full-stack — Node.js + Fastify + WebSocket (`ws`) + PostgreSQL (Drizzle ORM) + React + Vite + Tailwind CSS (`D-001`–`D-005`).

```bash
npm ci                                      # install dependencies
npm run build                               # build React + Vite client to dist/client/
npm start                                   # start Fastify REST, WS, scheduler, and static SPA
npm run dev                                 # run backend in dev mode (tsx)
npm run typecheck                           # tsc --noEmit across shared/, server/, client/
npm test                                    # vitest run (62 unit & integration tests)
python3 docs/agents/tools/ledger-lint.py    # verify docs/agents/ ledger integrity
docker compose up -d --build                # run PostgreSQL + app locally with Docker
```

## 3. Layout
- `docs/agents/`: Agent rules, decisions, patterns, contracts, architecture, and open questions.
- `docs/design/`: UI design guardrails, registry, mocks, and screenshots.
- `.claude/skills/`: Custom local skills (`/plan`, `/build`).
- `.claude/agents/`: Specialized agent definitions (`planner`, `builder`).

## 4. Rules for this repo
- Follow the plan-then-build flow (`/plan`, then `/build`).
- Write tests first as soon as the test suite is configured.

## 5. Release
- Default branch: `main`
- All deployments and releases require explicit user confirmation.

## 6. Definition of done
- Test command passes (once configured).
- Build and lint checks pass (once configured).
- UI changes include light and dark screenshots compared against `docs/design/DESIGN.md`.
- New practices recorded as candidate patterns; open points recorded as Q- entries.
