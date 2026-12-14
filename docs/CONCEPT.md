# CONCEPT — Przesuń Prąd

**A planner that replays a real year of Polish quarter-hour prices through one household
and answers two questions: which tariff should this house be on, and when should it run
the washing machine, the dishwasher and the car.**

Status: researched, argued, and reduced to a running skeleton. This document is the
contract for the build; `PLAN.md` is the order it happens in.

---

## 1. The problem

Electricity in Poland is no longer a single price. Since 24 August 2024 every seller
serving more than 200 000 customers must offer households a contract whose price follows
the exchange, and the exchange moves a lot: on 2026-12-13 the Polish day-ahead price ran
from **424 to 2 079 zł/MWh** inside one day, a factor of 4.9, and on 2025-01-01 it went
**negative** (−282 zł/MWh). The average household paid **0.9198 zł/kWh** in 2025, about
11% more than in 2024.

That price signal is worth money. Almost nobody uses it: by the end of 2025 roughly
**4 800 households** in a country of some 15 million had a dynamic contract, and 73% of
those were prosumers with panels. The regulator's own description of the offer is that it
suits customers who follow the exchange and can move their consumption.

Two gaps follow, and they are the product:

1. **Choosing.** A household can pick G11, G12, G12w, G13, or a dynamic contract, from one
   of five distribution operators, each with its own network charges. Which one is cheaper
   depends on that household's own hourly shape. Nobody computes this, because it needs a
   year of quarter-hour prices and a model of the house.
2. **Acting.** Even on the right tariff, the saving only appears if loads move. A 96-value
   price series that changes every afternoon is not a decision a person can make while
   loading a dishwasher.

The cost of both gaps is paid monthly, by people who mostly cannot afford it. Energy
poverty is one of the competition's own listed areas.

## 2. The user

Three concrete Polish households. The first two are the product; the third is how it
spreads.

- **The flat in a block, family of four.** About 2 900 kWh a year — the generator's figure
  for this household — flat G11, no panels, no car. Washing machine and dishwasher. The bill
  is a fixed annoyance and they have never compared tariffs. *What they need:* one number —
  how much a year they are leaving on the table — and a schedule that requires no new
  hardware.
- **The house with a heat pump and a roof.** About 7 700 kWh, 6 kWp of panels on
  net-billing, an electric car arriving next year. Already interested, already confused by
  the deposit, the hourly versus monthly settlement, and the evening peak that eats the
  benefit. *What they need:* when to charge, when to preheat, and whether the dynamic
  contract is worth the risk.
- **The classroom.** A teacher who wants a live example for a physics or IT lesson, and a
  student who wants to see a real price curve instead of a diagram. *What they need:* a
  simulator that is honest and needs no setup.

## 3. What the product does

Five screens, one page, no account.

1. **Profil domu** — eight questions: how many people, flat or house, how it is heated,
   panel power, car, which appliances run. The answers build an hourly consumption profile
   for a year. A meter export can replace the questionnaire: the file is parsed in the
   browser and never uploaded.
2. **Raport roku** — replays twelve months of real PSE quarter-hour prices through that
   profile under every tariff and every distribution operator, and ranks them. The headline
   is one sentence with a number: *"Na G12w z przesunięciem prania i zmywarki zapłacisz
   o 1 240 zł mniej niż dziś."* Every figure is labelled as computed at unchanged
   consumption, because changing the tariff changes behaviour.
3. **Plan na jutro** — takes the published day-ahead curve (or, before the afternoon, a forecast of
   it fitted on the last fortnight, with the error it scores printed beside the figure), the
   household's own forecast for tomorrow, and the loads with their deadlines, and places them *on the
   tariff the year plan leaves cheapest*: the exchange plus the network charge of the hour, which on a zone
   tariff is the tariff's own step and on G14dynamic is the class PSE published for
   tomorrow. A single slider trades złoty against CO₂; the plan re-solves as it moves.
4. **Dlaczego** — for each placement, the alternative it beat and by how much. No black box:
   the same page can be read out loud in a demo.
5. **Skala** — what a thousand, or a hundred thousand, households doing this removes from
   the national evening peak, using the real load curve.

## 4. The five-minute demo

| Time | What happens |
| --- | --- |
| 0:00 | The problem in one chart: today's Polish price curve, 424 to 2 079 zł/MWh, and the sentence that 4 800 households out of 15 million act on it. |
| 0:30 | Eight questions about a family of four in a house with a heat pump, an electric car and no panels. Three seconds. |
| 1:15 | The year report: the current bill, five alternatives, the gap. One tariff wins by a number large enough to be worth a phone call to the seller. |
| 2:15 | Tomorrow's plan on the tariff the year plan leaves cheapest, priced on the real published curve and tomorrow's compass: the wash where that tariff is cheapest, the car overnight, the total before and after. |
| 3:00 | The slider moves toward CO₂: the plan changes, the cost rises a little, the carbon falls a lot. The trade-off is visible, not asserted. |
| 3:40 | "Dlaczego": the price at 19:00 against the price at 06:00, and what the fuse allows. |
| 4:15 | The scale view: this many households, this many megawatts off the evening peak. |
| 4:30 | How it is built: two real Polish datasets, a model fitted offline, an optimiser, no keys, no server, works offline. |

The script, with the figure each beat shows on the bundled data, is `docs/DEMO.md`;
`npm run demo` performs the same beats in a headless browser and fails if a figure
has moved. The demo household has no panels on purpose: with 6 kWp the tariff
switch is 105 zł instead of 473, because the roof already covers the day, and the
plan is where the money is. The script keeps that answer for the questions.

## 5. Why it can win

Measured against the published rubric (`docs/research/HACKHEROES.md`, section 6):

- **Social usefulness, 1–5.** The beneficiary is a named household with a bill, not a
  system. The saving is in złoty per year. The same tool serves the people the competition
  lists under *energy affordable for everyone*.
- **The idea, 1–5.** Not a consumption dashboard. The counterfactual — replaying a real
  year of market prices through one specific house under every tariff — is the part nobody
  ships, and it is only possible because the price history is public.
- **Aesthetics, 1–3.** One price curve with the loads sitting on it. The whole product fits
  on a phone screen without scrolling past the point.
- **Speed, 1–3.** No framework, no build step, no dependencies, no network after load. The
  year replay is a loop over 35 040 numbers and finishes in milliseconds.
- **Technology bonus, 0–2.** A forecasting model fitted on real PSE data, a constrained
  optimiser, and two quarter-hour Polish datasets. The bonus list names AI and big data;
  both are load-bearing here rather than decorative.

The competition's previous edition went to communication tools with a clear human story.
This is the same shape: one person, one bill, one afternoon.

## 6. What is actually new

- **The audit is counterfactual and complete.** Every tariff, every operator, on the
  household's own shape, over a real year of quarter-hour prices. The usual Polish
  calculator takes an annual kWh figure and multiplies by a rate; that cannot see the
  shape, which is the whole point of a dynamic tariff.
- **Deadlines and the fuse are hard constraints.** Advice that ignores them is not advice.
  "Run it at 3 a.m." is free to give and often impossible to follow, and if everyone
  follows it the peak simply moves.
- **The carbon number is honest.** It is derived from the real generation mix with stated
  factors, presented as an estimate, and the interface says that enough shifting moves the
  signal. The literature (arXiv:2504.07248) is the reason for that caution.
- **It runs with nothing.** No account, no server, no key, no install. A student can open
  it in a classroom with no network and it still works.

## 7. Stack and data

**Stack.** Vanilla ES modules, no runtime dependencies, no bundler. Node 22 runs the tests
(`node --test`) and a 40-line static file server for development. Charts are hand-drawn SVG.
Hosting is static files, so GitHub Pages is enough. The reasoning is in
`docs/DECISIONS.md`; the short version is that the rubric scores speed, the rules give a
ten-minute install budget, and zero dependencies makes both trivial.

**Data**, all public and keyless, all bundled as snapshots so the product works offline
(details and endpoints in `docs/research/DATA.md`):

| Dataset | Source | Resolution | Use |
| --- | --- | --- | --- |
| Day-ahead price, 2025 → today | PSE `rce-pln` | 15 min | The year audit and tomorrow's plan |
| National load | PSE `kse-load` | 15 min | The scale view, peak reduction |
| Generation mix, Poland | energy-charts.info | 15 min | Carbon-intensity estimate |
| Tariff price lists 2026 | Sellers, approved by URE | per tariff | The audit |
| Average household price | URE | annual | Sanity check on the profile |

## 8. Six-week scope

The competition stage is 1 December 2026 – 31 January 2027. Seven working weeks if the
first is research; six if the last is submission.

| Week | Outcome |
| --- | --- |
| 1 (now) | Research, concept, plan, and a skeleton that shows a real day and a real saving. |
| 2 | Data pipeline: fetch, verify and bundle a year of prices, load and mix. Tariff tables for two operators. |
| 3 | Profile engine: questionnaire to hourly year, validated against the URE average bill. |
| 4 | Year audit across all tariffs, with the fairness view. Tests on hand-computed bills. |
| 5 | Forecast plus the constrained scheduler: deadlines, the fuse, the złoty/CO₂ slider. |
| 6 | Design pass, mobile, accessibility, the scale view, and the demo script. |
| 7 | Deploy to a public address, record the five-minute demo, fill in the submission form. |

## 9. Risks

| Risk | What it would cost | Mitigation |
| --- | --- | --- |
| Tariff prices change on 1 January 2027 | Every złoty figure in the report | Tariff tables are dated JSON with a source link; the interface prints the validity date; the refresh script is one command. |
| A generated profile is not a real house | Credibility, and the whole audit rests on it | Label it as an estimate, allow a meter CSV, and check the annual total against the URE average for the household size. |
| Carbon intensity is an estimate | An overstated green claim | State the method and the factors in the interface; never lead with CO₂; quote the literature's caveat. |
| Five operators is a lot of transcription | Slipped week | Two operators first (the two largest), the rest behind the same data shape. |
| The demo depends on today's prices being interesting | A flat day looks like nothing works | The year report is the primary demo and does not depend on today; a flat day is itself a finding. |
| Claims that look like financial advice | Credibility with a jury of experts | Every number shows its assumption; the tool compares, it does not recommend a contract. |

## 10. Out of scope

Deliberately not built, so the six weeks stay honest:

- Controlling real devices. No IoT, no integrations, no hardware.
- Battery dispatch, selling energy, balancing markets.
- User accounts, a database, a server-side component.
- Any LLM call, any API key, any paid service at runtime.
- Investment advice such as sizing a PV installation, beyond a simple what-if.
- Carbon *certificates* or guarantees of origin. The CO₂ figure is an operational estimate.

## 11. Done means

- A clean clone runs the tests and the app with no install step.
- The year audit reproduces a hand-computed bill for a known profile to within a few percent.
- The scheduler never breaks a deadline or the fuse, proved by tests over the bundled year.
- Every screen is readable on a 390 px phone and the copy is Polish.
- The public address loads in under a second on a cold cache.
