# hh27 — agent guide

This repository is an entry for **Hack Heroes 2026** (XI edition, Polish schools competition), theme **"Power Up! Zaprogramuj energię jutra"** — energy.

An unattended Amp loop develops it: one thread per iteration, no human in the conversation. **The repository is the memory.** Read it before you write.

## Read first

- `docs/CONCEPT.md` — the product, the user, and why it can win
- `PLAN.md` — the backlog; tick items as you finish them and keep the next three concrete
- `docs/research/` — the competition rules and the papers behind the design
- `docs/DECISIONS.md` — decisions already made; do not relitigate them without a reason

## Rules

- Work directly on `main`. Commit and push every iteration. Never force-push.
- Keep the build green: run the checks before committing.
- User-facing copy in Polish, code and docs in English.
- No third-party API keys, no paid services, no LLM calls at runtime. Deterministic algorithms, public or bundled data.
- Prefer small, verifiable increments over big rewrites.
- Update `PLAN.md` and `docs/DECISIONS.md` when you change direction.

## Toolbox

Node 22 with npm, Python 3 with `python3 -m venv`, `git`, `gh`, `jq`, `ripgrep`. No display and no browser; a headless browser may be installed for tests, but the product must not depend on one.
