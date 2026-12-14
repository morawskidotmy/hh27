# Przesuń Prąd

A planner for a Polish household's electricity bill. It replays a real year of
quarter-hour market prices through one home, says which tariff would have been cheapest,
and plans the washing machine, the dishwasher and the car into the hours that cost least.

Entry for **Hack Heroes 2026** (XI edition), theme *Power Up! Zaprogramuj energię jutra*.

## Why

The Polish day-ahead price moved between **424 and 2 079 zł/MWh** on 2026-12-13 — a factor
of 4.9 inside one day — and went negative on 2025-01-01. Dynamic price contracts have been
available to households since August 2024, but by the end of 2025 about **4 800** of some
15 million households had one. The signal exists; the tool to act on it does not.

The full argument is in [`docs/CONCEPT.md`](docs/CONCEPT.md).

## Run it

Nothing to install. Node 22 or newer.

```bash
npm run dev     # http://localhost:5173
```

## Test it

```bash
npm test        # node --test, 14 tests
```

There are no runtime dependencies, so a clean clone runs without `npm install`.

## What works today

A skeleton on one real day of PSE prices:

- the quarter-hour price curve for 2026-12-13, from the PSE `rce-pln` API;
- three flexible loads with their own windows, including an electric car available from
  17:00 until 07:00;
- a plan that puts each load in its cheapest feasible window, and the saving against a
  typical evening schedule;
- tests that check the chosen window against a brute-force search, that no load overruns
  its deadline, and that an overnight window wraps past midnight.

It is a skeleton: loads are placed independently, so the main fuse is not yet a constraint,
and only one day is bundled. `PLAN.md` is the order the rest happens in.

## Layout

```
index.html            the page
src/app.js            rendering and state
src/lib/prices.js     price series, window cost, cheapest window
src/lib/schedule.js   appliances, windows, the day plan
src/lib/format.js     Polish number formatting
src/data/             bundled datasets, with provenance in each file
scripts/serve.mjs     static file server for development
test/                 node:test suites
docs/CONCEPT.md       the product, the user, the demo
docs/DECISIONS.md     decisions already made, with reasons
PLAN.md               the backlog
docs/research/        competition rules, papers, data sources
```

## Data

All public, all keyless, all bundled so the app runs offline. Endpoints, sample values and
licence notes are in [`docs/research/DATA.md`](docs/research/DATA.md).

- **Prices and load**: PSE, the Polish transmission operator, at 15-minute resolution.
- **Generation mix**: energy-charts.info (Fraunhofer ISE), 15-minute, for a carbon-intensity
  estimate.
- **Tariff prices**: sellers' lists approved by URE, transcribed with their decision dates.

No API keys, no paid services, no LLM calls, no personal data leaving the browser.

## Licence

See [`LICENSE`](LICENSE).
