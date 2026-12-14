# PLAN

The backlog the loop executes, in order. One item per iteration unless an item is trivial.
Every item ends with something checkable — a command, a number, or a rendered screen.

**Next three:** the metered plan's flexible energy (the cycles laid on a measured background are still
`flexibleLoads(answers)`, so a household that washes twice as often as the model says moves 380 kWh of
a measured 520) · the roof's free allowance in the search (a slot is discounted by the share of the
wash's peak the surplus covers, so two cycles in one sunny quarter-hour are both treated as free while
the bill nets it; the placements can be a few grosze off) · the day card's sparkline hour marks at the
day's own quarter-hours (five fixed labels sit under bars that are the day's own length, so on a 92- or
100-slot day a mark is up to 3% of the width from its slot). Then the human work: record the five-minute
demo from `docs/DEMO.md`, register the team by 28 December and fill the submission form.

**Running the browser here.** Chromium and Firefox in this container cannot load their shared
libraries (`libnspr4`, `libnss3`, `libgbm`, `libgtk-3`, …) and there is no root to install them, so
`npm test` passes with the demo walk skipped. An earlier iteration extracted the Debian packages into
`.amp/in/browser-libs/root`; prefixing a command with
`LD_LIBRARY_PATH=.amp/in/browser-libs/root/usr/lib/x86_64-linux-gnu:.amp/in/browser-libs/root/lib/x86_64-linux-gnu`
makes the demo test run and Playwright screenshots work, which is how the day card's states are
checked. The directory is not in Git, so a fresh clone has to extract the packages again.

## Where the project is

A working calculator on real data: eight questions about a household, a year of quarter-hours
built from them, a report that prices that year under every tariff of the operator the
household is on — including the dynamic contract, which follows the exchange instead of a
price list — names the cheapest, and says what the switch is worth. Under the report, the
same page places a wash, a dishwasher and a car on a real PSE day, under the household's own
fuse, states what a year of that plan is worth, and multiplies it by a thousand, ten thousand
or a hundred thousand households on the real national load curve. That day carries both of its
curves — 96 quarter-hours of price and 96 of carbon intensity from the same date — and a slider
under the chart prices a kilogram of CO₂ from 0 to the ratio of the day's ranges, re-solving the
plan as it moves. Under the plan, one card per appliance says why it stands where it stands: the
price at 06:00 against 19:00, what the cycle costs at each, the start it beat, and — for the house
with a car — the cheapest hour the fuse took away, naming the car standing in it. The fuse is
checked against a **forecast of the house's own background** for the plan's day, fitted on the same
season of the household's year: the flat of four is 8,31 kWh with a 0,57 kW peak at 19:00, the
heat-pump house 29,29 kWh, and the card prints the model's error on 351 held-out days next to a
seasonal-naive baseline's (0,4% against 1,5% for the flat; 3,1% against 4,6% for the same method on
the real national load year). The whole of 2025 is bundled four times, slot for slot on the same
35 040 quarter-hours: 239 kB of day-ahead prices, 309 kB of national load, 242 kB of grid carbon
intensity and 69 kB of PSE's Energetyczny Kompas — the class of every quarter-hour, which is the zone
schedule of G14dynamic — each with a script that rebuilds it and a test that pins it. The day card plans the
published day for tomorrow, including the two days a year that change the clocks: a local day is
92, 96 or 100 quarter-hours, and `src/lib/dayclock.js` reads every hour label, every appliance
window and the chart's grid from the day's own start instant. Every tariff in the plan table is
solved on its own marginal price — the seller's energy price, the operator's network charge of the
same zone and the levies — so a row says what the best plan on that offer is worth: G12w's own plan
is **156,65 zł** against the 57,08 the exchange-priced plan was worth, because the exchange is
cheapest at noon on many days and G12w charges a workday noon at its peak rate. The card then ranks
the offers a second time — by what each costs once the household follows *that* offer's plan — and
the day card plans on the winner of that ranking, because a household that moves its cycles should
switch to the offer that wins after the move: the flat of four lands on **2 915,45 zł** on the
compass row, **420,98 zł** below G11 after G11's own plan, and a house with electric heating changes
its winner from G12w to the compass row. A household with panels is planned and billed with its roof:
`profileFor` returns the surplus each quarter-hour the house did not use — exactly the energy it
exports, which the model gives away — and the plan spends it, so the flat of four with 6 kWp covers
**284 of its 380 kWh** and its after-plan bill falls from **1 939,96 to 1 780,40 zł**, while a flat
tariff stops being a row where nothing can move. A household that uploads its meter gets its own background
for the fuse, not the model's: `backgroundYear` takes the
cycles the plan moves out of the measured year at the hours the meter shows them — the wash at
07:00 and the dishwasher at 20:00 on the bundled sample — and never below the quietest quarter-hour
of the day, so the year plan's fuse and the day card's forecast are the house the household
measured. 300 tests pass with
no install step,
in a few seconds (the demo's browser walk skips where there is no browser). The page is live at
<https://morawskidotmy.github.io/hh27/>.

```bash
npm test              # 268 tests, node --test
npm run dev           # http://localhost:5173
npm run demo          # rehearse the five-minute demo in a headless browser, figure by figure
npm run audit         # the default flat of four under every bundled tariff
npm run audit -- --people 4 --building house --heating heatPump --hot-water heatPump
npm run audit -- --meter src/data/meter-sample.csv   # the same report off a meter export
npm run plan          # the same household, a year of cycles under a deadline and a fuse
npm run forecast      # the forecast's windows, searched on the real load year, and its error
npm run plan -- --building house --heating heatPump --hot-water heatPump --car ev
npm run audit -- --kwh 6000 --phases three
npm run verify:data   # re-fetch 9 days from PSE (4 price, 5 load), compare to the last decimal
npm run fetch:carbon  # rebuild the carbon year from one request, about three seconds
npm run fetch:day     # rebuild the bundled day: PSE prices, its compass and its carbon
npm run fetch:compass # rebuild the compass year: the class of every hour, about two minutes
npm run tomorrow      # tomorrow's curve and compass, the tariff the card picks, and the plan
npm run tomorrow -- --tariff tauron-g12w   # the same day on any of the five offers
npm run sample:meter  # rebuild the 90-day sample export the page offers to try
```

**The card plans tomorrow, not a fixed day.** `src/lib/tomorrow.js` asks PSE for the day-ahead
curve it published for the next local date — the endpoint answers a browser directly, so the page
does it with no key and no proxy — and the card becomes **Plan na jutro** with that day's prices
(the run on 2026-12-14 read 96 quarter-hours, 491,64 to 1 839,51 zł/MWh, mean 1 017,16, fetched at
17:11). Both sides of the card are labelled: the price is the published curve with the instant it
was fetched, the household's background is a **forecast**. The request is deferred 300 ms, aborted
after 6 s, and every failure — not published yet, no network, a body that is not a complete local
day — leaves the bundled day on screen with one Polish sentence naming which of those happened, so
the page still works offline and from `file://`. **A clock-change day is no longer a failure.**
`src/lib/dayclock.js` builds the day's own clock from its start instant: the hour labels, the
chart's grid, the wash's 06:00 window, the car's 07:00 deadline, the household's usual 19:00 and
the forecast's peak all read it, and the forecast's mean local day is sampled onto the 92 or 100
quarter-hours the day has. On 2026-03-29 the card labels slot 8 as **03:00** (an ordinary day
would say 02:00) and on 2026-10-25 slot 16 as **03:00** with 02:00 twice before it; the stat strip
says `z 92 kwadransów`. `test/dayclock.test.js` (7 tests) pins both transition days against
`localClock` slot by slot, the sampling, the windows, and that the parameter changes nothing on a
uniform day.
**The day card opens on three facts.** It used to open with two paragraphs of small print — 238 px of
them at 390 px, with the only actionable fact in the third sentence. It now reads like the report
card: a `Taryfa planu` label, the offer as the largest line, the day's window in amber (`Sieć droższa
od 06:00 do 18:00: 0,3881 zł/kWh (S3) zamiast 0,0893`), and one caption naming the curve, its fetch
instant and the forecast behind the household's side — **251 px** to the stat strip instead of 300,
and 154 for a zone tariff, which has no class window to report. A card that is not on tomorrow's
curve says why in the same amber block before its figures; a day the reader picked by hand gets the
neutral tone, because a choice is not a failure. `describeDay` and `dayTariffFor` now return those
pieces instead of the paragraph, and the terminal prints the same lines.
**The day plans on the tariff, not on the exchange.** `src/lib/daytariff.js` prices the day the way
the year plan prices the year: the seller's zone price, the operator's network charge of the same
zone, the three levies and the excise, on the offer the report marks cheapest — so the chart, the
stats, the table, the saving and the "why" rows are one number, the price this household would pay.
For the flat of four that offer is **Ceny Dynamiczne · sieć G14dynamic**, and the compass for the
day comes from PSE's `pdgsz` endpoint, which answers a browser the way the price does. On 2026-12-15
the compass marks **S3 from 06:00 to 18:00**, so the network costs 0,3881 zł/kWh there against
0,0893 and the card names that window; the wash and the dishwasher move to 20:30 for **0,23 zł** of
the day's 1,66 zł. A PGE household priced on G12w sees its own two rates instead of the market, and
its wash moves to the 13:00–15:00 off-peak for **0,95 zł of 2,01 zł** — the same finding the year
table makes, now visible on the day. The bundled sample day carries its own 96 classes (S3 at
13:00–14:00), so the offline card prices the same offer; a day whose compass is missing falls back
to the exchange price with one sentence, and a tariff with one price keeps the usual times because
there is nothing to shift. `test/daytariff.test.js` (10 tests) pins the G12w step against
`tariffs.json`, the compass price slot by slot, the plan that leaves the exchange's cheapest hour
because the tariff charges it at peak, the fallback and every sentence; `test/tomorrow.test.js`
grows 5 tests for the compass reader (hourly rows, the latest publication, the two clock-change
days, five refusals).

Carbon stays on the bundled day alone: energy-charts refuses cross-origin reads and tomorrow has
no measured mix, so the emission stat, the curve, the CO₂ column, the CO₂ row and the slider are
absent on the live day and one sentence says why; a single button switches days
(`Pokaż dobę z emisją CO₂ (13 grudnia)` / `Pokaż jutro (15 grudnia)`), which keeps the slider on
the only day that has both curves. `npm run tomorrow` reads the same day from the terminal and
exits 1 when it is not there; `test/tomorrow.test.js` (13 tests) pins the local-date arithmetic,
the slot placement, the refusals and every sentence. Checked in a headless browser at 390 and
1100 px in both states and in the three fallback states, with no console errors and no sideways
scroll.

**A meter beats the model.** `src/lib/meter.js` reads the household's own CSV export — 15, 30
or 60 minutes, kWh per interval, average kW, Wh or a cumulative register, a decimal comma, a
semicolon, `2026-11-02 13:45` or `02.11.2026 13:45`, a separate date and time column — into the
same 35 040 quarter-hours the audit prices. The file never leaves the browser; the CLI takes it
as `--meter`. A measured day is placed where the calendar says it belongs, on the **same weekday
at the nearest day of the year**, so a full-year export is reproduced slot for slot and a shorter
one lends its shape. A file that covers less than 300 days keeps the meter's daily shape and
borrows only the **season** from the model, normalised so the year is worth what the meter says
a year is worth: 90 days of the sample export become 2 787 kWh against the model's 2 880, and
the report says which of the two it is. Photovoltaic self-consumption drops to zero on purpose,
because an export is already the electricity imported from the grid. A file we cannot read is one
Polish sentence naming the line or the day count — 28 days is the floor, a 3-day file is refused
by name, and the report keeps the model it had.

**The scheduler.** `src/lib/schedule.js` places every flexible load as a contiguous cycle
inside its window, with a deadline (the wash finishes by 23:00, the car is full by 07:00) and
a shared fuse that also carries the rest of the house. The search is exact: each load's
feasible starts, cheapest first, with the remaining loads' own cheapest costs as a bound, so
the answer is the cheapest combination that breaks neither constraint, in about a millisecond
for three loads; `test/schedule.test.js` checks it against a brute force over every
combination on the bundled day and at four fuse sizes. A cycle is 0.9 kWh for an eco wash
(2 kW for its first quarter-hour), 1 kWh for a dishwasher, 18 kWh for a night of charging, so
the fuse sees the peak and the bill sees the energy. The year is solved a day at a time:
365 days, 244 washes, 160 dishwashers and — for the house — 120 charges, **zero deadline
violations and zero quarters above the fuse**, in 21 ms.

**What the plan is worth.** On the dynamic contract the flat of four's cycles cost
**731,94 zł** at the usual evening times and **526,87 zł** placed by the scheduler: a saving of
**205,07 zł a year**, which is **71%** of the **288,20 zł** the dynamic contract adds at
unchanged habits. It does not close the gap, and the report says so: after the plan the dynamic
contract is still 83,13 zł dearer than G11, while G12w is 118,32 zł cheaper and its own plan is
worth another **156,65 zł** — three times what the exchange-priced plan was worth on it, because
the exchange is cheapest at noon and G12w charges a workday noon at its peak rate. The heat-pump house with a car moves 2 540 kWh, saves **979,01 zł** on
G12w and **949,95 zł** on the dynamic contract — 91% of its 1 048,76 zł premium, still 98,81 zł
short. On the way it fixes a real fault: at the times the household actually uses, the car, the
wash and the dishwasher put **11,09 kW** on an 11 kW connection and break it in 6 quarter-hours
of the year; the plan peaks at 10,56 kW and breaks nothing. On a flat tariff the plan is worth
exactly nothing, which is the point of a zone tariff and the reason the report shows both.

**The report screen.** On a wide screen the eight questions and the report sit side by side, so a
changed answer moves a number that is already on screen: **67 ms** per answer in the browser,
14 ms of which is the background forecast the fuse is checked against. On a phone the report comes
first and the questions after it, because the number is the product: the report card is 299 px down
instead of 1 998 px. The report opens with the figure and nothing else: a small label says what it
is (`Oszczędzasz w roku`), the number is the largest type on the page — **48 px at 1100 px, 35 px at
390** — one caption names the two tariffs, and the assumption chip follows it, holding only the
assumption (`przy niezmienionym zużyciu`) because the provenance of the year sits in the table's
caption. It used to open with
the same sentence as one paragraph, six lines on a phone, with the figure inside it. Under the
figure sit four cards: today's bill, the best offer's bill, the year's kilowatt-hours and its CO₂
(and when the household is already on the cheapest offer the second card names the next one and what
it would add, instead of printing the same bill twice). The form carries a strip with the saving and
the tariff, pinned to its top so an answer changed at the bottom still moves a visible figure: it is
opaque and two lines (**56 px**), because a sticky element covers what it passes over and the
translucent three-line strip it replaced hid a whole question — the heating options were legible
through it. The tariff table stacks below 640 px: each row is the name on one line, then `rok` and
`różnica` over their figures, because four columns on a phone squeezed `Ceny Dynamiczne · sieć
G14dynamic` into four lines and left the numbers at the right edge; the table keeps its
`table`/`row`/`rowheader` roles through the display change, and its accessibility tree was read at
390 and 1100 px to prove it. Under the figure sits the house the number describes — `4 osoby ·
mieszkanie · ciepło systemowe · płyta elektryczna · pralka i zmywarka` — and the strip is the page's
polite live region at both widths.
The figure, the ranked list and the *przy niezmienionym zużyciu* label all sit above the fold
at 1100 px (figure at 336 px, label at 446 px, table at 784 px in a 900 px viewport). The flat
of four reads **118,32 zł** a year cheaper on G12w than on its own G11, the same figure
`npm run audit` prints, because both call `src/lib/audit.js`. Under the list sits the fairness
view: the three tariffs priced for eight representative households, so a recommendation carries
the people it would hurt. On the 2026 TAURON table G12w is dearer for nobody in the panel, while
G12 costs one household **15,40 zł** more — a five-person flat that cooks on gas — and the report
names it. The CO₂ figure for the flat of four is **1 917 kg** in the year at **666 g/kWh**,
labelled an estimate, with the method one tap away.

**Why it is fast.** `src/lib/calendar.js` answers the local calendar — month, weekday,
holiday, minute of day — once per timeline as typed arrays, and `zonesFor` turns that into one
zone per slot per tariff. A bill fell from **186 ms** to about **2 ms**, a profile year from
288 ms to 15 ms, and the suite from 8.5 s to 2 s. `test/calendar.test.js` compares the
arithmetic to `localDateKey`, `localClock` and `isNonWorkingDay` on all 35 040 slots of 2025,
so the speedup cannot move a zone boundary.

**The generated household.** Eight answers build 35 040 values on the bundled timeline out of
component budgets — a fridge at 0.77 kWh a day, a wash at 0.9, 30 litres of hot water a person
a day, 85 kWh of heat per m² in a house at a heat pump's SCOP of 3.2 — and the total lands
within 15% of GUS's 2024 survey for every size from one to five persons, in a flat and in a
house (today between −11% and +2%, low because GUS's average includes the 7% of households
that heat with electricity). The shape is tested as well as the total: the flat of four peaks
at 20:00 and sits below half its mean between 01:00 and 04:00, the heat-pump house is **2.8×**
heavier in winter than in summer and a resistance-heated one **7.0×**, and panels only ever
lower the metered year.

**What the audit says.** The flat of four uses **2 880 kWh** and pays **3 336,44 zł** on
TAURON G11 against **3 218,12 zł** on G12w — **118,32 zł** a year at unchanged consumption,
decided by the shape alone. The same household in a house with a heat pump uses **7 714 kWh**
and the gap grows to **449,41 zł**, where the winter is what moves it. Across operators the
spread is **484,40 zł**, but a household cannot change its operator, so the number it can act
on is the smaller one inside TAURON. Both sellers' G11 bills at 1 800 kWh still reproduce the
published annual figures to the grosz, which is the check that the transcription and the
invoice chain are both right.

**And the fourth row is the one that matters.** The dynamic contract — RDN Fixing I plus
TAURON's published 8,42 gr/kWh netto, which is its 0,1097 zł/kWh brutto once excise and VAT
are counted — costs the same flat **3 624,64 zł**, **288,20 zł more** than its G11, at
unchanged habits. The household's kilowatt-hours would buy at **494,16 zł/MWh** while the
year averaged **441,87**, because it uses electricity in the evening: the gap is its shape,
not the tariff, and it is the number the scheduler was built to win back. It wins **205,07 zł**
of it — 71% — by moving the wash and the dishwasher, so the dynamic contract stays 83,13 zł
dearer than G11 while G12w stays 118,32 zł cheaper: the plan changes the size of the
difference, not the winner. The fairness panel
says the same about everybody — at unchanged consumption the dynamic contract is dearer for
**all eight** households, from **114,95 zł** to **1 685,61 zł** — and it still loses to G11 for
all eight once each household runs its own plan, the closest being the five-person flat that
cooks on gas, 0,03 zł short. The heat-pump house with a car, which has 2 540 kWh of flexible
load, recovers 91% of its own 1 048,76 zł premium and is still 98,81 zł short. Hourly settlement and the
quarter-hour index agree to the grosz because the generated profile is hourly, and the
report says so instead of claiming a precision the model lacks. **And the fourth row now has a
fifth beside it, which is the one that wins**: Ceny Dynamiczne billed on G14dynamic, whose network
charge follows PSE's Energetyczny Kompas instead of the clock. The flat of four puts **76% of its
kWh in S2** at 0,0893 zł/kWh and 12% in S3 at 0,3881, so its network costs **424,59 zł** against
G11's **872,85** and the year comes to **3 176,39 zł** — **160,05 zł** less than G11 and **41,73 zł**
less than G12w. It is not free: 7 of the 8 panel households pay less, and the five-person heat-pump
house with 6 kWp pays **152,23 zł more**. The compass year says S1 is 14,7% of the hours and S3 6,8%,
S4 twelve quarter-hours in three stressed hours of June and September; the 2026 compass looks the
same (19% / 5% on a 20-day sample), so the finding is not one algorithm's artefact.

What the 2025 prices say, and what the product is built on: the year averages
**441.87 zł/MWh**, ran from **−532.33** (19 June, 14:00) to **1 864.27** (2 June, 20:00),
and **1 414 quarter-hours were negative**, 94% of them between 09:00 and 17:00.

What the 2025 load says, and what the scale view will divide: the year averages
**18 074.65 MW**, ran from **10 463.96** (Easter Monday, 05:45) to **26 134.96** (24
November, 12:00), and the average evening 18:00–20:00 sits **5 529 MW** above the
02:00–04:00 trough.

What the 2025 carbon says, and what it does to the plan: the year averages **656.04
g CO₂eq/kWh**, from **294.92** (30 June, 12:00) to **904.79** (15 January, 20:45). The night
is as dirty as the evening — **721** against **711**, with midday at **534** — because the
clean hours are the solar ones, and the cheapest hours are the solar ones too: price and
intensity correlate at **r = 0.67** over the whole year. Moving a load out of the evening is
therefore usually good for both goals, and the złoty/CO₂ slider has real work only where
they part.

## Phase 0 — research (done)

- [x] Record the competition rules, schedule and judging rubric — `docs/research/HACKHEROES.md` exists and quotes the rubric with points per criterion
- [x] Collect and read at least six current papers — `docs/research/ARXIV.md` lists 12, each with an arXiv ID checked against its abstract page
- [x] Record the data sources with endpoints and licences — `docs/research/DATA.md`
- [x] Choose one product and argue it — `docs/CONCEPT.md` exists, one project, with a five-minute demo script
- [x] Walking skeleton on a real day of PSE prices — `npm test` passes and `npm run dev` serves a page showing a real price curve, two appliances, and a computed saving

## Phase 1 — data

- [x] Fetch a full year of day-ahead prices into `src/data/prices-2025.csv` — `scripts/fetch-prices.mjs` writes 35 040 rows in 239 kB, `npm run verify:prices` re-fetches four days and matched 384 of 384 rows at 0.00 PLN/MWh, and the header carries the fetch instant
- [x] Fetch a full year of national load into `src/data/load-2025.csv` — `scripts/fetch-load.mjs` writes 35 040 rows in 309 kB on the price timeline (0 gaps), `npm run verify:load` matched 480 of 480 rows at 0.00 MW across the two clock-change days and both extremes, documented in `DATA.md`
- [x] Compute carbon intensity for the year into `src/data/carbon-2025.csv` — `scripts/fetch-carbon.mjs` writes 35 040 slots in 242 kB from a single energy-charts request, the formula, the factors and the excluded series are in the file's own header, the year runs **294.92–904.79** g CO₂eq/kWh with a mean of **656.04**, and `test/carbon.test.js` keeps that mean within 20% of Ember's published 588.6
- [x] Confirm the licence for energy-charts data and record the attribution string in `DATA.md` and in the interface footer — the v2 response declares `CC BY 4.0 … attribution: energy-charts.info`, `DATA.md` §3 records it with the terms, and the footer credits *energy-charts.info / Fraunhofer ISE, CC BY 4.0*, checked by screenshot at 390 and 1100 px
- [x] Transcribe 2026 tariffs for Tauron and PGE into `src/data/tariffs.json` — two sellers times three groups, each with the decision number, the source URL and the validity period of its URE document; `test/tariff.test.js` asserts every tariff prices every zone it can bill and carries both standing charges, and three published annual bills reproduce to the grosz. G13, G12n, G12as, G12e and G14dynamic are deliberately left out; `docs/DECISIONS.md` says why
- [x] Bundle one real day with both of its curves — `scripts/fetch-day.mjs` writes `src/data/day-2026-12-13.json` from two requests on the same date: 96 quarter-hours of PSE price (424,21 to 2 078,71 zł/MWh, mean 989,77) and 96 of grid carbon intensity (616,99 to 804,39 g CO₂eq/kWh, mean 723,82) computed with the same factors as the year, so the chart and the slider describe one day rather than two. The 2026 mix needed the two factors `PLAN.md` had left open (offshore wind 12, battery 0), which is why `carbon-2025.csv` was regenerated with the same header — its values did not move. `test/tradeoff.test.js` pins the slot count, the start instant, both extremes and the licence
- [x] A test that the bundled years are complete — `test/data.test.js`: all four files start on the same instant with 35 040 slots, 365 local days each, 96 slots per day except 92 on 2025-03-30 and 100 on 2025-10-26, no gap between consecutive instants, no load jump a system could not make, and the extremes of every year pinned

## Phase 2 — the household

- [x] Questionnaire to a year-long hourly profile — `src/lib/profile.js` turns the eight questions in `QUESTIONS` into 35 040 values on the bundled timeline, the array `billFor` already takes; `test/profile.test.js` keeps every size from one to five persons, in a flat and in a house, within 15% of GUS's 2024 reference (2 000 kWh median at 2.3 persons, 25.1 kWh per m² in a house against 35.8 in a city flat) and they land between −11% and +2%; `npm run audit` takes the same answers as flags
- [x] Validate the generated profile against a known shape — the flat of four peaks at 20:00 and sits below half its mean between 01:00 and 04:00, the heat-pump house is **2.8×** heavier in winter than in summer and the resistance-heated one **7.0×**, and panels never raise the metered year; four tests, no screenshots
- [x] Import a meter export — `src/lib/meter.js` reads a CSV of timestamped energy (15, 30 or 60 minutes; kWh, kW, Wh or a cumulative register; decimal comma; `YYYY-MM-DD` or `DD.MM.YYYY`; a separate date and time column) into the 35 040 quarter-hours the audit prices, placed on the same weekday at the nearest day of the year, with the season of a partial file taken from the model and the year normalised to what the meter measured. The page reads the file in the browser and offers a 90-day sample (`src/data/meter-sample.csv`, rebuilt by `npm run sample:meter`), `npm run audit -- --meter` does the same in the terminal, and `test/meter.test.js` pins a full year reproduced slot for slot, an hourly file equal to a quarter-hour one, a kW column read as power, a register read as differences, Sundays that never borrow a working day, and eight refusals in Polish — the shortest of which names the 3-day file and the 28-day floor

## Phase 3 — the audit

- [x] Cost engine: a profile and a tariff give a yearly bill — `src/lib/tariff.js` splits a year of quarter-hours into energy, network charge, three levies, excise, standing charge, capacity charge and abonament, then VAT on the whole; the three published annual bills match to the grosz, the capacity band reads the total to the watt-hour so a year of exactly 1 200 kWh stays in its band, and `npm run audit` prints the ranked bills for the generated household
- [x] Audit across every bundled tariff and operator — the engine ranks them and `npm run audit` now prints the generated household's ranking with the gap against its own G11: **118,32 zł** for the flat of four, **449,41 zł** for the heat-pump house, against a **484,40 zł** spread across two operators that a household cannot choose between; the fairness view moves to the report screen
- [x] Dynamic contract as a fourth option on the household's own operator — `sellers.tauron.dynamic` carries the cennik: RDN Fixing I plus 8,42 gr/kWh netto, which reproduces the seller's published 0,1097 zł/kWh brutto to the grosz, with the cennik's minimum price on the monthly average; `dynamicOptionFor` pairs it with the network group the household keeps, `billFor` prices it off the bundled year, and the audit shows it as a row with the index it would have paid. At unchanged habits it is dearer for all eight panel households (+114,95 to +1 685,61 zł) and **288,20 zł** for the flat of four, whose kWh would buy at 494,16 zł/MWh against the year's 441,87 — the number the scheduler now has to beat, and beats by 205,07 zł of it. Hourly and quarter-hour settlement agree to the grosz because the profile is hourly, and the report says so; the difference between PSE's RCE and TGE's Fixing I is stated as unsized rather than estimated. PGE has no row because two sources disagree about its markup
- [x] Price the network side under G14dynamic — `src/data/compass-2025.csv` bundles PSE's Energetyczny Kompas (entity `pdgsz`) as a fourth dense year, 35 040 slots in 69 kB, holding the **settled** class of every hour (`is_active eq true`, latest publication where PSE repeats one) because the operator settles on the zones fixed after the day ends. The year divides **S1 14,7% / S2 78,4% / S3 6,8% / S4 12 slots**, and the ordering is checked against the bundled price year rather than against the code that maps the codes: S1 averages 183,89 zł/MWh, S2 469,52, S3 678,69, and the twelve S4 quarter-hours are the year's price extreme (2025-06-02 20:00, 1 864,27 zł/MWh). `src/lib/tariff.js` grows `zoneSource: 'compass'` and `g14OptionFor`, so the audit ranks *Ceny Dynamiczne · sieć G14dynamic*: the flat of four pays **3 176,39 zł**, **160,05 zł** less than G11 and 41,73 zł less than G12w, because 76% of its kWh land in S2 at 0,0893 zł/kWh — and the fairness panel says who loses (**152,23 zł** for the five-person heat-pump house with 6 kWp). The plan card and `npm run plan` plan the compass row on the compass classes themselves (**260,93 zł** a year, against the 258,43 the exchange-priced plan was worth there); `npm run fetch:compass` rebuilds the year in about two minutes, `test/compass.test.js` (10 tests) pins the shares, the class ordering, the bill arithmetic and the audit's numbers, and the report was checked in Chrome at 390 and 1100 px with no sideways scroll
- [x] Fairness view — `src/lib/audit.js` prices a fixed panel of eight representative households under every candidate tariff and reports, per tariff, how many would pay less and which would pay more; on the TAURON 2026 table G12w hurts nobody in the panel while G12 costs the gas-cooking five-person flat **15,40 zł** a year, `test/audit.test.js` re-prices the named household independently and checks that every row accounts for all eight
- [x] Report screen — the page opens on the eight questions beside the report; the headline carries the złoty figure and the *przy niezmienionym zużyciu* label, both above the fold at 1100 px; the ranked list marks the current and the cheapest tariff, the CO₂ figure carries its estimate label and a `<details>` method, and one answer change recomputes the report in **37 ms** in the browser, checked by screenshot at 390 and 1100 px and by scripted interaction (one person, a heat-pump house with a car and 6 kWp, the PGE operator, already-on-the-cheapest tariff, no appliances). The dynamic row shows the index it would have paid and a `<details>` with the markup, the household's own average against the year's, the negative-price share and the resolution; since the compass was bundled it also carries the G14dynamic paragraph — the four rates, where the household's own kWh landed, what the network costs there against the current group, and the conditions — re-checked by screenshot at 390 and 1100 px for the flat of four and for the heat-pump house

## Phase 4 — the plan

- [x] Household forecast for tomorrow — `src/lib/forecast.js` forecasts the house's background as `level × shape`: the mean quarter-hour share of the last two weeks of the same day type, and a least-squares line through the last week's deseasonalised totals. `npm run forecast` searched the grid (7/14/28 days of shape × 3/7/14 of level) on the **real national load year** — 3,1% daily error against the seasonal-naive baseline's 4,6%, winning 213 of 351 days — and the 3-day level window loses outright at 6,8%, while one week of shape ties with two and loses the tie because one Saturday is not a shape. On the households the plan quotes the model scores **0,4%** (flat of four) and **2,3%** (heat-pump house) against **1,5%** and **5,0%**, with the baseline winning 275 and 278 of 351 days because the generated year repeats weekly and the baseline only loses at month boundaries — the card prints both. `test/forecast.test.js` (12 tests) pins the arithmetic on a constant fortnight, a rising level and a level that doubles, proves the model never reads the day it forecasts, and pins the bundled numbers. The plan's fuse now uses the forecast for the plan's day: 8,31 kWh and a 0,57 kW peak at 19:00 for the flat, 29,29 kWh for the house, and the card says the background stays the model's even with a meter, because an export measures the wash too
- [x] Constrained scheduler — `src/lib/schedule.js` places each cycle inside its window with a deadline and under the household's shared fuse, including the background the rest of the house draws; the search is exact and checked against a brute force over every combination on the bundled day at four fuse sizes; `test/plan-year.test.js` runs all 365 bundled days and asserts **zero deadline and zero capacity violations** for the flat of four and for the heat-pump house with a car, while the usual evening breaks that house's 11 kW connection in 6 quarter-hours; `npm run plan` prices the year at **205,07 zł** on the dynamic contract against the **288,20 zł** premium, and **979,01 zł** for the house on G12w
- [x] The złoty/CO₂ slider — `src/lib/schedule.js` takes a `carbon` series and a `carbonPrice` (zł/kg) and minimises `price + carbonPrice × intensity` exactly, still reporting the money and the grams apart; `src/lib/tradeoff.js` maps a slider position to that price, so at 0 the plan follows złoty and at 1 a kilogram is worth as much as the whole price range over the whole carbon range. On the bundled day the plan does not move at any price, because the cheapest quarter-hour (00:00, 424,21 zł/MWh) is also the cleanest (617 g/kWh) — the sentence under the slider says there is nothing to sell. Over 2025 the far end is **6,3 kg for 4,92 zł** a year, and the money-first plan already captures **91%** of the carbon a plan can save (271,7 kg at the evening times, 203,7 planned, 197,4 at the far end); the two extremes differ on **344 of 365 days** at quarter-hour resolution (2025-01-01: cheapest 10:00 at −282,14 zł/MWh and 588,52 g, cleanest 19:30 at 50,36 zł/MWh and 449,14 g) and the plan still barely moves, which is the honest version of a trade-off this data does not have. `test/tradeoff.test.js` pins the hand-computed flip on a built series, the monotonicity over five stops of the year, both ends of the day and the year, and the copy in all three cases
- [x] Explanation panel — `src/lib/explain.js` gives one row per placement on the day card, and every row carries a number a reader can check against the chart: the price at the chosen hour against the household's usual one (**463** against **1 323 zł/MWh** for the wash at 06:00 against 19:00), what the cycle costs at each (0,45 against 1,21 zł) and its grams (0,63 against 0,69 kg), the cheapest *other* feasible start it beat (06:15, **0,02 zł** dearer) or — when the connection is what moved it — the window's cheapest start, the appliance standing in it and the detour: the house with a car puts the wash at 06:15 because 06:00 would draw **11,75 kW** on an 11 kW connection with the car and the dishwasher already there, and the detour costs 0,02 zł. The rows sum to the plan's own saving to the grosz, the alternative is chosen on the same objective the search minimised so the slider's dearer-but-cleaner plans are described as such, and `test/explain.test.js` (9 tests) recomputes each named start from the prices and the fuse instead of trusting the module; checked by screenshot at 390 and 1100 px with and without the car, and the day table no longer scrolls sideways at 390 px
- [x] Tomorrow view uses the real published curve when it exists and says so when it is a forecast — `src/lib/tomorrow.js` asks PSE for the next local date's curve from the browser (the endpoint sends `access-control-allow-origin: *`, checked), and on 2026-12-14 the card showed **Plan na jutro**, wtorek 15 grudnia, with 96 published quarter-hours from 491,64 to 1 839,51 zł/MWh, mean 1 017,16, fetched at 17:11. The line under the heading names the published curve and the forecast beside it; the household's background is labelled a forecast on both days. The request is deferred 300 ms and aborted after 6 s, and each failure has its own sentence: not published yet, no network, a body that is not a complete local day. Carbon stays on the bundled day because energy-charts refuses cross-origin reads and tomorrow has no measured mix, so the emission stat, curve, column, row and slider are absent on the live day and one sentence says why; one button switches days. `npm run tomorrow` prints the same day from the terminal, `test/tomorrow.test.js` (13 tests) pins the date arithmetic, the slot placement, five refusals and every sentence, and the card was checked in a headless browser at 390 and 1100 px in both states and in all three fallback states, no console errors and 390 of 390 px wide
- [x] The day card's hour labels on a clock-change day — `src/lib/dayclock.js` turns a published day into its own wall clock: `label(slot)` from the day's start instant, `slotAt("06:00")` as a time rather than an index, and `sample()` for the forecast's 96-slot mean day. The scheduler's windows, the naive arm, `checkPlan`, the explainer's sentences, the trade-off copy, the stat strip and the chart's grid all take it, and `refreshTomorrow` no longer refuses a 92- or 100-quarter-hour day. On 2026-03-29 slot 8 is **03:00** (an ordinary day calls it 02:00), 06:00 is slot 20 and the wash's window ends at slot 88; on 2026-10-25 slot 16 is **03:00** after 02:00 twice, 06:00 is slot 28 and the forecast's peak at 19:00 is slot 80, where slot arithmetic said 20:00. `test/dayclock.test.js` (7 tests) pins both transition days against `localClock` slot by slot, the skipped and repeated hour, the sampling totals, a plan that is a wall-clock time on all three day lengths, and that the clock changes nothing at all on the bundled 96-slot day

- [x] The day card plans on the recommended tariff — `src/lib/daytariff.js` prices the day with the same `marginalPricesFor` the year plan minimises, on the offer `audit.best` names, and `src/lib/tomorrow.js` reads the day's classes from PSE's `pdgsz` endpoint (the latest publication of each hour, `is_active` only, 23/24/25 hours by the day's own length). On 2026-12-15 the flat of four's card is on Ceny Dynamiczne · sieć G14dynamic with **S3 06:00–18:00** at 0,3881 zł/kWh against 0,0893, and the wash moves to 20:30 for **0,23 zł**; a PGE household on G12w moves its wash to the 13:00–15:00 off-peak for **0,95 zł of 2,01 zł**. The bundled day carries its own classes so the offline card prices the same offer, a missing compass falls back to the exchange with one sentence, and a flat tariff keeps the usual times. `npm run tomorrow -- --tariff <id>` prints any of the five offers, `test/daytariff.test.js` (9 tests) and five new tests in `test/tomorrow.test.js` pin it, and the card was checked in a headless browser at 390 and 1100 px on the live day, the sample day, the offline day and the compass-missing day, with no console errors and no sideways scroll; `npm test` 253 tests
- [x] Plan every tariff on its own marginal price — `marginalPricesFor` in `src/lib/tariff.js` returns what one more kilowatt-hour costs in each quarter-hour under one tariff (the seller's energy price, the operator's network charge of the same zone, the three levies and the excise, in PLN/MWh), `schedule()` and `planYearFor` take it as `objective`, and `planYearForOptions` solves the year once per candidate tariff and bills each plan on its own tariff. A tariff that charges the same in every hour — G11, and every regulated group that does not follow the market — keeps the exchange-priced plan, because a flat objective gives the search nothing to optimise. The flat of four's **G12w row goes from 57,08 zł to 156,65 zł** and its G12 row from 63,75 to 167,29, because the exchange-priced plan ran the cycles at noon, which G12w charges at its peak rate; the compass row goes from 258,43 to **260,93 zł**, and the smallness is the finding: the exchange is already expensive in the hours PSE marks S3. The rows that cannot move stay put (G11 0,00 zł, the dynamic contract on G11 205,07 zł), and the card's sentence moved into `describePlanYear` so a test prints it. `test/marginal.test.js` (10 tests) pins each tariff's marginal price against `tariffs.json` rather than against the module, checks that no row's own plan is dearer than the exchange-priced one on that row, and pins the card's sentence for a G11 and for a G12w household; the whole table costs about 100 ms for five offers, which is what the deferred card was already spending on two plans.
- [x] A metered household gets its own background for the fuse — `backgroundYear` in `src/lib/plan-year.js` returns the house the plan cannot move: the model's background from the answers, or — with a meter — the measured year with the cycles the plan moves taken out **where the meter shows the household running them**. The mean local day is a 96-slot shape and each appliance's power shape is matched against it, the car first (18 kWh would otherwise look like the busiest hour for every appliance) and the wash and the dishwasher on what is left; the best start is the household's usual hour for the year. Nothing is taken below the **quietest quarter-hour of its own day**, the always-on load the cycles cannot explain. `planYearFor`, `planYearForOptions` and `planYearTradeOff` take the array, `describePlanYear` names it when a fuse violation is reported, the day card's forecast is fitted on it, and `npm run plan -- --meter` prints it: the sample export reads *pralka zwykle o 07:00, zmywarka zwykle o 20:00* and a background of **2 562 kWh** of the 2 787 the meter measured. On a meter built from a known background and known hours the module gives that background back **exactly** — RMSE 0 for the usual evening, a morning wash and a heat-pump house whose car charges at 23:00 across midnight — and on a flat whose evening is measured 3,5 kW heavier than the model's, the usual evening breaks the 5,75 kW connection in **404 quarter-hours** of the year while the plan keeps **4,31 kW and zero**. The forecast's error becomes the household's own: **7,2%** against the naive baseline's **6,3%** on the sample, where the model's background scores 0,4% on the generated year. `test/background.test.js` (7 tests) builds the meters and checks the recovery, the floor, the car's night, the naive arm reproducing the meter and the fuse reading the array it is given; the page was checked with and without the sample export at 390 and 1100 px, no console errors and no sideways scroll, `npm run demo`'s 41 figures unchanged, and the background costs **6 ms** with a meter.

- [x] A metered household's plan is measured against its own year — the arm every saving is compared with was still the model's evening: `backgroundYear` took the cycles out of the meter at the household's own hours (the sample's wash at 07:00, its dishwasher at 20:00) and `planYearFor` put them back at 19:00 and 20:00, so *bez planu* was a house that never existed. Those hours now travel with the background as `naiveTimes` into `planYearFor`, `planYearForOptions`, `planYearTradeoff` and the day card's `planFixed`, so background plus cycles where the meter ran them is the meter's own year: on the sample export the baseline peak is **2,14 kW** (was 2,62) and the grams are the meter's own (**262 kg** at its hours, 197 planned), and a meter built from a known year gives that year back slot for slot and kilogram for kilogram. The plan is then worth less and truer: **161,45 zł** of the dynamic contract's 219,14 zł premium (74%, was 205,07 and 94%) and **195,79 zł** on G14dynamic (was 260,93), while G12w and G12 do not move at all, because 07:00 and 19:00 are both their peak. `describePlanYear` gained one sentence naming the meter's hours and stopped calling the baseline *wieczorem* when it is not, the day card's summary says `Bez planu` rather than `Wieczorem, bez planu`, and the *why* rows read `Pralka 06:00 zamiast 07:00`. The same pass fixed `npm run plan` without a meter: it had been calling `Object.entries(null)` since the background landed, and nothing noticed because no test starts the script — `test/scripts.test.js` now runs the documented command both ways. `test/background.test.js` (9 tests) checks the recovered hours against the meter's energy, its peak and its kilograms and that every offer and the carbon arm share one baseline, and `npm test` is 287 tests.
- [x] Tomorrow's price before PSE publishes it — `src/lib/priceforecast.js` forecasts a day's day-ahead curve **additively**: the mean deviation from the day's own mean per quarter-hour over the last **14 days of the same type**, plus those days' mean level, plus **0,3 of yesterday's surprise**. On 351 held-out days of 2025 it scores **86,6 zł/MWh, 19,5% of the day's price**, against the seasonal naive's **119,0 (26,9%)** and yesterday's **101,4**, winning **258** days; the same shape with the true level is off by **72,8**, so most of the error is the level the plan does not use — a plan built on the forecast and settled on the published curve costs **0,03 zł a day, 12,31 zł a year** more than the plan the published curve would have produced. `src/app.js` reads it whenever PSE has not published tomorrow: one range request for the last fortnight (`historyUrl`/`readPriceHistory` in `src/lib/tomorrow.js`, `$select`, `$first=1540`, 115 kB), and the card becomes a third state — heading `Plan na jutro`, an amber flag naming the forecast **and the error it scores** (`…na prognozie z 14 dób, która na roku 2025 myliła się o 19,5% ceny dnia`), provenance `prognoza ceny z 14 dób, pobranych dziś o 20:12`, and the switch button `Pokaż prognozę na jutro (15 grudnia)`. A history with a hole keeps its contiguous tail and needs **ten** whole days; every failure leaves the sample day and its own sentence. `npm run price-forecast` prints the 5 × 7 grid and refuses when the library drifts from it, `npm run tomorrow` prints the same forecast from the terminal, and `test/priceforecast.test.js` (15 tests) pins the arithmetic, the no-lookahead property, both baselines, the history parser and every sentence; checked in a headless browser at 320, 390 and 1100 px in the forecast state, the published state and the history-failed state, with no console errors and no sideways scroll, and the demo's 41 figures unchanged.

- [x] The roof in the plan and in the after-plan bill — `profileFor` returns `pvSurplusKwh`, the
  production a house does not use, which is exactly what it exports: the year's surplus equals
  `pvExportedKwh` to the last decimal and no quarter-hour both imports and exports. `backgroundYear`
  carries it with the house the plan cannot move, which now keeps the **dryer and the air
  conditioner** — they are not in `APPLIANCES`, so the search never places them, and leaving them out
  made a house with a roof richer than its meter. `planYearFor` bills both arms on
  `importKwhPerSlot` — the cycles' energy less the surplus in each quarter-hour — and prices a sunny
  quarter-hour at what the model says an exported kilowatt-hour is worth, nothing, discounted by the
  share of the wash's peak 2 kW the surplus covers. The flat of four with 6 kWp covers **284 of its
  380 kWh** and its after-plan bill falls from **1 939,96 to 1 780,40 zł**; 2 kWp is worth 90,57 and
  the heat-pump house with a car 125,15, and the car, whose window is 17:00–07:00, finds only 220 kWh
  of roof in the whole year. The plan's own hours move: with a roof the wash and the dishwasher leave
  the evening for 07:00–14:00. A roof also breaks a flat tariff's tie, so G11 is no longer a row where
  nothing can move (**276,96 zł** for the flat of four, against 0 for a household without panels), and
  the card says what the roof covers instead of hedging that the figure is a little high.
  `test/roof.test.js` (8 tests) pins the surplus against the export, the background against the
  profile it is built from, every slot's import, the coverage from 0 to 10 kWp, the after-plan figure
  against two arms billed independently, the G11 tie-break, the card's three shapes and zero fuse or
  deadline violations on a roofed plan; the card was checked in a headless browser at 390 and 1100 px
  for the flat of four with 6 kWp and without, no console errors and no sideways scroll, and the
  demo's 41 figures are unchanged because the demo house has no panels. `npm test` is 300 tests.

- [x] The day card plans on the roof — `src/lib/roofday.js` turns a household's panels into the price
  of a flexible kilowatt-hour, so the card that told a prosumer *przesuwanie nic nie zmienia* now
  moves the wash into the sun. `pvProductionFor` in `profile.js` gives the model's production for one
  local day — a slot is its hour's solar weight times `pvKwp × 1 000 kWh` over the year's weight, so a
  day is the month's share of the annual yield shaped by the same clear-sky bell, and a year of days
  sums to exactly the yield the year model assumes; `modelSurplusDay` reads the model's own surplus
  (`pvSurplusKwh`, production less the background's draw) at the plan's month and day type, which is
  the resolution the model was written at; `roofedPrices` discounts a quarter-hour by the share of the
  wash's peak (0,5 kWh) the surplus covers — the rule `plan-year.js` kept privately and now imports, so
  the year and the day cannot drift. `dayTariffFor` takes the roof and returns the discounted series
  as `prices` beside `tariffPrices`, the curve's caption says `po odjęciu dachu`, the stats read
  `Najtaniej z dachem`, and a green line names the window (`Dach daje 1,59 kWh nadzwyżki między 09:00 a
  15:00`); a roof that produces only what the house uses gets a muted sentence instead, and a household
  without panels gets no line at all. The money is computed on the placements, not on the discount:
  `billRoofed` shares each quarter-hour's surplus between the cycles drawing in it, so two cycles in
  one sunny quarter-hour pay for 1,4 kWh, not 0,9 — the exact figure the per-cycle credit would have
  overstated by half a day's saving. On the bundled Sunday the flat of four with 6 kWp on G11 moves its
  wash and dishwasher from 19:00/20:00 to 11:00 for **1,50 → 0,89 zł**, **0,61 zł** a day; on the G12w
  the report recommends for that roof, **0,97 → 0,58 zł** (41%), with **0,78 of the 1,9 kWh** the cycles
  carry covered. A heat-pump house with a car and 10 kWp has only **0,43 kWh** spare in December, so its
  plan stays on the tariff's off-peak and the card says why. The `why` rows name the roof (`Dach
  pokrywa 0,36 kWh z 0,9 kWh o 11:00`) and still add up to the saving to the grosz; the pass also fixed
  the `blocked` row, which claimed *the fuse took the hour* whenever the plan's start was not the
  individually cheapest — a joint optimum the roof makes common. `npm run tomorrow -- --pv 6` prints
  the same card from the terminal. `test/roofday.test.js` (11 tests) pins the annual yield, the
  seasonal bell, the 92/100-slot days, the model's resolution, the shared surplus, the three sentences
  and the December window; `test/explain.test.js` and `test/daytariff.test.js` pin the roofed rows and
  the priced day, and `npm test` is 314 tests. Checked in Chromium at 390 and 1100 px for 6 kWp, 10 kWp,
  a house whose roof gives nothing and a household without panels: no console errors, no sideways
  scroll, and the demo's 41 figures unchanged because the demo house has no panels.

## Phase 5 — the submission

- [x] Design pass — the report comes first on a phone and the questions after it (DOM order, with `grid-template-areas` at 980 px keeping the wide layout), because at 390 px the number the product exists for began **1 998 px** down and now begins at **316 px**; the form carries `#live-result`, a strip with the cheapest tariff and what the switch is worth, pinned to the top of its card below 980 px and clipped to a pixel above it, so the same figure is the page's polite live region at both widths; the report prints the house it describes (`describeHousehold`: `4 osoby · mieszkanie · ciepło systemowe · płyta elektryczna · pralka i zmywarka`); the tariff table keeps every column down to 320 px (badge under the name and figures a size smaller below 360 px, where the document now measures **320 of 320** instead of scrolling 37 px sideways); keyboard focus is a 2 px amber ring on the chip pill rather than on the 13 px radio inside it; the day switch is a 44 px pill instead of a 22 px phrase; the day's prices set their unit smaller so `1 840 zł/MWh` stays on one line, and the peak-to-trough ratio prints `3,7×` with a Polish comma; the fairness panel no longer re-writes identical markup on every answer change, so the live region does not announce it twice. Checked by screenshot at 320, 390, 980 and 1100 px in the live-day, sample-day and empty states, with no console errors and no sideways scroll; `npm test` 218 tests
- [x] Design pass, the number first — the report led with the headline sentence and the figure sat inside it, six lines of bold on a phone; `audit.verdict` now splits that sentence into `label`/`amount`/`caption` (the sentence itself stays whole for `npm run audit`), and the page stacks them, so **160,05 zł** is the largest type on the page at **48 px** (1100) and **35 px** (390) with `na umowie z ceną dynamiczną (sieć G14dynamic) zamiast G11` under it. The difference card went away — the verdict is that number — and the CO₂ kilograms took its place, so the card reads today's bill, the best offer's bill, the year's kWh and its emissions; a household already on the cheapest offer sees the next offer and what it would add instead of the same bill twice (the heat-pump house with a roof on G12: `7 530,25 zł`, next `G12w +2,00 zł`). The roof note left the sentence for its own line with the thousands separator the rest of the report prints (`2 581 kWh`). The pinned strip was translucent and three lines tall, so the heating options showed through it and it hid a whole question while scrolling: it is now opaque, two lines, **56 px**, and it sits at the top of the viewport rather than 8 px below it. The tariff table stops being a table below 640 px — each row is the name, then `rok` and `różnica` over their figures — because four columns squeezed `Ceny Dynamiczne · sieć G14dynamic` into four lines; `role="table"`/`row`/`rowheader`/`cell` keep the structure through the display change and the accessibility tree reads `row "G12w rok 3 218,12 zł różnica −118,32 zł"` at 390 px. At 320 px the two bill cards overflowed their cells by a few pixels; the figures lose a size below 360 px, as the table's already did. Checked at 320, 360, 390, 640, 800, 980, 1100 and 1440 px: no sideways scroll, no console errors, the verdict at 336 px and the table at 784 px in a 900 px viewport; `npm test` 255 tests
- [x] First impression, less text — a human note on `main` asked that the purpose and the next action be obvious without reading a paragraph. The hero's three sentences became two (a five-line paragraph at 390 px instead of six), the assumption pill keeps only `przy niezmienionym zużyciu` and the provenance of the year (`taryfy 2026 · profil na roku 2025 z modelu`) moved into the table's caption, where a reader who wants it is already looking; the other operator's line lost its `Dla porównania, u innego operatora:` preamble; and the form now says what to do with it — `Odpowiedz na osiem pytań — raport liczy się od razu.` — under its heading, where the next action is. Checked at 390 and 1100 px: the hero is five lines, the pill one, the caption two, and the form's line sits under `Twój dom` with nothing overlapping.
- [x] The day card opens on three facts, not two paragraphs — the last screen still opening with prose was the day card: at 390 px it put **238 px** of small print (**300 px** to its stat strip) between the heading and the first number, and the one fact a household can act on — where the compass makes the network expensive — sat in the third sentence. It now reads like the report card: `Taryfa planu` as a label, the offer as the largest line (`Ceny Dynamiczne · sieć G14dynamic`), the day's window in amber (`Sieć droższa od 06:00 do 18:00: 0,3881 zł/kWh (S3) zamiast 0,0893`), and one caption that says what the curve is, when it was fetched and that the household's side is a forecast (`krzywa PSE, pobrana dziś o 19:23 · cena giełdowa + sieć i opłaty · dom: prognoza`). `describeDay` returns `flag`/`provenance`/`method` instead of one paragraph, `dayTariffFor` returns `name`/`basis`/`window` instead of one paragraph, and the paragraph itself is gone — the terminal prints the same lines, so `npm run tomorrow` no longer says the same fact twice. The stat strip starts **251 px** into the card at 390 px (was 300) and **187** at 1100 (was 165, because the name and the amber line are worth two lines of the paragraph they replace); a zone tariff has no window line, so the PGE G12w card starts its stats at **154 px**. A card that is not on tomorrow's curve says why in the same amber block *before* its figures, and a day the reader picked by hand gets the neutral tone instead, because that is a choice and not a failure. The numbers, the units, the nbsp that keeps `0,3881 zł/kWh` whole, the accessibility tree (`region "Plan na jutro"` → heading, label + offer, window, caption) and the absence of sideways scroll were checked at 320, 390 and 1100 px in the live, PGE-G12w, offline, chosen and compass-missing states, with no console errors; `test/tomorrow.test.js` (19 tests) and `test/daytariff.test.js` (10 tests) pin the new fields and the two tones, and `npm test` is 259 tests.
- [x] Scale view — `src/lib/scale.js` multiplies the household's own year plan by 1 000, 10 000 or 100 000 and subtracts it from the bundled PSE load year, slot for slot. A hundred thousand flats of four take **203 MW** off the grid at 20:00, when the wash and the dishwasher overlap, against the **20 221 MW** the country draws at that time of day on average — **1,0%** — and move **34,4 GWh** out of the 17:00–21:00 window in the year, 344 kWh each; the heat-pump house with a car takes **923 MW**, **4,6%**, because 7,2 kW of charger leaves the evening. The card also reports what the number is not: the record evening of 2025 peaked at **17:00** (25 211 MW), before these households draw anything, so subtracting their load there would be subtracting zero; the annual mean evening profile peaks at **19:30**, which is where the wash is. `test/scale.test.js` derives the arithmetic on a hand-built day (a thousand households moving 1 kW is 1 MW and 1 MWh), pins the bundled numbers, and checks that the relief scales exactly with the count and that nothing appears from nowhere
- [x] Deploy to GitHub Pages at a public address and put the link in the README — <https://morawskidotmy.github.io/hh27/>, served from `main` at the repository root with no build step, all eight files the page fetches answer 200 from the live host, and the address is in `README.md`
- [x] The fairness panel as five lines, not six boxes — `fairnessCopy` in `src/lib/audit.js` gives one row per tariff: the name, `1 z 8 płaci więcej` or `8 z 8 płaci mniej`, and the dearest household it hurts (`5 osób, mieszkanie, gotowanie gazowe +15,40 zł`), labelled `Więcej płaci:` only when several are hurt, because there the count has already said how many. It was six boxes of prose — a name, a sentence and up to three households with their answers — **730 px** on a phone in the default state and **875 px** when the household is already on G12w; it is now **425** and **508** at 390 px and **360** and **382** at 1100 (from 493 and 621), with the counts on one right edge so the rows compare down a column. The panel stays visible rather than folding behind a `<details>`: it is the differentiator a juror looks for. The rows are a `<ul>`, so the accessibility tree reads five `listitem`s at both widths; switching the operator re-prices the panel on that operator's offers (PGE: `G12 Elastyczna 4 z 8 płaci więcej`, worst `+67,40 zł`), switching the current tariff re-bases it, and changing the household leaves it alone, all checked in a headless browser at 320, 390 and 1100 px with no console errors and no sideways scroll. `test/audit.test.js` pins all five rows' copy to the grosz and the `bez zmian` suffix, and `npm test` is 257 tests
- [x] The five-minute demo, written down before anyone has to perform it — `docs/DEMO.md` runs the
  seven beats of `CONCEPT.md` §4 on the bundled day, with the clicks, the Polish sentence to say and
  the figure each beat shows, for a house with a heat pump, a car and no panels: **473,26 zł** a year
  on G14dynamic, the day **32,50 zł → 13,96 zł**, the fuse **11,03 → 10,83 kW**, the slider **+0,14 zł
  for 0,79 kg**, the scale **923 MW**. `scripts/lib/demo.mjs` performs the same beats in a headless
  browser and reads **41 figures**; `npm run demo` prints them and fails if one moved, and
  `test/demo.test.js` keeps the script and the walk in step and runs the walk when a browser is
  installed. The walk found the day plan's table overflowing at every phone width once the car was
  selected (**397 px at 390**): its four columns need 349 px and the card gives it 328, so below
  440 px a row now stacks — name, then hours, cost and CO₂ — and the document measures **320, 360 and
  390 of the same**. Checked in the browser at 320, 390, 440, 500, 640 and 1100 px, with the table's
  accessibility tree read at 390; `npm test` 261 tests, one skipped where no browser exists. The
  recording is human work, and the script is what it follows.
- [x] The submission text, committed before anyone has to write it in a hurry — `docs/SUBMISSION.md` holds what each field of the form takes: the public repository (AGPL-3.0), the app address, a 300-character description, a 1 500-character one, the ten-minute install note ("there is none: the address is the app"), the theme and the two inspiration areas it sits in, a five-line path for a juror, the rubric table with the numbers this repository pins, and the checklist from rules §7 with the evidence for each line. Two requirements had never been checked: the rules ask for the latest stable **Firefox or Chrome**, and only Chromium had ever been run. Firefox 162 at 390 px now renders the report, the tariff table, the fairness panel, tomorrow's plan, the `why` rows, the scale view and the SVG chart with no console errors and 390 of 390 px wide; the live address serves the same `src/lib/audit.js` as `main` (identical SHA-256), and the repository is public with no secret in the tree. What is left is human: register the team by 28 December (the theme page says 28 December, the rules still carry 9 November 2025 — confirm by email) and paste the text into the form before 31 January 2027
- [ ] Fill in the submission form from `docs/SUBMISSION.md`: repository link, description, app link, and the ten-minute install note
- [ ] Read the rules once more for anything the submission is missing

## Open questions

**The next three.**

1. **The plan moves the answers' flexible energy, not the meter's.** A metered household's baseline is
   now its own year, but the cycles laid on top of it are still `flexibleLoads(answers)` — 244 washes
   at 0.9 kWh for four people — so a household that washes twice as often as the model says moves
   380 kWh of a measured 520. The check: a meter built from twice the model's cycles should give a
   plan whose flexible energy matches the meter's, or the card should say which cycles it counts. A
   prototype projected the mean day onto each appliance's shape; with an intercept it recovered
   248 of 244 washes and 173 of 160 dishwashes on a synthetic meter, and 16 washes on the bundled
   sample, whose morning is a scaled background rather than a cycle — so the estimator needs a
   decision about the sample before it can be the plan's input.
2. **The roof's free allowance is one quarter-hour of a wash, in the year plan and now in the day
   card.** The search discounts a slot by the share of 0,5 kWh (2 kW) its surplus covers, so two
   cycles placed in the same sunny quarter-hour are both treated as free even when the roof covers
   one. The bills net it exactly, so the figures stay right; the placements can be a few grosze off,
   and the day card now says so when its `why` row reports that the cycle alone would have been
   cheaper elsewhere. Making the search exact would need the surplus as joint state beside the fuse.
3. **The day card's sparkline hour marks.** Five fixed labels (00:00 to 24:00) sit under bars that
   are the day's own quarter-hours, so on a 92- or 100-slot day a mark is up to 3% of the width from
   its slot. The number above is the day's own and the marks are decorative; drawing them inside the
   SVG at the day's own quarter-hours closes it.

**Then.**

- **A weather term for both forecasts.** The price forecast's level is a mean of the same day type,
  so a wind-driven day is only half visible: on 2026-12-15, the one live out-of-sample day, it scored
  44,8% because that evening collapsed while the forecast expected the usual peak. The household
  forecast's level is a straight line through the last week, so a cold snap arrives a week late. One
  keyless quarter-hour source — temperature or wind — would serve both, and the error each card
  prints is the honest bound until then.
- **Time prediction models beyond the two that are fitted.** The load forecast was searched over its
  windows and the price forecast over its grid, and both are beaten only by inputs the repository
  does not have (weather, a load forecast). A learned model would have to beat 3,1% on the national
  load and 19,5% on the price year to earn its place, and it would have to stay readable out loud.
- **The household forecast is fitted on a year the model generated** for the two bundled households,
  so the 0,4% the card prints is what a house that repeats weekly would score, not what a real house
  would. The national-load number beside it (3,1%) is the reality check, and a meter export is the
  fix — except that the background stays the model's (see below).
- **The bundled day ages.** `src/data/day-2026-12-13.json` is a fixed date, and it is now the
  fallback and the only day with both curves; the card plans tomorrow from the live request when it
  can, and from the price forecast when the curve is not out yet. `npm run fetch:day -- --date
  <today>` still refreshes the bundle, and a judge offline sees the bundled day labelled as the
  sample one.
- **The metered background takes each cycle out at one usual hour per appliance** for the whole year,
  because a meter of totals cannot say which peak was the wash. A household that moves its wash every
  week keeps some of it in the background (the quiet floor stops the rest), and a car charged outside
  its 17:00–07:00 window pulls the detection to the wrong hour inside the window — both overstate the
  background, which is the safe direction for a fuse but not an exact one.
- **The rules contradict themselves on the registration date** (28 December on the theme page, 9
  November 2025 in the rules). Not blocking, but confirm by email before the deadline.
- **How the 2027 tariffs will look.** Everything is dated so a January update is mechanical.
- **Whether a household's own meter export arrives in 15-minute or hourly steps** often enough to
  matter. The importer can resample hourly to four equal slots, which is wrong for a heat pump but
  better than refusing the file.
