# PLAN

The backlog the loop executes, in order. One item per iteration unless an item is trivial.
Every item ends with something checkable — a command, a number, or a rendered screen.

**Next three:** compute carbon intensity · confirm the licence for energy-charts and put
its attribution in the footer · transcribe the Tauron and PGE 2026 tariffs.

## Where the project is

A running skeleton on real data, with two bundled years on one timeline. One page shows a
real PSE day (2026-12-13), lets you pick appliances, and places them on the cheapest
feasible window, with the saving against a typical evening schedule. The whole of 2025 is
bundled twice, slot for slot on the same 35 040 quarter-hours: 239 kB of day-ahead prices
and 309 kB of national load, each with a script that rebuilds it and one that checks it
against the live API. 42 tests pass with no install step.

```bash
npm test              # 42 tests, node --test
npm run dev           # http://localhost:5173
npm run verify:data   # re-fetch 9 days from PSE (4 price, 5 load), compare to the last decimal
```

What the 2025 prices say, and what the product is built on: the year averages
**441.87 zł/MWh**, ran from **−532.33** (19 June, 14:00) to **1 864.27** (2 June, 20:00),
and **1 414 quarter-hours were negative**, 94% of them between 09:00 and 17:00.

What the 2025 load says, and what the scale view will divide: the year averages
**18 074.65 MW**, ran from **10 463.96** (Easter Monday, 05:45) to **26 134.96** (24
November, 12:00), and the average evening 18:00–20:00 sits **5 529 MW** above the
02:00–04:00 trough.

## Phase 0 — research (done)

- [x] Record the competition rules, schedule and judging rubric — `docs/research/HACKHEROES.md` exists and quotes the rubric with points per criterion
- [x] Collect and read at least six current papers — `docs/research/ARXIV.md` lists 12, each with an arXiv ID checked against its abstract page
- [x] Record the data sources with endpoints and licences — `docs/research/DATA.md`
- [x] Choose one product and argue it — `docs/CONCEPT.md` exists, one project, with a five-minute demo script
- [x] Walking skeleton on a real day of PSE prices — `npm test` passes and `npm run dev` serves a page showing a real price curve, two appliances, and a computed saving

## Phase 1 — data

- [x] Fetch a full year of day-ahead prices into `src/data/prices-2025.csv` — `scripts/fetch-prices.mjs` writes 35 040 rows in 239 kB, `npm run verify:prices` re-fetches four days and matched 384 of 384 rows at 0.00 PLN/MWh, and the header carries the fetch instant
- [x] Fetch a full year of national load into `src/data/load-2025.csv` — `scripts/fetch-load.mjs` writes 35 040 rows in 309 kB on the price timeline (0 gaps), `npm run verify:load` matched 480 of 480 rows at 0.00 MW across the two clock-change days and both extremes, documented in `DATA.md`
- [ ] Compute carbon intensity for the year into `src/data/carbon-2025.csv` — generation mix times stated emission factors, values land in a plausible band (roughly 50–900 g CO₂/kWh), method written down next to the factors
- [ ] Confirm the licence for energy-charts data and record the attribution string in `DATA.md` and in the interface footer
- [ ] Transcribe 2026 tariffs for Tauron and PGE into `src/data/tariffs.json` — each entry carries its source URL and validity date, and a test asserts every tariff has an energy price, a distribution price and a fixed charge
- [x] A test that the bundled years are complete — `test/data.test.js`: both files start on the same instant with 35 040 slots, 365 local days each, 96 slots per day except 92 on 2025-03-30 and 100 on 2025-10-26, no gap between consecutive instants, no load jump a system could not make, and the extremes of both years pinned

## Phase 2 — the household

- [ ] Questionnaire to a year-long hourly profile — eight answers produce 35 040 values, and the annual total lands within 15% of the URE average for that household size
- [ ] Validate the generated profile against a known shape — a household with no heat pump peaks in the evening and is flat at night; a heat pump household has a winter/summer ratio above 2
- [ ] Import a meter export — a CSV of timestamped kWh is parsed in the browser, validated, and replaces the generated profile; malformed files produce a Polish error, not a stack trace

## Phase 3 — the audit

- [ ] Cost engine: a profile and a tariff give a yearly bill — one hand-computed example matches to the grosz, including fixed charges
- [ ] Audit across every bundled tariff and operator — the report ranks them and shows the gap against the current one
- [ ] Fairness view — for each tariff, who pays more than on the current one, so the report cannot recommend a tariff that hurts the household it is shown to
- [ ] Report screen — the ranked list, the headline sentence with a złoty figure, and the "przy niezmienionym zużyciu" label visible without scrolling

## Phase 4 — the plan

- [ ] Household forecast for tomorrow — a small model fitted offline on the bundled year, with its error reported on held-out days against a seasonal-naive baseline
- [ ] Constrained scheduler — deadlines and a shared fuse, with a test that runs all 365 bundled days and asserts zero deadline and zero capacity violations
- [ ] The złoty/CO₂ slider — moving it changes the plan, and both endpoints are explainable in one sentence each
- [ ] Explanation panel — every placement names the slot it beat and the difference
- [ ] Tomorrow view uses the real published curve when it exists and says so when it is a forecast

## Phase 5 — the submission

- [ ] Design pass — one screen that reads on a 390 px phone, checked by screenshot at 390 and 1100 px
- [ ] Scale view — N households times the measured peak reduction, using the real load curve
- [ ] Deploy to GitHub Pages at a public address and put the link in the README
- [ ] Record the five-minute demo following the script in `CONCEPT.md`
- [ ] Fill in the submission form: repository link, description, app link, and the ten-minute install note
- [ ] Read the rules once more for anything the submission is missing

## Open questions

- The rules contradict themselves on the registration date (28 December on the theme page,
  9 November 2025 in the rules). Not blocking, but confirm by email before the deadline.
- Whether energy-charts derived data may be redistributed. Blocks publishing a derived
  dataset, not the prototype.
- How the 2027 tariffs will look. Everything is dated so a January update is mechanical.
