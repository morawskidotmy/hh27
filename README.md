# Przesuń Prąd

A planner for a Polish household's electricity bill. It replays a real year of
quarter-hour market prices through one home, says which tariff would have been cheapest,
and plans the washing machine, the dishwasher and the car into the hours that cost least.

Entry for **Hack Heroes 2026** (XI edition), theme *Power Up! Zaprogramuj energię jutra*.

**Live:** <https://morawskidotmy.github.io/hh27/> — the same files, served by GitHub Pages.

The submission text, the rubric mapping and the checklist against the competition rules are in
[`docs/SUBMISSION.md`](docs/SUBMISSION.md). The five-minute demo is written down in
[`docs/DEMO.md`](docs/DEMO.md) — the beats, the clicks, the figure each beat shows and the sentence
to say — and `npm run demo` performs the same beats in a headless browser to check the numbers still
hold.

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
npm test        # node --test, 314 tests, a few seconds
npm run audit   # the default flat of four under every bundled tariff
npm run audit -- --people 4 --building house --heating heatPump --hot-water heatPump
npm run plan    # a year of cycles placed under a deadline and the household's fuse
npm run plan -- --building house --heating heatPump --hot-water heatPump --car ev
npm run plan -- --meter src/data/meter-sample.csv   # the plan against the household's own hours
npm run forecast  # the forecast's windows, searched on the real load year, and its error
npm run tomorrow  # the curve PSE published for tomorrow, read as the plan card reads it
npm run audit -- --meter src/data/meter-sample.csv   # the same report off a meter export
npm run demo    # rehearse the five-minute demo in a headless browser, figure by figure
```

There are no runtime dependencies, so a clean clone runs without `npm install`. `npm run
demo` is the one check that wants a browser: it performs the beats of
[`docs/DEMO.md`](docs/DEMO.md) and fails if a figure has moved, and `npm test` skips it
when Playwright is not installed.

## Refresh the data

The app reads only the files in `src/data/`. They are snapshots, and five commands
regenerate and check them:

```bash
npm run fetch:prices -- --year 2025   # a year of PSE prices, about 90 seconds
npm run fetch:load -- --year 2025     # a year of national load, the same shape
npm run fetch:carbon -- --year 2025   # a year of grid carbon intensity, one request
npm run fetch:day -- --date 2026-12-13  # one day of prices, compass classes and carbon
npm run fetch:compass -- --year 2025     # the compass year, 365 requests, about two minutes
npm run verify:data                   # re-fetch 9 days and compare to the last decimal
```

`verify:data` needs the network and is not part of `npm test`; the test suite pins the
same numbers offline.

## What works today

Eight questions about a household, a year of quarter-hours built from them, and a report that
prices that year under every tariff of the operator the household is on:

- **the year report**, and it is the first thing on the page: one sentence with a złoty figure —
  *"Na G12w zapłacisz o 118,32 zł mniej niż dziś na G11, przy niezmienionym zużyciu"* — then the
  current bill, the cheapest one, the difference and the metered year, then every tariff ranked
  with the zone split, then the CO₂ estimate with its method one tap away. Under the sentence sits
  the house it describes — `4 osoby · mieszkanie · ciepło systemowe · płyta elektryczna · pralka i
  zmywarka` — so the figure explains itself on a phone, where the report comes first and the
  questions after it; the questions sit in a column beside it at 980 px and wider, and either way
  a changed answer moves a number that is already on screen — 67 ms per answer, because
  `src/lib/calendar.js` answers the local calendar once per timeline instead of once per slot, and
  14 ms of it is the background forecast the fuse needs. On a phone the form carries that number
  on a strip pinned to its top, so an answer changed at the bottom of a 1 660 px questionnaire
  still moves a visible figure;
- **the dynamic contract, priced off the real year**: TAURON's cennik is RDN Fixing I plus
  8,42 gr/kWh netto, which is the seller's published 0,1097 zł/kWh brutto once excise and VAT
  are counted — a reconciliation the tests pin to the grosz. At unchanged habits it costs the
  flat of four **3 624,64 zł** against its G11's 3 336,44: **288,20 zł more**, because its
  kilowatt-hours would buy at 494,16 zł/MWh while the year averaged 441,87. That gap is the
  number load shifting has to win back, and the report states it instead of hiding it. The
  `<details>` under the table carries the markup, the household's own average price, the share
  of its kWh taken at negative exchange prices, the reason hourly settlement moves nothing on
  an hourly profile;
- **the same cennik on a network that follows the grid**: TAURON's G14dynamic group replaces the
  clock with PSE's *Energetyczny kompas* — four classes, 0,0224 zł/kWh when the system has spare
  power and 2,3756 when it demands a reduction — and `src/data/compass-2025.csv` bundles the class
  of all 35 040 quarter-hours of 2025. On it the flat of four pays **3 176,39 zł**, **160,05 zł**
  less than on G11 and 41,73 zł less than on G12w, because **76% of its kWh land in S2** at
  0,0893 zł/kWh against G11's flat 0,2464. The row is in the table, the `<details>` prints the
  four rates, where the household's own kilowatt-hours landed, what the network costs there and
  the conditions — a remote-read meter and a class that can cost 2,3756 zł/kWh. The fairness
  panel keeps it honest: 7 of 8 households pay less and the five-person heat-pump house with
  6 kWp pays **152,23 zł more**;
- **the fairness view**: the same tariffs priced for eight representative households, so the
  report says who a recommendation would hurt. On the 2026 TAURON table G12w is dearer for
  nobody in the panel, while G12 costs one household 15,40 zł more — a five-person flat that
  cooks on gas — and the report names it. The dynamic contract is dearer for all eight at
  unchanged consumption, from 114,95 zł to 1 685,61 zł, while the same cennik on G14dynamic is
  cheaper for seven of them;
- **tomorrow's price before PSE has published it, with the error printed beside it**:
  `src/lib/priceforecast.js` forecasts the curve additively — the mean deviation from the day's own
  mean per quarter-hour over the last 14 days of the same type, plus their mean level, plus 0,3 of
  yesterday's surprise — and `src/app.js` reads it whenever tomorrow's curve is not out yet, from one
  range request for the last fortnight (115 kB). On 351 held-out days of 2025 it scores **86,6 zł/MWh,
  19,5% of the day's price**, against the seasonal naive's **119,0 (26,9%)**; the plan built on it and
  settled on the published curve costs **0,03 zł a day** more than the plan the published curve would
  have produced, because the scheduler needs the shape of the day and the shape is the part that is
  right. The card says all of that in one amber line rather than showing a December sample as if it
  were tomorrow, and falls back to that sample when the history is missing too. `npm run
  price-forecast` prints the grid the two constants were searched on;
- **the plan, under a deadline and a fuse**: `src/lib/schedule.js` places each cycle inside its
  window — the wash finishes by 23:00, the car is full by 07:00 — and never lets the household
  plus its background draw more than the connection allows, 5,75 kW for a flat and 11 kW for a
  house or a car. The search is exact, checked against a brute force over every combination of
  starts on the bundled day at four fuse sizes. A year of it is solved a day at a time:
  **365 days, zero deadlines missed, zero quarters above the fuse**, in 21 ms. The page shows
  tomorrow's plan on the tariff the year plan leaves cheapest, with the fuse it has to respect;
  `npm run plan` prints the year;
- **tomorrow's price, read live, and the label that says which side is a forecast**:
  `src/lib/tomorrow.js` asks PSE for the day-ahead curve it published for the next local date —
  the endpoint answers a browser directly, so there is no key, no proxy and no server. On
  2026-12-14 the card read 96 quarter-hours from 491,64 to 1 839,51 zł/MWh, mean 1 017,16, fetched
  at 17:11, and headed itself **Plan na jutro**. Under the heading it opens on three facts and no
  paragraph: the tariff the plan is on, the window where that tariff charges more today in amber
  (`Sieć droższa od 06:00 do 18:00: 0,3881 zł/kWh (S3) zamiast 0,0893`), and one line that says the
  curve is PSE's, when it was fetched, and that the household's side is a model. The request is
  deferred 300 ms, aborted after 6 s, and every failure — not published yet, no network, an
  incomplete day — leaves the bundled day on screen with one Polish sentence naming which
  happened. A day that changes the clocks is no longer one of those failures: it is 92 or 100
  quarter-hours instead of 96, and `src/lib/dayclock.js` reads the hour labels, the chart's grid,
  the wash's 06:00 and the car's 07:00 from the day's own start instant, so the card plans it like
  any other day and the stat strip says `z 92 kwadransów`. Carbon stays on the bundled day, since
  energy-charts refuses cross-origin reads and tomorrow has no measured mix: the emission stat,
  curve, column, row and slider are absent there and one sentence says why, with one button to
  switch between the two days. `npm run tomorrow` reads the same day from the terminal;
- **the day planned on the tariff, not on the exchange**: the exchange is a price no household
  pays, so the card's plan used to send a G12w house to the noon hour its own tariff charges as
  its peak, and it could not see a compass class at all. `src/lib/daytariff.js` prices the day
  with the same `marginalPricesFor` the year plan minimises — the seller's zone price, the
  operator's network charge of the same zone, the levies and the excise — on the offer the report
  marks cheapest. On tomorrow's published data the flat of four's card is therefore priced on
  Ceny Dynamiczne · sieć G14dynamic: the curve steps where PSE's compass moves the network from
  0,0893 to 0,3881 zł/kWh (S3 06:00–18:00 on 15 December), and the card names that window. A PGE
  household on G12w sees its own two rates instead of the market, and the wash moves to the
  13:00–15:00 off-peak for **0,95 zł of the day's 2,01 zł**. The compass for the day comes from
  PSE's `pdgsz` endpoint, which answers a browser like the price does; the bundled day carries
  its own classes so the offline sample still prices it, and a day whose compass is missing falls
  back to the exchange price with one sentence saying so. `npm run tomorrow -- --tariff
  tauron-g12w` prints any of the five offers;
- **the day planned on the roof, for a household that has one**: `src/lib/roofday.js` prices a
  flexible kilowatt-hour with the panels in it — the model's own surplus for the plan's month and
  day type (production less the background's draw), and a quarter-hour the roof fills counted as
  free — so the card's curve, its stats and its `why` rows all follow the sun. The money is
  computed on the placements, where two cycles in one sunny quarter-hour share the surplus instead
  of spending it twice, so the saving is what the household keeps. The flat of four with 6 kWp on
  G11, whose card used to read *przesuwanie nic nie zmienia*, moves its wash and dishwasher from
  19:00/20:00 to 11:00 for **1,50 → 0,89 zł** a day, and a green line above the chart names the
  window (`Dach daje 1,59 kWh nadwyżki między 09:00 a 15:00`); a roof that only covers what the
  house draws says so instead. `npm run tomorrow -- --pv 6` prints the same card from the terminal;
- **a full year of real prices**, 2025 as 35 040 quarter-hours in 239 kB: minimum
  −532.33 zł/MWh on 19 June at 14:00, maximum 1 864.27 on 2 June at 20:00, and 1 414
  negative slots. Every one of the 384 rows re-checked against PSE matched exactly;
- **a full year of national load** on the same 35 040 quarter-hours, 309 kB: minimum
  10 463.96 MW on Easter Monday at 05:45, maximum 26 134.96 MW on 24 November at 12:00,
  and an average evening 5 529 MW above the small hours — the gap the scale view divides.
  Every one of the 480 rows re-checked against PSE matched to 0.00 MW;
- **a full year of grid carbon intensity** on the same timeline, 242 kB: mean 656 g CO₂eq
  per kWh, from 295 at noon on 30 June to 905 on an evening in January. The fuel factors,
  the formula and every series deliberately left out are written into the file's header, so
  the number carries its own derivation;
- **what the plan is worth**: on the dynamic contract the flat of four's 380 kWh of washing and
  dishwashing cost 731,94 zł at the usual evening times and 526,87 zł placed by the scheduler —
  **205,07 zł a year, 71%** of the 288,20 zł the dynamic contract adds at unchanged habits, so it
  stays 83,13 zł dearer than G11 while G12w is 118,32 zł cheaper. The heat-pump house with a car
  moves 2 540 kWh, saves **979,01 zł** on G12w and **949,95 zł** on the dynamic contract (91% of
  its premium), and stops the usual evening from breaking its own 11 kW connection in 6
  quarter-hours of the year. On a flat tariff the plan is worth nothing, which is the point — and
  every tariff in the table is planned on its own marginal price, so G12w's row is worth
  **156,65 zł** against the 57,08 the exchange-priced plan was worth there: the exchange is
  cheapest at noon on many days, and G12w charges a workday noon at its peak rate;
- **the złoty/CO₂ slider, and the honest answer it gives**: the scheduler takes a second
  objective — a shadow price for a kilogram of CO₂, `price + carbonPrice × intensity`, searched
  exactly like the money alone — and the day card runs it from 0 to 8,83 zł/kg on the bundled
  day. On 2026-12-13 the plan does not move at any price: the cheapest quarter-hour (00:00,
  424,21 zł/MWh) is also the cleanest (617 g CO₂eq/kWh), so the sentence under the slider says
  there is nothing to sell. Over 2025 the same slider is worth **6,3 kg for 4,92 zł a year**,
  because the money-first plan already captures 91% of the carbon a plan can save. The two
  extremes differ on 344 of 365 days at quarter-hour resolution — 2025-01-01 is cheapest at
  10:00 and cleanest at 19:30 — and the plan still barely moves, because a cycle needs two
  hours and the hours it can take are mostly cheap and clean together;
- **the explanation under the plan, and it is a number a reader can check**: `src/lib/explain.js`
  gives one card per appliance — the price at the chosen quarter-hour against the household's
  usual one (**463** against **1 323 zł/MWh** for the wash at 06:00 against 19:00), what the
  cycle costs at each (0,45 against 1,21 zł) and what it emits (0,63 against 0,69 kg), then the
  cheapest *other* start that fits the connection, 06:15, **0,02 zł** dearer. With a car in the
  answers the row changes shape: 06:00 is the cheapest hour in the wash's window and the plan
  does not use it, because the car is charging there and the wash on top would draw **11,75 kW**
  on an 11 kW connection — so the row names the car and prices the detour at 0,02 zł. The rows
  add up to the plan's saving to the grosz, and the alternative is chosen on the same objective
  the search minimised, so a slider that buys grams with grosze is described as exactly that;
- **the forecast the fuse is checked against, with its error**: the plan adds its cycles to a
  background, and that background used to be the year's mean day — a December Sunday checked
  against a July average. `src/lib/forecast.js` forecasts it instead: the mean quarter-hour shape
  of the last two weeks of the same day type (a workday, a Saturday, a Sunday or a holiday), times
  a level from a line through the last week's deseasonalised totals. The flat of four's background
  for 13 December is **8,31 kWh** with a 0,57 kW peak at 19:00; the heat-pump house's is 29,29 kWh.
  With a meter export the same forecast is fitted on the household's own background, and the error
  it prints is the household's: **7,2%** on the sample against the baseline's 6,3%.
  The card prints the error the model was measured at next to a seasonal-naive baseline's — 0,4%
  against 1,5% for the flat, 2,3% against 5,0% for the house — and says why the baseline wins most
  days on a year that repeats weekly. The method is validated on the only real quarter-hour year in
  the package, PSE's national demand: **3,1% against 4,6%** over 351 held-out days, winning 213.
  `npm run forecast` prints the 3×3 grid the two windows were chosen from;
- **the scale view**: the same plan repeated across the country, on the real national load curve.
  A hundred thousand flats of four take **203 MW** off the grid at 20:00, when the wash and the
  dishwasher overlap, against the **20 221 MW** the country draws at that time of day on average —
  **1,0%** — and move **34,4 GWh** out of the 17:00–21:00 window in a year, 344 kWh each. With an
  electric car in the answers the same hundred thousand households take **923 MW**, **4,6%**. The
  card also reports what it does *not* do: the record evening of 2025 peaked at 17:00
  (25 211 MW), before these households draw anything, and stays untouched. Three counts — a
  thousand, ten thousand, a hundred thousand — and the note that this is a simulation, because a
  shift that large would move the night's price and carbon too;
- **the household's own meter, instead of the model**: `src/lib/meter.js` reads a CSV export —
  15, 30 or 60 minutes, kWh per interval, average kW, Wh or a cumulative register, a decimal
  comma, `2026-11-02 13:45` or `02.11.2026 13:45`, a separate date and time column — into the same
  35 040 quarter-hours, in the browser, without uploading anything. Each measured day is placed on
  the same weekday at the nearest day of the year, so a full year is reproduced slot for slot; a
  shorter file keeps its own daily shape and borrows the model's season, normalised to what the
  meter measured. The 90-day sample export the page offers (`npm run sample:meter` rebuilds it)
  moves the flat of four from 2 880 to 2 787 kWh and its G12w saving from 118,32 to **122,71 zł**,
  because the household in the file already washes in the morning. The file also gives the plan its
  background: `backgroundYear` takes the cycles the plan moves out of the measured year at the hours
  the meter shows them — the sample's wash at 07:00, its dishwasher at 20:00 — and never below the
  quietest quarter-hour of the day, so the fuse is checked against the house that was measured. Those
  hours are also the arm every saving is measured against, so on the sample the plan is worth
  **161,45 zł** of the dynamic contract's 219,14 zł premium rather than 205,07 zł, which was the same
  cycles at the model's evening. A
  file that cannot be read is
  one Polish sentence naming the line or the day count — 28 days is the floor — and the report
  keeps the model it had;
- **eight answers become a year of quarter-hours**: `src/lib/profile.js` builds the 35 040
  values `billFor` takes from the questionnaire — people, flat or house, how it heats and
  heats water, whether it cooks on electricity, which appliances run, the car and the panels
  — out of component budgets rather than one round number (a fridge at 0.77 kWh a day, 30
  litres of hot water a person a day, 85 kWh of heat per m² at a heat pump's SCOP of 3.2).
  The year lands within 15% of GUS's 2024 survey for every size from one to five persons, in
  a flat and in a house, peaks at 20:00 without a heat pump, and runs 2.8× heavier in winter
  with one;
- **the 2026 household tariffs**, transcribed from the URE decisions of 17 December 2025 for
  TAURON and PGE, groups G11, G12 and G12w, with every zone schedule and every levy. The
  engine turns a year of quarter-hours into an itemised bill — energy, network, three levies,
  excise, standing charge, capacity charge, abonament, then VAT — and reproduces three
  published annual bills to the grosz. `npm run audit` prints the ranked result for the
  household the answers describe, with the gap against its own G11: 118,32 zł a year for the
  flat of four on TAURON G12w, 449,41 zł for the house with a heat pump;
- tests that check the chosen window against a brute-force search, that no load overruns
  its deadline, that an overnight window wraps past midnight, that the bundled years have
  every quarter-hour of every local day including the two the clock changes, that the
  carbon year agrees with an independent published estimate to within 20%, that every zone
  boundary is where the tariff says it is in Polish local time, and that the fast calendar
  agrees with the readable date functions on all 35 040 slots of 2025.

It is a working calculator with no gap left in the tariff table: the dynamic contract is priced
twice, on the household's current distribution group and on G14dynamic, whose zones are PSE's
Energetyczny kompas bundled as a fourth year. The plan card no longer shows one fixed day:
it reads the curve PSE published for tomorrow and says which of its two sides is a forecast, fits a
price forecast from the last fortnight when PSE has not published yet, and falls back to the bundled
day when there is no network at all. Nor does it plan on the exchange any more: the day
is priced on the tariff the year plan leaves cheapest once each offer follows its own plan, which for
most households is the compass one, so the classes PSE publishes for tomorrow are part of the card.
The consumption year is no longer one of the gaps:
a household can upload its own export and the report is priced on it, the day's background is a
forecast rather than a mean day, and with an export that background is the household's own year with
the plan's cycles taken out where the meter shows them — so the fuse, the forecast's error and the
year plan's peak are the house that was measured, not the one the answers imply.

## Layout

```
index.html            the page
src/app.js            rendering and state
src/lib/series.js     the bundled years: the dense CSV codec and the slot timeline
src/lib/prices.js     price series, window cost, cheapest window
src/lib/load.js       the national load year, same codec under its own column
src/lib/carbon.js     the fuel factors, the method, and one quarter-hour's intensity
src/lib/compass.js    PSE's Energetyczny Kompas: the four classes and a year of them
src/lib/schedule.js   cycles, windows, the fuse, and an exact constrained search
src/lib/tradeoff.js   the złoty/CO₂ shadow price, the slider, and the sentence under it
src/lib/explain.js    why each appliance stands where the plan puts it, and what it beat
src/lib/forecast.js   the background's shape, level and trend, scored against a naive baseline
src/lib/tomorrow.js   the day on the card: PSE's published curve and compass, the history a
                      forecast is fitted on, and which side of the card is a forecast
src/lib/priceforecast.js  tomorrow's price before PSE publishes it: shape per day type, level,
                      yesterday's surprise, and the backtest that scores all three
src/lib/daytariff.js  the day priced on the tariff the year plan leaves cheapest, and the sentence saying which
src/lib/dayclock.js   the card day's own clock: hour labels, windows and 92/100-slot days
src/lib/roofday.js    the roof on the day card: the day's spare energy, the price it makes a
                      flexible kilowatt-hour, and the bill computed on what is bought
src/lib/plan-year.js  365 days of cycles at the usual times and at the planned ones, and the
                      background the fuse is checked against — the model's, or the meter's own
src/lib/scale.js      the same plan in a thousand households, on the national load curve
src/lib/profile.js    the eight questions, and a year of quarter-hours from them
src/lib/meter.js      a household's own CSV export, read into the same year
src/lib/calendar.js   the local calendar of a timeline, once, for every slot
src/lib/tariff.js     zones, holidays, and a year of quarter-hours as a bill
src/lib/audit.js      the ranking, the headline sentence, the fairness panel, the CO₂ figure
src/lib/holidays.js   the statutory non-working days, computed from Easter
src/lib/warsaw.js     Polish wall clock: the EU summer-time rule, local dates
src/lib/format.js     Polish number formatting
src/data/             bundled datasets, with provenance in each file
scripts/serve.mjs     static file server for development
scripts/audit.mjs     the questionnaire as flags, the generated year, and every tariff's bill
scripts/plan.mjs      the same household, a year of planning, and what it is worth
scripts/fit-forecast.mjs  the forecast's two windows, searched on the real load year
scripts/price-forecast.mjs  the price forecast's window and weight, and what a wrong one costs the plan
scripts/lib/          the PSE fetch, the dense year and the spot check, shared by both datasets;
                      the energy-charts mix, one year per request
scripts/fetch-prices.mjs   rebuild a year of prices from PSE
scripts/fetch-load.mjs     rebuild a year of national load from PSE
scripts/fetch-carbon.mjs   derive a year of carbon intensity from the generation mix
scripts/fetch-day.mjs      rebuild the bundled day: PSE prices and its carbon intensity
scripts/fetch-compass.mjs  rebuild the compass year: the settled class of every hour
scripts/tomorrow.mjs       read tomorrow's published curve the way the plan card reads it
scripts/make-meter-sample.mjs  rebuild the synthetic export the page offers to try
scripts/demo.mjs           rehearse the five-minute demo in a headless browser
scripts/lib/demo.mjs       the demo's beats, figures and browser walk
scripts/verify-prices.mjs  check the bundled prices against the live API
scripts/verify-load.mjs    check the bundled load against the live API
test/                 node:test suites
docs/CONCEPT.md       the product, the user, the demo
docs/DEMO.md          the five-minute demo: beats, clicks, figures, sentences
docs/DECISIONS.md     decisions already made, with reasons
PLAN.md               the backlog
docs/research/        competition rules, papers, data sources
```

## Data

All public, all keyless, all bundled so the app runs offline. Endpoints, sample values and
licence notes are in [`docs/research/DATA.md`](docs/research/DATA.md).

- **Prices and load**: PSE, the Polish transmission operator, at 15-minute resolution.
- **Generation mix**: energy-charts.info (Fraunhofer ISE), 15-minute, CC BY 4.0 — the
  source of the carbon-intensity estimate for the bundled year and for the bundled day,
  credited in the page footer.
- **Tariff prices**: the 2026 tariffs approved by URE for TAURON and PGE, transcribed into
  `src/data/tariffs.json` with each decision number and source document, plus TAURON's dynamic
  cennik (the RDN Fixing I index and the seller's addition) and the operator's G14dynamic
  classes. The rates, the zone hours and the caveats are in
  [`docs/research/DATA.md`](docs/research/DATA.md) §4.
- **Energetyczny kompas**: PSE `pdgsz`, hourly, bundled as the class of every quarter-hour of 2025
  — the zone schedule G14dynamic is billed on, with the settled value of each hour kept. Source,
  class shares and the fetch script are in
  [`docs/research/DATA.md`](docs/research/DATA.md) §5.

No API keys, no paid services, no LLM calls, no personal data leaving the browser.

## Licence

See [`LICENSE`](LICENSE).
