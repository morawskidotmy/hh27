# Decisions

Dated entries, newest last. Each records what was decided, why, and what it costs. Do not
reopen one without a new fact: append a superseding entry instead.

## 2026-12-14 — One product: Przesuń Prąd

**Decision.** Build a single household energy planner, not a platform with modules.

**Why.** The rubric gives 10 of 18 points to social usefulness and the idea, and the
competition is one team over seven weeks. A sharp product that answers two questions beats
a broad one that answers none.

**Cost.** We give up the "community", "industrial" and "education game" framings in the
competition's area list. They stay as a later mode or a lesson plan, not as scope.

## 2026-12-14 — No runtime dependencies, no build step

**Decision.** Vanilla ES modules in the browser. No framework, no bundler, no npm packages
at runtime. Node's built-in test runner for tests, and a 40-line static server for
development.

**Why.** Three reasons that reinforce each other: the rubric scores speed explicitly
(*responsiveness — in the sense of speed of operation*); the rules allow ten minutes for
installation and a clean clone that needs no install beats that by a wide margin; and an
unattended loop is less likely to break on a dependency bump than on its own code.

**Cost.** No component model, so rendering is explicit `innerHTML` from template strings.
Acceptable for one page. If the UI grows past a few screens this decision should be
revisited, and the way to revisit it is a new entry here.

## 2026-12-14 — Static hosting, no backend

**Decision.** The whole product is files. Deployment is GitHub Pages.

**Why.** No accounts, no database, no personal data leaving the browser. It also removes a
whole class of failure from a competition submission: nothing to keep running in February.

**Cost.** No cross-device sync and no server-side aggregation. The scale view is therefore a
simulation, clearly labelled as one.

## 2026-12-14 — Bundle data snapshots; never fetch at runtime

**Decision.** A refresh script pulls PSE prices, PSE load and the Polish generation mix, and
writes CSV/JSON into `src/data/`. The app reads only those files.

**Why.** The product must work in a classroom with no network, must not depend on a third
party staying up during judging, and must be reproducible: the same file gives the same
number on every machine.

**Cost.** Data ages. Every dataset carries its fetch date, and the interface prints it.

## 2026-12-14 — Price first, carbon second

**Decision.** The headline claim is always money. CO₂ appears as a secondary estimate with
a stated method, and the interface says that enough load shifting moves the signal itself.

**Why.** arXiv:2504.07248 shows that average carbon-intensity signals are a weak guide to
actual emission reduction. Claiming carbon savings we cannot prove would be the easiest way
to lose a jury of experts, and the money is real regardless.

**Cost.** A weaker climate story in the pitch. Worth it.

## 2026-12-14 — A deterministic optimiser, and a small forecast

**Decision.** Scheduling is solved exactly (scan over feasible windows, later a
capacity-constrained dynamic program). Forecasting is a small model fitted offline, with
coefficients committed.

**Why.** arXiv:2609.14776 measured a persistence-forecast MPC at 99.2% of a perfect-foresight
optimum while a reinforcement-learning agent did worse than no storage at all. The last
0.8% is not worth losing the ability to explain every decision.

**Cost.** No claim of "AI" in the fashionable sense. The bonus criterion names predictive
algorithms and big data as well, and both are genuinely present.

## 2026-12-14 — 15-minute slots as the base resolution

**Decision.** Internally everything is a quarter-hour slot, 96 per day, 35 040 per year.

**Why.** It is the native resolution of the Polish day-ahead price and of the settlement
period for imbalance. Downsampling to hours would hide the midday solar dip that makes the
product interesting.

**Cost.** Every dataset must be resampled to 15 minutes, and the year is 35 040 numbers per
series. Both are cheap.

## 2026-12-14 — An overnight window wraps past midnight

**Decision.** A load whose deadline is earlier on the clock than its start (a car available
from 17:00 until 07:00) is scheduled on a cyclic day, not clamped to midnight.

**Why.** The first prototype clamped it, and the car was therefore scheduled into the most
expensive evening hours — the exact mistake the product exists to prevent. Found by looking
at the rendered plan, not by a test.

**Cost.** Slot arithmetic needs a modulo path, and tests must check containment on a cycle.

## 2026-12-14 — The tariff audit is labelled "at unchanged consumption"

**Decision.** Every counterfactual bill says *przy niezmienionym zużyciu* and the interface
shows the saving that becomes available once behaviour changes, separately.

**Why.** arXiv:2202.05517 is about exactly this bias: a household on a new tariff behaves
differently, so a forecast from old data is optimistic. Stating the assumption is cheaper
than being caught by it.

**Cost.** Two numbers where one would be punchier.

## 2026-12-14 — Two distribution operators first

**Decision.** Transcribe tariff tables for Tauron and PGE first, behind a data shape that
takes the rest.

**Why.** They cover the largest share of households, and five operators times five tariff
groups is a transcription job that would eat a week.

**Cost.** A household served by Enea, Energa or Stoen sees fewer options until the table is
extended. The interface must say which operators are covered rather than pretending to be
complete.

## 2026-12-14 — One dense codec and one timeline for both bundled years

**Decision.** The price year and the load year are the same file shape: one value per
quarter-hour, no timestamps, the header carrying `start-utc` and `step-minutes`. One codec
in `src/lib/series.js` parses and writes both, one fetch routine in `scripts/lib/pse.mjs`
builds both, and one spot checker in `scripts/lib/spot-check.mjs` verifies both. Each
dataset keeps its own parser name (`parsePriceCsv`, `parseLoadCsv`) and refuses the other's
column.

**Why.** `kse-load` has exactly the price endpoint's awkwardness: `dtime_utc` marks the end
of the period, a range query stops at 100 rows, and the local labels are wrong on the two
days the clock changes. A copy of the fetch script would have been a second place for an
off-by-one slot. Sharing the timeline also buys the property the scale view needs — slot
*i* is the same quarter-hour in both files — and a test now asserts the two series start at
the same instant and have the same length. The refactor was proved neutral by regenerating
the price year and diffing: identical except the `fetched` timestamp.

**Cost.** The value array is called `values`, not `prices`, so a reader of the price file
loses a domain name in the code. Two small script-side modules to import.

## 2026-12-14 — Polish interface, English code and documents

**Decision.** All user-facing copy in Polish. Identifiers, comments, commits and docs in
English.

**Why.** The competition is Polish and the jury reads Polish. The repository is also the
loop's memory, and English keeps it consistent with the research it cites.

**Cost.** Two vocabularies to keep in sync. The Polish labels live in one place per screen.

## 2026-12-14 — A dense UTC price series; timestamps are not stored

**Decision.** `src/data/prices-2025.csv` holds one price per row and nothing else. The
header records `start-utc` and `step-minutes`; slot *i* starts at
`start-utc + i × step-minutes`. The series is dense: every quarter-hour from local
2025-01-01 00:00 to local 2026-01-01 00:00 is present, and a slot PSE does not report is
carried forward and counted in the header (`filled: 0` today).

**Why.** Three reasons. A dense series makes "no gaps, no duplicates" a property of the
file's shape rather than a claim someone has to audit. It costs 239 kB instead of 1.4 MB
for the same year, which matters on a phone and on a cold cache. And the timeline is UTC,
so the two days the Polish clock changes are ordinary 92- and 100-slot stretches of one
contiguous series instead of a special case in every loop. PSE's own local labels are
unreliable (`02a:15` in the repeated hour), so `dtime_utc` is the only field we trust.

**Cost.** A file of bare numbers cannot be read by eye, and an off-by-one slot shift is
invisible to a human. Two guards: `npm run verify:data` re-fetches four days from PSE and
compares to the grosz, and `test/data.test.js` pins the year's extremes, its mean, the
negative price of 2025-01-01, and the slot count of every local day.

## 2026-12-14 — The Polish clock rule is implemented, not imported

**Decision.** `src/lib/warsaw.js` computes the Europe/Warsaw offset from the EU rule (last
Sunday of March 01:00 UTC to last Sunday of October 01:00 UTC) instead of going through
`Intl.DateTimeFormat` or the host's tz database.

**Why.** The same function has to give the same answer in Node, in a browser, in a test
and on a machine whose tz data is a year old. The rule is four lines and it is stable. It
also lets a quarter-hour be converted to local time by arithmetic, 35 040 times a year
replay, without constructing a formatter per call.

**Cost.** If the EU ever abolishes the clock change, this file is wrong and the tz
database would have been right. The rule is tested at the transitions of three different
years, so the failure would be loud rather than silent.

## 2026-12-14 — Carbon is a lifecycle estimate of the domestic mix, bundled as one series

**Decision.** For every quarter-hour, compute the grid's intensity as the output-weighted
average of published lifecycle emission factors over the fuels energy-charts reports, and
bundle only the resulting 35 040 values (`src/data/carbon-2025.csv`), not the mix.

**Why.** The household decision needs a number per slot, and the average of what is running
is the only figure we can compute from data we can cite. The factors come from two tables
that fit in the file header — IPCC AR5 Annex III medians for everything, UNECE 2021 for the
two coal grades, because AR5's single "Coal — PC" row cannot separate lignite from hard
coal and coal is half of Polish generation. Bundling the intensity instead of the mix keeps
19 MB off the phone and out of the repository.

**Rejected.** *Marginal emissions* — which plant would have ramped — needs a merit-order
model we cannot validate against anything, and arXiv:2504.07248 shows average signals are
weak proxies for actual reduction anyway; the number is therefore labelled an estimate and
never leads a screen. *Direct combustion factors with assumed Polish plant efficiencies* —
the same order of magnitude, but it adds an unverifiable efficiency assumption per fuel
where a published lifecycle median needs none. *A single source for all fuels* — simpler to
explain, but AR5's 820 for all coal would put the year at 543 g/kWh, which is below every
published estimate for Poland.

**What the year says, and it changes the pitch.** The night is as dirty as the evening
(721 against 711 g/kWh) and the clean hours are the solar ones (534 at midday), while the
cheapest hours are the solar ones too: price and intensity correlate at r = 0.67 across the
year. So a plan that follows the money usually follows the carbon, and the złoty/CO₂ slider
earns its place only where they part — which is a more honest claim than "cheap is clean",
and a more interesting demo than a trade-off that does not exist.

**Cost.** The absolute level is a methodological choice: our 656 g CO₂eq/kWh for 2025 sits
11% above Ember's 588.6, and a juror who checks will find the gap. The file header, DATA.md
and the test that keeps us within 20% of Ember all state it rather than hide it. Net imports
are excluded, so this is the domestic mix, not what a household actually consumed.

## 2026-12-14 — The operator owns the zone hours, the seller owns the price

**Decision.** `src/data/tariffs.json` keeps one zone schedule and one network price list per
*operator* group, and one energy price list per *seller* group. A seller names the operator
it sells on, and only that pairing is ever billed.

**Why.** A household cannot choose its distribution operator: it is wherever the house is.
The operator owns the meter and publishes the hours a zone covers; the seller prices the
same zones. That is why the two sellers' G11 prices differ by 2 grosze per kWh while the
two operators' network charges differ by 10 grosze — the choice a household actually has is
much narrower than a table of six tariffs suggests, and the data shape should not let the
code forget it.

**Cost.** A seller cannot be priced against a foreign operator, so the audit compares within
an operator for the real choice and across operators only as information. `resolveTariffs`
refuses a seller naming an operator it does not have, and `billFor` refuses a zone it has no
price for rather than producing a `NaN` bill.

## 2026-12-14 — Zones are wall-clock hours; the meter clock is a stated assumption

**Decision.** A zone boundary is a Europe/Warsaw wall-clock hour. `zoneAt` reads the local
date, weekday, holiday and clock time of a slot and nothing else.

**Why.** Both 2026 distribution tariffs say the metering clocks are set to winter time and
not changed during summer time, *unless* the control device keeps zone hours through both
(TAURON §3.2.2, PGE §2.2). The literal reading shifts every zone boundary an hour later on
the wall clock for the summer half of the year. We model the other branch, because a
household on any of these tariffs that also wants a dynamic contract needs a remote-read
meter, and those maintain the hours themselves. It is also the reading a person uses when
they decide whether to start the washing machine now, which is what the product is for.

**Cost.** For a meter that really does stay on winter time, every summer zone assignment is
an hour off, and the bill with it. The change is one line in `zoneAt` (compute the offset as
a fixed 60 minutes) and is not made yet. If a user reports that their meter disagrees with
the plan, this is the first thing to check, not the last.

## 2026-12-14 — G13, the dynamic contract and three operators wait, for stated reasons

**Decision.** The first audit covers G11, G12 and G12w for Tauron and PGE. G13, G12n,
G12as, G12e and G14dynamic, and the Enea, Energa and Stoen areas, are not transcribed yet.

**Why.** G13 is a third zone with its own seasonal hours and buys a household almost nothing
over G12w; it is transcription work, not insight. The dynamic contract is the opposite — it
is the product's headline — but it is priced off TGE's RDN Fixing I, and what we bundle is
PSE's RCE, which is a day-ahead index derived from the same market but not the same series.
A dynamic figure built on RCE would sit in the headline with an error nobody can size, and
the distribution side is G14dynamic's four usage classes, which is a second mechanism. It
needs its own iteration and its own entry here.

**Cost.** The audit's best tariff is a regulated one for now, and the interesting claim —
that a household which moves load beats every regulated tariff — waits one iteration. The
interface must say which operators and groups it covers rather than implying it is complete.

## 2026-12-14 — The household is a model of components, anchored to GUS

**Decision.** Eight answers become 35 040 quarter-hours by summing components that each have
an annual budget and a shape in time: the always-on background (fridge, standby, lighting,
electronics, cooking), hot water, space heating, the car, and the laundry. The budgets come
from appliance arithmetic written next to each constant — a fridge-freezer at 0.77 kWh a day,
a wash at 0.9, 30 litres of hot water a person a day from 10 to 55 °C, 85 kWh of heat per m²
a year in a house at a heat pump's SCOP of 3.2. The total is then checked against GUS's 2024
survey (2 000 kWh median, 2 578 mean, 35.8 kWh per m² in a city flat against 25.1 in a
house), and `test/profile.test.js` keeps every size from one to five persons, in both a flat
and a house, within 15% of a reference of `900 + 480 × persons`.

**Why.** The audit's whole claim is that the *shape* decides which tariff is cheaper, so the
generated year has to carry a shape that is plausible hour by hour: an evening peak, a quiet
night, a winter that a heat pump makes three times heavier than summer, and a car that
charges when it comes home. A single annual figure cannot do that. Building the year from
components also makes the number explainable — the report can say *what* uses the
electricity — and it makes a wrong coefficient fail a test instead of moving every bill in
the product by a few percent.

**Rejected.** *Scaling one published annual kWh figure by one hourly shape* — the same shape
cannot be right for a flat of four and a house with a heat pump, and the heat-pump shape is
the one the second persona buys the product for. *Asking for the annual kWh as the only
input* — it is the one number a household knows from its bill, which is why `--kwh` still
scales the generated year, but a total alone prices a flat tariff and nothing else. *A model
fitted on smart-meter data* — no public Polish household load at 15 minutes is bundled, and a
fitted model could not be read out loud on the "Dlaczego" screen. *Using URE's 0.9198 zł/kWh
average price as the target* — it is a price, not a consumption, and against the 2026
tariffs it would have put every generated bill 20-30% away from its own reference.

**Cost.** Every coefficient is a stated assumption, and a household whose habits differ from
the model's will see a wrong annual total; the meter import in `PLAN.md` is the fix, and the
interface labels the profile as an estimate until then. The shape is hourly, so quarter-hour
values are steps, which is invisible in a bill but visible in a chart. Two things are
deliberately left out of the money: PV counts only the self-consumed part of production, so
a prosumer's net-billing credit is missing, and the car charges in the evening, which is the
"unchanged consumption" baseline the audit is built on rather than a good habit.

## 2026-12-14 — The report is the first screen, and the answers sit beside it

**Decision.** The page opens on a two-column layout at 980 px and wider: the eight questions on
the left at a fixed 360 px, the year report on the right. Below 980 px the two stack, questions
first. The report leads with one sentence that carries a złoty figure and the *przy
niezmienionym zużyciu* label, then four figures, then the ranked tariffs.

**Why.** The product's whole claim is a number, and a number below the fold is a number nobody
reads. Stacked, the questionnaire pushed the headline to 946 px in a 900 px viewport; side by
side it lands at 316 px and the label at 468 px, so both are on screen before anyone scrolls,
and changing an answer moves a figure the person is already looking at. The same shape is what
a calculator looks like, which is what this is.

**Cost.** On a laptop the right column is about 620 px wide, so the zone-share column of the
tariff table is the first thing to go when the window narrows. On a phone the form is still
above the report, because there is nowhere else to put it; the report is one scroll away, and
the demo on a phone starts with the two answers that matter (people, heat pump).

## 2026-12-14 — One audit engine for the page and the terminal

**Decision.** `src/lib/audit.js` holds the ranking, the headline sentence, the fairness panel and
the CO₂ figure. The page calls it; `scripts/audit.mjs` calls it; `test/audit.test.js` calls it.
The screen has no arithmetic of its own.

**Why.** A number on a slide and a number on a page that disagree is the failure mode of every
comparison tool, and this project quotes its figures in `PLAN.md`, in `DECISIONS.md` and in the
pitch. One engine also means one place to test the assumption label: the sentence builder is the
only thing that writes *przy niezmienionym zużyciu*, so the CLI and the page cannot word it
differently.

**Cost.** Polish copy for the report lives in `src/lib/audit.js` as well as in `src/app.js`,
which splits the "one place per screen" rule across two files. Accepted because the sentence has
to travel with the number it describes.

## 2026-12-14 — The fairness view is a fixed panel of eight households

**Decision.** `FAIRNESS_PANEL` names eight representative households — one to five persons, a
flat and a house, district heat, a heat pump, resistance heating, a car, panels — and every
candidate tariff is priced for each of them at unchanged consumption against the household's
current tariff. The report says how many would pay less and names the ones that would pay more.

**Why.** A tariff that is cheaper for the household on screen can be dearer for its neighbour,
and a report that hides that is a comparison site. The panel makes the claim checkable and
finite: eight rows a reader can reason about, no fitted model to trust. It also produces the
honest version of the recommendation — on the 2026 TAURON table G12w is dearer for nobody in
the panel, while G12 is dearer for the five-person flat that cooks on gas, which is the kind of
statement a jury can verify from the same table.

**Rejected.** *A single "average household"* — the average is exactly the shape no zone tariff
rewards. *A fitted distribution of households* — no public Polish 15-minute load sample to fit
on, and a distribution would turn a sentence into a confidence interval nobody reads.
*Omitting the current tariff's own row* — it is the reference the other rows are measured
against, and saying "your tariff, the comparison" costs one line.

**Cost.** The panel is a model of households, not a survey, so the counts are indicative. The
page says "panel ośmiu typowych gospodarstw" rather than "gospodarstwa w Polsce", and the panel
lives in one exported constant so it can be widened when a real sample arrives.

## 2026-12-14 — The local calendar is computed once per timeline

**Decision.** `src/lib/calendar.js` turns a timeline into typed arrays of month, minute of day,
weekday and a non-working-day flag, in one pass, cached by start, step and length. `zoneAt`
keeps its single-instant signature and reads one entry; `zonesFor(option, timeline)` builds the
zone of every slot once, and `billFor` takes that array as `settings.zones`.

**Why.** The report prices one household under three tariffs and eight more households under
those three: 30 bills, each doing 35 040 date conversions. With `Date` and string formatting a
bill cost 186 ms and the fairness panel would have blocked the page for six seconds. The
calendar is civil-day arithmetic plus the Europe/Warsaw offset, so a bill is now about 2 ms and
one answer change recomputes the whole report in 37 ms in the browser.

**Why the calendar is not a hidden cache inside `billFor`.** Two resolved options can share an
`id` across datasets — the tests build a deliberately broken copy of a tariff — and a cache
keyed by that id would serve the wrong zones. The zone array is an explicit argument, so a
caller that wants the speed-up says so, and `test/audit.test.js` checks that billing with the
shared array equals billing without it.

**Cost.** One more module between `warsaw.js` and `tariff.js`, and a second way to ask for a
zone (`zoneAt` for one instant, `calendarFor` for a year) that a reader has to keep apart.
`test/calendar.test.js` compares both to the readable functions slot by slot, which is the
guard that makes the split safe.

## 2026-12-14 — Four-digit numbers are grouped, against CLDR's Polish default

**Decision.** Every figure goes through `src/lib/format.js`, which formats with
`useGrouping: 'always'`, so a bill prints **3 336,44 zł** and not **3336,44 zł**.

**Why.** CLDR leaves a four-digit number ungrouped in Polish, which is defensible typography and
unreadable in a column of bills — and the audit CLI already grouped, so the page and the
terminal disagreed on the same figure. One convention in the terminal, on the page and in the
documents is worth more than the nicety.

**Cost.** A Polish typographer could object to the space in a four-digit number. The figures are
still correct to the grosz, and `test/audit.test.js` pins the headline string.

## 2026-12-14 — The dynamic contract is an energy price on the household's own network group

**Decision.** `src/data/tariffs.json` keeps TAURON's dynamic cennik in a `dynamic` block on
the seller, not in `groups`: the index (RDN Fixing I), the seller's addition (8,42 gr/kWh
netto, which is the published 0,1097 zł/kWh brutto once excise and VAT are counted), and the
cennik's minimum price on the monthly average. `dynamicOptionFor` pairs it with the network
group the household already has, `billFor` takes the index series as `settings.index`, and the
audit shows it as a fourth row. PGE gets no row, because two sources disagree about its
addition.

**Why.** A dynamic contract is an *energy* contract: the household keeps its distribution
group and changes how the energy is priced, which is what the sellers' own pages describe. A
model that made it a seventh tariff group would have had to invent a network side. The
alternative — pricing the operator's G14dynamic group, whose four classes run from 0,0224 to
2,3756 zł/kWh netto — is the more interesting number and the one the concept asks for, but
its zone hours are published by PSE in *Energetyczny kompas* a day ahead and change daily.
We do not bundle that history, and a made-up schedule would put a factor of a hundred inside
a headline figure. The four classes are transcribed anyway, with the reason they are not
billed, so the next iteration can pick them up the moment the compass history is bundled.

**Why the markup reconciles to the grosz.** The seller publishes one number a household can
check: 0,1097 zł/kWh brutto over the exchange price. Our chain charges the markup netto and
adds excise as its own line, so the transcription is right only if
(0,0842 + 0,005) × 1,23 = 0,109716. `test/dynamic.test.js` asserts it to four decimals. The
reading — that the published brutto figure already contains excise — is the conservative one:
if the cennik means something else, our dynamic bill is 6,1 gr/kWh too cheap, which
understates the gap we report rather than overselling the product.

**Rejected.** *Estimating the difference between PSE's RCE and TGE's Fixing I* — the two are
the same day-ahead market but different published series, and nothing in the repository can
size the gap; the report says so in one sentence instead. *A fixed four-zone schedule for
G14dynamic taken from a comparison site* — it would look like data and would be a guess.
*A single "dynamic" row that ignores the network group* — then the bill would not add up
against any invoice the household receives.

**What the year says.** At unchanged habits the dynamic contract is dearer for every one of
the eight panel households, from 114,95 zł to 1 685,61 zł, and 288,20 zł for the flat of
four. Its kilowatt-hours would buy at 494,16 zł/MWh against the year's 441,87. That is not a
disappointment, it is the target: the report now names the amount load shifting has to win
back, and the scheduler can be measured against it instead of against an assumption.

**Cost.** The dynamic row is TAURON-only, so a household on PGE sees three rows where its
neighbour sees four, and the interface has to stay honest about why. The index is a 15-minute
series while the contract settles hourly; the audit prices both and they agree to the grosz
only because the generated profile is hourly, which is a property of the model rather than of
the contract, and the report says exactly that.

## 2026-12-14 — A load is an energy budget with a peak, and the fuse sees the peak

**Decision.** `src/lib/schedule.js` describes a flexible load as one cycle: `kwh` of energy,
`peakKw` for its first `peakMinutes`, and a `minutes` run that ends at a deadline. The wash is
0.9 kWh with a 2 kW heater for its first quarter-hour over two hours, the dishwasher 1 kWh and
1.8 kW, the car 18 kWh at 7.4 kW for two and a half hours. The scheduler prices the energy and
constrains the peak.

**Why.** The two numbers answer two different questions and the product needs both. The bill
sees kilowatt-hours, so a load that claimed 4 kWh per wash would have made the plan's saving
four times too large and put the flexible load at 1 300 kWh a year in a household whose whole
appliance budget is 380. The fuse sees the heater, so a load modelled as its average — 0.45 kW
across a wash — would never bind and the "shared fuse" claim would be decoration. Splitting the
cycle into a peak and a tail is the smallest model that is honest about both.

**Cost.** A cycle's shape is an assumption, not a measurement: a real wash draws its heater in
bursts and a real car tapers. The energy is the number the report already uses (a wash is
`55 kWh × people` a year, so a household of four moving everything it can is moving 380 kWh,
which is exactly the profile's appliance budget), and the peak is the appliance's rating. The
shape is one array, so a better one is a one-line change.

## 2026-12-14 — The connection is the household's, and a car is why it changes

**Decision.** `connectionKw(answers)` gives a flat 5.75 kW (single-phase 25 A), a house 11 kW
(three-phase 16 A), and any household with a car 11 kW, because a 7.4 kW charger is not
installed on less. The scheduler takes it as a hard cap on the background plus every planned
load, and the page prints which connection it used and why.

**Rejected.** *One global fuse setting* — a flat of four and a house with a heat pump and a car
do not have the same connection, and a single number would have made the constraint either
vacuous or impossible. *A fuse the user types in* — one more question in a questionnaire whose
point is that eight answers are enough, for a number the answers already imply. *Ignoring the
background* — the house draws about 2 kW in a winter evening, which is most of the difference
between a plan that fits and one that does not.

**Cost.** The figures are stated assumptions rather than measurements, and a household whose
connection differs will see the wrong constraint. The answers do not ask about the connection,
so the mapping is a model; it is printed next to the plan, and `--fuse` overrides it in the CLI.

## 2026-12-14 — The scheduler is an exact search; the year is solved a day at a time

**Decision.** `schedule()` walks each load's feasible starts in cost order, with the sum of the
remaining loads' own cheapest starts as a bound, and returns the cheapest combination that fits
both the window and the fuse. It is exact: `test/schedule.test.js` compares it to a brute force
over every combination of starts on the bundled day at four fuse sizes. `planYearFor()` runs one
such solve per day, on the day's slice of the year, with the background and the previous nights'
placements already in the usage array.

**Why.** Three loads and about sixty feasible starts each is a space a laptop can search
exhaustively, so there is no reason to approximate. The bound is what makes it fast: the first
solution found is already near-optimal, and every branch that cannot beat it is cut. The year is
not one giant search — 1 095 loads over 35 040 slots — because a day's loads only interact with
the same day and the night before, and the car's window crosses midnight into a range the next
morning's solve can see.

**Rejected.** *A dynamic program over slots with the set of loads placed so far* — the state
explodes as soon as a load can start anywhere in a sixteen-hour window, and the bound-pruned
depth-first search is both smaller and easier to explain. *An epsilon tie-break that prefers a
lower peak among near-equal costs* — it would have stopped both appliances landing in the same
cheapest quarter-hour, which is what the page shows on the bundled day, but it makes the
"exact" claim fuzzy for a cosmetic gain. The plan is allowed to raise the household's own peak
as long as it stays under the fuse; what matters nationally is that the load leaves the evening,
and it does.

**Cost.** The year is greedy across days: a charge placed at 03:00 can make the next morning's
wash more expensive than a jointly optimal plan would have. The gap is unmeasured and small —
the car charges every third night — and the alternative is a model nobody can read out loud.
A day with no feasible placement is reported as `infeasibleDays` rather than silently dropped.

## 2026-12-14 — The plan is priced on the flexible loads, and the whole bill is the audit minus that

**Decision.** `planYearFor` returns the kilowatt-hours the cycles put in each slot for the usual
times and for the planned ones, and `billPlanYear` bills both under each candidate tariff. The
saving is the difference between those two bills. The whole household's bill after the plan is
the audit's bill for the same tariff minus that saving, because the rest of the house does not
move.

**Why.** The alternative — rebuild the household year as "everything except the flexible loads,
plus real cycles" — puts a different year in front of the report: the profile smears the
appliance budget across the evening, so a re-synthesised year priced under the dynamic contract
came out 31 zł away from the figure the report prints for the same household, and a reader who
checked would have found two answers. Measuring the cycles and subtracting is exact: the fixed
part is identical in both arms of the same tariff, so the difference in the flexible loads is
the difference in the bill.

**Cost.** The plan's figures are about the flexible loads, not the household, and the page has
to say so: it prints the cycles, their energy and the saving, and the report keeps the bill.

**What the year says, and it is not what the pitch assumed.** Moving the flat of four's wash and
dishwasher is worth 205,07 zł a year on the dynamic contract, which is 71% of the 288,20 zł that
contract adds at unchanged habits: it does not pay for the contract, and the dynamic row stays
dearer than G11 while G12w stays cheapest. The heat-pump house with a car recovers 91% of its
1 048,76 zł premium and is still 98,81 zł short. Priced across all eight panel households with
their own plans, the dynamic contract loses to G11 for every one of them — the closest is the
five-person flat that cooks on gas, **0,03 zł** short — and every one of the eight lands on G12w.
So in 2025 the dynamic contract did not win for any household we model, even with a plan: the
evening was too expensive against the regulated price lists. The report says that instead of
promising a tariff the data does not support. What the plan does buy is real — 205 zł for the
flat, 979 zł for the house, and the house's usual evening no longer breaks its own fuse — and a
year in which the exchange is calmer, or a household with more flexible load, would move the
answer. That is a sentence the audit can print when the data changes, because it is computed.

## 2026-12-14 — GitHub Pages serves the branch, and the app has a public address

**Decision.** The site is published from `main` at the repository root, with no build step and
no workflow: <https://morawskidotmy.github.io/hh27/>. The address is in `README.md`.

**Why.** The submission needs an app link, and it is the one item in the plan whose absence
blocks everything else. The product was designed to be static files — vanilla modules, no
bundler, relative paths, data bundled under `src/data/` — so publishing it is a setting rather
than a pipeline, and a pipeline would be a second thing to keep green. Publishing early also
means every later iteration is visible at the link without another step, and a broken asset
path fails now rather than in the week of the deadline.

**Cost.** The live site is the development version, and the footer says so. GitHub Pages serves
every file on the branch, so `scripts/`, `test/` and `docs/` are public too: they contain no
keys and no personal data, and the research notes are part of the entry. The build is
asynchronous, so a push is not visible for a minute or two, and a juror who opens the page in
that window sees the previous version.

**Rejected.** *A GitHub Actions workflow that uploads a filtered artifact* — one more file that
can break, for a deployment that needs no transformation. *Netlify, Cloudflare Pages or Vercel*
— another account, another vendor and a build step, for the same files. *A custom domain* —
it buys nothing a jury can see.

## 2026-12-14 — The scale view measures the relief, not the record peak

**Decision.** `src/lib/scale.js` multiplies the household's own year plan by 1 000, 10 000 or
100 000 and subtracts it from the bundled PSE load year slot by slot. The headline is the
**biggest momentary relief** — the quarter-hour of the year in which those plans take the most
load off the grid — read against the mean load the country draws at that time of day. The
record evening of the year is reported next to it with what the plans do there.

**Why.** The obvious number — how much lower the national peak becomes — is zero for every
household we model, and not because the plans are worthless. The record evening of 2025 peaked
at **17:00** (25 211 MW on 24 November) and the household's cycles run at 18:00-20:00, so
subtracting its load from the record slot is subtracting nothing and calling it a saving. The
annual mean evening profile peaks at **19:30**, which is exactly where the wash is; the typical
evening, not the record, is the one a household can affect. So the view reports the relief at
its own maximum (203 MW for a hundred thousand flats of four, 923 MW with a car) against the
mean load at that hour (20 221 MW), and states in the same card that the record stays
untouched. That is the honest version of the concept's "what a thousand households removes from
the evening peak", and it teaches something the pitch needs anyway: whether a shift helps
depends on *when in the evening* the load was.

**Rejected.** *The drop of the record peak* — zero, and it would look like a broken control.
*A percentile of the evening loads* — a defensible capacity-planning number that nobody can
check against a bill or a chart. *Scaling the national curve by the household's share of all
15 million* — that assumes the country is made of this household, which is the fantasy the
fairness panel exists to avoid. *A chart of the relief* — 203 MW on a 20 000 MW curve is a
tenth of a millimetre; the number is the picture. *A count the user types* — three stops cover
a village, a town and a city, and a free number invites 15 million households with a heat pump.

**Cost.** The relief is a simulation of one household type repeated: the rest of the country
stays where it is, and at a hundred thousand households the night's price and carbon would move
too, which the card says. The peak of the relief is the household's own overlap — the wash and
the dishwasher at 20:00 — so the headline is about the moment these households draw most, not
about the system's worst quarter-hour; the note under the card names the record so the two are
never confused.

## 2026-12-14 — The household's own meter replaces the model, on the same weekday and the nearest day

**Decision.** `src/lib/meter.js` reads a CSV export from the household's meter into the same
35 040 quarter-hours the audit prices, and every bill on the page is then priced off that year
instead of the generated one. A measured day is placed on the timeline by its **weekday and the
nearest day of the year**; a file that covers less than 300 days keeps the meter's daily shape
and borrows only the **season** from the model, and the year is normalised so its total is what
the meter says a year is worth. The page reads the file in the browser, `npm run audit -- --meter`
does the same in the terminal, and `src/data/meter-sample.csv` is a labelled synthetic export so
a reader without a meter can try it.

**Why the profile was the weakest claim in the product.** The audit's whole argument is that the
*shape* of a year decides which tariff is cheaper, and until now that shape came from eight
answers. `DECISIONS` already said the meter import was the fix; the risk table in `CONCEPT.md`
lists "a generated profile is not a real house" as the credibility risk. A household that
downloads its own export from the seller's portal gets its own bill, not a plausible one, and the
cost of asking is one file.

**Why same weekday and nearest day, rather than by index or by month.** A tariff's zones depend on
the weekday — G12w is cheap all weekend — so a shape shifted by a day would misprice exactly the
thing the product measures. Mapping by the *nearest measured day with the same weekday* keeps both
the weekday and the season, reproduces a full-year export slot for slot (the nearest day of the
same weekday is the same day), and degrades gracefully: a month's export lends its own days to the
rest of the year rather than being dropped. `test/meter.test.js` pins the property that makes it
matter: a file whose Sundays are idle produces a year in which no Sunday borrows a working day.

**Why a partial file keeps the model's season and not the file's.** A 60-day November export says
nothing about July, and scaling the whole year by one factor made the summer look like November —
the first implementation did exactly that, and a heat-pump house came out with a winter/summer
ratio of 1,04 against the model's 2,8. So the borrowed day is scaled by how much heavier the model
says the target date is than the borrowed one, and the year is then normalised to the calibrated
total. The result: the meter's daily shape, the model's season, the meter's level. At 300 days the
season factor is one by construction, so a full year passes through untouched — one code path, two
behaviours, and the page prints which one it is in.

**Why the calibration is anchored to the model's total.** A partial file's mean day times 365 is
wrong for anything seasonal: the sample export covers September to December, so its mean day is
heavier than its year. The model already knows the household's season from its answers, so the
calibration is *the model's annual total, times how much heavier the measured days were than the
model's own on the same calendar days*. A household using 30% more than its answers suggest gets
30% more, and a household that matches them gets the model's total — which the test checks by
importing the model's own winter days and expecting the model's year back within 6%.

**Why photovoltaic self-consumption drops to zero on a metered year.** A meter measures the
electricity imported from the grid, so the panels' contribution is already inside the file.
Subtracting the modelled self-consumption a second time would price a house that does not exist.
The answers still drive the flexible loads, the connection and every label; the panel's help text
says why the panels stop being subtracted.

**Rejected.** *Requiring a full year* — the honest requirement, but a household that has three
months of history is exactly the household that has never compared tariffs, and refusing the file
teaches it nothing. *Treating the file's range as the year and aligning by row index* — a day
shift, and no answer for a range that starts on a Tuesday. *Guessing the unit from the magnitudes*
— a factor of four sits between kWh and kW, and a wrong guess would be invisible; the header is
read instead, the assumption is printed under the picker, and the page shows what it understood
before a złoty figure is believed. *Summing the repeated hour in October* — a local-clock export
has two rows for 02:15 on the last Sunday of October and the timeline has two slots for it; the
rows are averaged, which loses one hour of one night a year instead of doubling it. *Refusing a
cumulative register* — some portals export one, and the difference is four lines.

**Cost.** The mapping is a model of where a measured day belongs, and a household whose weeks
differ from its months will see a year that is neither. The component split stays the model's
(scaled to the measured total), because only the model knows what share of the house can move,
and the year plan's fuse still uses the model's background — noted as an open question in
`PLAN.md`, since a meter measures the flexible loads too and adding real cycles on top would
count them twice. A metered year also stops the report from claiming the panels, so a prosumer's
net-billing credit is still missing from the money, as it was before.

## 2026-12-14 — The second objective is a shadow price, and the slider is its range

**Decision.** `src/lib/schedule.js` takes a `carbon` series (g CO₂eq/kWh per slot) and a
`carbonPrice` (zł per kg), and minimises `prices[i] + carbonPrice × carbon[i]`. The price is
PLN/MWh and the intensity g/kWh, so the sum needs no conversion factor. The search stays exact
for that one number, and the answer still reports the money and the kilograms separately.
`src/lib/tradeoff.js` turns a slider position into the price: `t × (price spread ÷ carbon
spread)`, so at 0 the plan follows złoty and at 1 a kilogram is worth as much as the whole
price range over the whole carbon range. Among plans that tie at the shadow price, the search
keeps the one with fewer grams, which is what makes the plan move monotonically as the slider
does. The day card, `npm run plan` and `test/tradeoff.test.js` all read the same module.

**Why a shadow price rather than a weighted score.** A blend of `price + w × carbon` needs a
weight with no unit and no sentence; a shadow price is złoty per kilogram, a number a person can
argue with, and it makes both ends of the slider explainable in one line each. It also keeps one
exact search instead of two code paths, and the monotonicity the slider needs follows from the
search being exact for each price rather than from a claim about the data. `test/tradeoff.test.js`
checks that monotonicity over five stops of the year, because the year is 365 coupled solves and
the theorem covers one.

**What the data says, and it is not a trade-off to sell.** On the bundled day, 2026-12-13, the
cheapest quarter-hour (00:00, 424,21 zł/MWh) is also the cleanest (617 g/kWh), and both
appliances' earliest feasible hour wins on both objectives, so the plan does not move at any
shadow price up to a hundred times the top. Over 2025 the money-first plan emits **203,7 kg**
against the clean-first plan's **197,4 kg**: **6,3 kg for 4,92 zł a year**, and the money-first
plan already captures **91%** of the carbon saving that moving the cycles at all can reach
(271,7 kg at the evening times down to 197,4). At quarter-hour resolution the two extremes
differ on **344 of 365 days** — 2025-01-01 is cheapest at 10:00 (−282,14 zł/MWh, 588,52 g) and
cleanest at 19:30 (50,36 zł/MWh, 449,14 g) — and the plan still barely moves, because a cycle
needs two hours and the hours a cycle can take are mostly cheap and clean together. Both facts
are in the interface, and the sentence under the slider says which one applies.

**Rejected.** *A lexicographic "carbon first" mode at the far end* — it would make "najczyściej"
literally true, and it costs a second comparator inside the search for 0,8 kg a year: ten times
the top price buys 0,84 kg for 7,4 zł, a hundred times buys 0,02 kg more, so the slider stops
where the next gram stops being worth its price and the test states the residual instead of
hiding it. *A fixed price of carbon, such as the EU ETS's ~300 zł/t* — 0,3 zł/kg moves nothing on
either bundled series, and a household does not buy permits; the number would be a policy
analogy standing in for a decision. *A weighted score with the weight on a 0–1 scale* — the same
thing with the units thrown away.

**Cost.** The slider's top is a normalised number, so the day card prints **8,83 zł/kg** — the
ratio of that day's ranges — which is far above any market price for carbon and needs the one
sentence of explanation under it. The day card's plan does not move on the bundled day, so the
feature's visible payoff is the year's 6,3 kg and the honesty of saying so; a day on which the
two objectives part would show the plan moving, and the code prints that case (tested on a
hand-built day) the first time the bundled day is one.

## 2026-12-14 — A 2026 mix prices offshore wind at 12 and a battery at zero

**Decision.** `EMISSION_FACTORS` gains `wind_offshore` at 12 g CO₂eq/kWh (IPCC AR5 Annex III,
wind offshore median) and `battery` at 0, and `battery_consumption` joins `NOT_GENERATION`. The
bundled `carbon-2025.csv` was regenerated so its header states the same table the code uses; the
values are unchanged to the last decimal because the 2025 response carries neither series.

**Why.** The open question in `PLAN.md` said the refresh fails loudly until these are decided,
and it did: a day of 2026 carbon was needed for the plan screen, and `carbonIntensity` refused
the mix. The rules are the ones already applied to their 2025 neighbours: a renewable gets a
published lifecycle median of its own, and a storage discharge is zero because the energy was
bought at the charging slot, where its emissions are counted — exactly how pumped storage is
already treated. Charging a battery is demand, so it is skipped like pumped-storage consumption
rather than subtracted from the mix.

**Cost.** Offshore wind at 12 against onshore at 11 is a rounding difference in Poland's mix
today, and a battery that is charged on a coal-heavy night and discharged at noon is counted as
clean at noon — the same methodological compromise the file's header already states, and the
reason the interface calls the number an estimate and never leads with it.

## 2026-12-14 — The explanation names the alternative it beat, on the search's own objective

**Decision.** `src/lib/explain.js` gives the day card one row per placement, and each row states
three facts: the price at the chosen quarter-hour against the household's usual one and what the
cycle costs at each; the cheapest *other* start that fits the fuse with the other loads where the
plan puts them, and how much dearer it is; and, when the window's own cheapest start is what the
connection rules out, that start, the appliance standing in it and what the detour costs. The
panel sits under the plan's summary, and its rows add up to that summary's saving to the grosz.

**Why the alternative is not simply "the cheapest hour".** The household's usual time is the one
the demo reads out loud — 19:00 against 06:00 — and it is what makes the row's saving mean
something, so it is always named. But "why here and not there" needs a real *there*, and the
cheapest hour of the window is often where the plan already is. The honest second candidate is
the best start the household could actually take with the rest of the house where it stands.
Because the search is a joint optimum, that alternative can never be cheaper than the chosen
start — if it were, moving that one cycle would beat the plan — so the gap is the price of this
placement rather than a rounding artefact, and `test/explain.test.js` asserts it on both
households, recomputing the alternative's cost and its fuse check from the appliances instead of
from the row.

**Why the objective is the search's, not money.** At a carbon shadow price the search minimises
`price + carbonPrice × intensity`, so it may choose a start a few grosze dearer and cleaner. A
panel comparing money alone would then print "beats 00:00 by −0,05 zł", which is a contradiction
in one line. The alternative is therefore chosen on the same objective, and when the two disagree
the row says what the slider bought: *tam kosztowałby 0,40 zł zamiast 0,45 zł, ale wyemitowałby
0,15 kg więcej.* The bundled day has no such case — its plan does not move — so the copy is
pinned on a hand-built day, the same way the slider's own moved-plan copy is.

**Why the fuse gets its own sentence.** For the flat of four the panel is a price comparison: both
appliances fit the connection at 06:00 and the row says what the next start would cost. For the
house with a car the interesting thing is the opposite — 06:00 is the cheapest hour in the window
and the plan does not use it, because the car is charging there and the wash on top would draw
11,75 kW on an 11 kW connection. A panel that only compared prices would have shown the plan
"beating" a start it never considered, and a juror could not tell whether the constraint was real.
Naming the car makes the constraint checkable, and it is the sentence the demo's *Dlaczego* step
was written for.

**Rejected.** *A row for every placement in the year plan* — 500 rows is a log, not an
explanation; the year card keeps its totals and the day card carries the reasoning. *An
epsilon tie-break that hides a 0,02 zł detour* — the detour is the point, and the row's own
change carries its sign, so a cycle the plan makes dearer shows `+0,27 zł` in red instead of
pretending every appliance gained. *Showing the alternative on the chart as a second band* — the
chart already carries the usual times in red and the plan in the appliance's colour; a third
marker per appliance would turn a readable curve into a legend exercise. *Recomputing the whole
plan with the fuse removed to name "the hour the fuse cost"* — the row's own window and the
other placements are what the search actually saw, and a second solve would describe a household
the plan never faced.

**Cost.** The panel explains the day and not the year, and its fuse sentence names the appliances
in the blocked quarter-hour even when the binding one is the sum of them plus the background —
the number in the same sentence (11,75 kW against 11) is what makes that honest. The rows are
computed on every slider move, which is one scan of about sixty starts per appliance and does not
show up against the tens of milliseconds a changed answer already costs.

## 2026-12-14 — The household forecast is a shape per day type and a trend, scored against a naive baseline

**Decision.** `src/lib/forecast.js` forecasts the household's **background** — the house without
the wash, the dishwasher and the car — as `level × shape`. The shape is the mean quarter-hour
share of the last `SHAPE_DAYS` days of the same type (a workday, a Saturday, a Sunday or a
holiday); the level is a least-squares line through the last `LEVEL_DAYS` days' deseasonalised
totals, extrapolated one day. `backtest()` forecasts every day of a year from the days before it
and scores the model **and** a seasonal-naive baseline, the same weekday one week earlier. The
plan's fuse is now checked against the forecast for the plan's own day instead of the year's mean
day, and the day card prints the forecast, its shape and both errors. The two windows (14 days of
shape, 7 of level) were chosen by `npm run forecast`, which prints the 3×3 grid it searched and
refuses to pass when the constants have drifted from its answer.

**Why a forecast at all.** The scheduler adds its cycles to a background, and that background was
the year's mean day: a December Sunday in 2026 was checked against a July average of 2025. The
house draws twice as much on a winter Sunday as the year's mean day, so the fuse was being
checked against the wrong number, and the card could not say what the house would actually use.
The forecast is the smallest model that uses the household's own shape and its season, and it is
three numbers a reader can check: two windows and a line.

**Why the baseline is printed next to the model.** On the generated household the year repeats
weekly by construction, so last week's day is exact inside a month: the flat's baseline scores
1,5% against the model's 0,4%, yet the baseline wins **275 of 351 days** because it only loses at
the monthly boundary, and it loses those by a lot. A report that showed 0,4% alone would be
selling a model by hiding the case it loses, so the card prints both and the details say why the
baseline is strong here.

**Why the method is validated on the national load, not on a household.** No Polish household at
15 minutes is bundled, and the two households the repo has are generated by the same code that
would forecast them. PSE's national demand is the only real quarter-hour year in the package and
it has the same structure — a weekly cycle, a season, holidays — plus weather: the same model
scores **3,1%** against the baseline's **4,6%** over 351 held-out days, winning **213**. That is
the number the page quotes as the reality check, and it is computed live from the same bundled
file the scale view uses.

**Why the two windows are different.** A fortnight gives each day type two samples and a stable
shape; a week follows a season that moves inside that fortnight. The search agrees on the level
window by a wide margin — three days is **6,8%** on the national load against 3,1%, because three
days contain no Saturday and no Sunday to estimate their factors from — and cannot separate one
week of shape from two (3,08% against 3,10%), so the tie goes to two weeks, because one Saturday
is not a shape. `npm run forecast` states that rule in the code that applies it.

**Rejected.** *Persistence* (tomorrow = today) — the weekly cycle is the largest structure in a
household's load, and a Saturday is not a Friday. *A fitted ARIMA or a neural net* — nothing to
fit it on that a reader could check, and the last percent is not worth losing a sentence that can
be read out loud. *Choosing the windows on the households* — it would tune the model to a year
that cannot exist. *A 3-day level window* — measured, and much worse. *Forecasting the whole
house including the cycles* — the plan adds the cycles itself, so the fuse would count the wash
twice. *Using a meter export for the background* — the same double count, and the card says why
the background stays the model's even when a meter is loaded.

**Cost.** The level is a straight line, so a cold snap arrives in the forecast a week late; the
error printed is an average, not a worst case. The plan card's day is 2026-12-13 and the history
is 2025, so the forecast is a December fitted on a December — the method is right and the year is
the bundle's, which is the same limitation the plan card already had. The forecast costs about
14 ms on an answer change (a background profile year and one fit); the 27 ms backtest is deferred
behind a timer so the slider never pays it.

## 2026-12-14 — Tomorrow's price is fetched live; its emission is not

**Decision.** The plan card asks PSE for the day-ahead curve published for **tomorrow**, in the
browser, once, after the first paint (`src/lib/tomorrow.js`, `refreshTomorrow` in `src/app.js`).
The bundled day stays in the package and stays on the card whenever the request fails. The card
labels both sides of itself: the price is a **published** curve with the instant it was fetched,
the household's background is a **forecast**. Carbon is drawn only on the bundled day, and the
slider block says why when it is not.

**Why live at all.** The product's third screen is called *Plan na jutro*, and until now it showed
one fixed date: a demonstration of a real day, not tomorrow. A judge opening the page in January
would see December. PSE's `rce-pln` endpoint answers a browser directly
(`access-control-allow-origin: *`, checked), so the one dataset the screen needs for tomorrow is
available without a key, without a proxy and without a build step — and it is the same entity the
bundled year comes from, so the live day and the year cannot disagree about what a price is.

**Why the fetch is optional and deferred.** The page has to work offline, from `file://`, and on a
market holiday, so the request is made 300 ms after the first paint, aborted after 6 s, and every
outcome — not published yet, no network, a body that is not a complete day, a clock-change day —
leaves the bundled day in place with one Polish sentence naming which of those happened. A missing
tomorrow must never look like a broken page.

**Why carbon is not fetched.** The intensity comes from energy-charts.info, whose API sends
`access-control-allow-origin: https://www.api.energy-charts.info` (checked), so a page on another
origin cannot read it. Tomorrow has no measured mix in any case: the source publishes the mix after
the quarter-hours have run. Drawing yesterday's mix under tomorrow's prices would be the one
dishonest thing this card could do, so the emission stat, the emission curve, the CO₂ column, the
CO₂ summary row and the slider are **absent** on the live day, and one sentence says why. The
slider keeps its home on the bundled day, which is the only day with both curves, and a single
button switches between the two: `Pokaż jutro (15 grudnia)` / `Pokaż dobę z emisją CO₂ (13 grudnia)`.

**Why a 92-slot day is refused.** The card's hour labels count 96ths of a local day
(`slotLabel`), which is right on 363 days a year. On the two days the clocks change the labels
would be an hour off after the transition, so `refreshTomorrow` refuses a live day whose length is
not `CARD_SLOTS` and says so. The fix is to thread the day's own start instant through the labels,
which reaches the explainer and the trade-off sentences; it is a `PLAN.md` item rather than a
patch under this one.

**Cost.** The card is now two states with a switch, and a reader can be looking at yesterday's
prices if they click the CO₂ day and forget. The button names the date on both sides to make that
visible. The request is one more network call on load, made after the report has painted, and the
page is fully functional without it. `npm run tomorrow` runs the same parser from the terminal so
the live path can be checked without a browser; `test/tomorrow.test.js` pins the slot arithmetic,
the refusals and every sentence.

## 2026-12-14 — On a phone the report comes first, and the form carries its own result

**Decision.** The report card is now **before** the questionnaire in the document, and the wide
layout puts it back on the right with `grid-template-areas` (`index.html`, `.layout` in
`src/styles.css`). The form carries a result strip — `#live-result`, `Najtaniej: G12w · −118,32 zł
w roku` — pinned to the top of its own card below 980 px. Under the headline the report prints the
house the number describes (`describeHousehold` in `src/lib/profile.js`).

**Why.** At 390 px the page stacked the form first and the report second, so the product's one
number began **1 998 px** down: two and a half screens of questions before a figure, and a judge on
a phone saw a form, not a planner. The number is the product and the form is the parameter panel,
so the order is the other way round on a phone: hero, the sentence with the złoty figure, then the
questions. The wide layout is unchanged in what it shows — the questions on the left, the report on
the right — because there both are on one screen and the "changed answer moves a visible number"
interaction the page was built around still holds.

**Why the strip exists.** Reordering alone would have broken that interaction on a phone: the
figure would sit above a 1 660 px form, so an answer changed at the bottom would move something
nobody can see. The strip is inside the profile card, so it follows the scroll through the form and
leaves with the card; it is recomputed by the same `renderReport` call as the headline, so it cannot
disagree with it. It is also the page's `aria-live` region: below 980 px it is visible, above it is
clipped to a pixel, so a screen reader hears the new result at any width while a wide screen shows
the same figure in the report beside the form and does not need it twice.

**Why the order is in the DOM and not in `order:`.** CSS `order` would have reordered the picture
and left the focus and reading order on the old one: a keyboard user would tab into a form that is
below the number they just read. The report is first for everybody; the grid decides where it sits.

**Why the household caption.** The report is now the first thing a phone reader sees, and a
sentence about G12w means nothing without knowing whose house it is. `describeHousehold` names only
what shapes the number — a second heating system only when it differs from the first, a car or a
roof only when there is one — because `describeAnswers`, which the CLI prints, lists the absent
answers too and is a line and a half longer.

**Cost.** The strip is a second place the same figure appears, and while it is stuck it covers the
top ~40 px of the form as it scrolls under — the price of every sticky header. `scroll-margin-top`
keeps a question scrolled to by keyboard focus below it. The DOM reorder means the report's
`<details>` toggles come before the form in the tab order, which is the reading order a screen
reader gets: the answer, then what it was computed from.

**Rejected.** *A `<details>` that collapses the questionnaire on a phone* — opening it pushes the
report 1 600 px down again, which is the problem it would have solved. *A sticky headline inside
the report card* — a sticky box is bounded by its own card, and the report's card ends before the
form begins. *A floating result bar at the bottom of the viewport* — it covers the thumb's own
targets and needs a scroll observer to know when to appear. *Duplicating the headline sentence in
the strip* — it is 90 characters and would be three lines of a 390 px screen.

## 2026-12-14 — The phone floor is 320 px, and a chip is the focus ring's unit

**Decision.** The tariff table keeps every column down to 320 px: below 360 px its badge moves
under the tariff name and its figures lose a size (`src/styles.css`). Keyboard focus is drawn with
a 2 px amber outline on the control — and on the chip pill, not on the 13 px radio inside it. The
day card's switch is a 44 px pill instead of a 22 px underlined phrase. The day's price stats set
their unit in a smaller span, so `1 840 zł/MWh` stays on one line, and the peak-to-trough ratio
prints a Polish decimal comma (`3,7×`, not `3.7×`).

**Why.** At 320 px the report card scrolled sideways by 37 px: the table's minimum width came from
the tariff name and its badge on one line, and the smallest phones still in use are 320 px wide.
A ring around a radio button 13 px across does not tell a keyboard user which pill they are on, and
the day switch was the one control on the page under 24 px in either direction. The comma is the
one number on the page that was printed with a dot.

**Cost.** Below 360 px the table's rows are taller and its figures a size smaller; both were
checked by screenshot at 320 px, where the document now measures 320 of 320.

## 2026-12-14 — The day on the card carries its own clock, and a slot index is not a time

**Decision.** `src/lib/dayclock.js` turns a published day into `label(slot)`, `slotAt("HH:MM")` and
`sample(meanDay)`, all read from the day's own `startUtc`. The scheduler's windows (`loadWindow`,
`loadsFor`, `planDay`, `planFixed`, `checkPlan`), `explainDayPlan`, `planTradeoff`,
`describeRow`, `describeTradeoff`, `describeForecast`, the stat strip and the chart's grid take it as
an optional argument; `refreshTomorrow` no longer refuses a day whose length is not 96, and
`CARD_SLOTS` and the `dst` sentence are gone.

**Why.** A local day is 92, 96 or 100 quarter-hours, and the card drew all three as if the first
were the last. On 2026-03-29, slot 24 is 07:00, so the wash's 06:00 window would have started an hour
late and the household's usual 19:00 would have been drawn as 22:00; on 2026-10-25 the same
arithmetic would have put 19:00 at 20:00. The card refused those two days by name instead, which is
honest and is still a card that cannot draw two days a year — and the year plan had already solved
the problem a different way, by scanning the local minute of every slot (`calendar.minutes`). This is
the same idea for one day, in one object, so the labels, the constraints and the copy cannot
disagree: the window the search obeys, the hour the row prints and the tick on the chart are one
mapping.

**Why the clock is passed rather than stored in the series.** A tariff or a price series does not
know which day it is being drawn for — the same 92 prices could be a spring-forward day or a
sliced year — and the year plan slices 365 days out of one series. The day's clock is a property of
the card's day, so it travels with the call that draws or plans that day. Every argument is optional
and defaults to the uniform 96-slot arithmetic, so the CLI, the year plan and every existing test
are unchanged; `test/dayclock.test.js` asserts that the bundled day plans identically with and
without it, which is the guard that the new parameter cannot quietly move a placement.

**Why the forecast is sampled, not re-fitted.** The household's background forecast is a mean day
per day type, indexed by local quarter-hour, and it is fitted on a year whose transition days are
92 and 100 slots — `fitModel` already accumulates by `minutes / stepMinutes`, so its shape is a mean
*clock* day. A clock-change day therefore takes the forecast's value for every quarter-hour it
actually has: the skipped hour is skipped, the repeated one counted twice. The alternative — fitting
a separate 92-slot model — would have two forecasts of the same house disagreeing by the four
quarter-hours of a March night, for no gain.

**Rejected.** *Labelling a 92-slot day from `slot × 15 minutes` and accepting the hour of error after
02:00* — a card whose labels are wrong in exactly the case a reader is most likely to check. *Keeping
the refusal and printing nothing* — it is a card that cannot draw two days a year, and the refusal
sentence was the only thing in the product that named a limit of the drawing rather than of the data.
*Deriving the clock from `Date` in the browser's own time zone* — a judge in another country, a
laptop set to UTC, or a `file://` copy would then label Warsaw's prices in their own zone; the offset
comes from the bundled EU rule in `warsaw.js`, as it does everywhere else. *Re-indexing a 92-slot day
into 96 slots so the old labels work* — four invented quarter-hours in a day whose whole point is
that they do not exist.

**Cost.** One more module between `warsaw.js` and `schedule.js`, and six functions with one more
optional argument — the price of keeping the uniform day's call sites untouched. `sample` assumes a
96-value mean day, so a 60-minute forecast would throw rather than interpolate; the card only ever
feeds it the 15-minute forecast. The sparkline keeps five fixed hour marks under bars that are now
the day's own length, so on a transition day a mark sits up to 3% of the width from its true slot;
the number above it is the day's own, and the marks are decorative. And the two days a year are
still two days a year: this buys correctness on 2027-03-28 and 2027-10-31, which the judging window
of December–January never sees — it was worth doing because the alternative was a documented hole in
the one screen that draws a real published day.

## 2026-12-14 — G14dynamic is billed off the settled compass, not the forecast

**Decision.** Bundle PSE's *Energetyczny kompas* as a fourth dense year
(`src/data/compass-2025.csv`, one class per quarter-hour) and bill TAURON's G14dynamic network
group from it: `zonesFor` takes the compass for a tariff whose `zoneSource` is `compass`, and
`g14OptionFor` pairs the seller's cennik with that group, so the report ranks *Ceny Dynamiczne ·
sieć G14dynamic* as its own row.

**Why.** The group is the one tariff whose price depends on when the household uses electricity
rather than on the clock, and until now the product transcribed its four rates and admitted it
could not price them. The compass turned out to be fetchable for a whole year from
`api.raporty.pse.pl/api/pdgsz`, which is the same API, the same shape of year and the same
one-request-per-day fetch the two PSE years already use — so the last hole in the audit closed for
one script, one codec and one optional argument. The result is not a footnote: on 2025 the flat of
four pays **3 176,39 zł** on the pairing against **3 336,44 zł** on G11, because 76% of its
kilowatt-hours land in S2, which the tariff charges 0,0893 zł/kWh instead of G11's flat 0,2464.

**The settled value, not the morning's forecast.** PSE republishes the compass as the system moves,
and TAURON's G14dynamic page says the zones used for settlement are the ones fixed after the day
ends. The bundle therefore keeps the rows the API marks `is_active` and, where PSE repeats an hour,
the latest publication. Using the first forecast of the day would have been easier to fetch and
would have priced a household against a schedule it was never billed on.

**Rejected.** *A synthetic zone schedule* (S3 = 17:00–21:00 on workdays) — it would look like data
and be a guess, and the whole point of the compass is that the hours are the system's, not ours.
*Billing only the energy side and saying the network is unknown* — that was the previous iteration's
honest gap, and it left the product unable to answer its own question for the cheapest tariff it
knows. *Pricing the compass from the 2026 algorithm's year* — 2026 is not over and the audit's other
three years are 2025, so the bill would mix two compass definitions; a 20-day sample of 2026 is
recorded in `DATA.md` as the check that the mix has not moved instead. *Treating the four classes as
a second CO₂-like axis of the scheduler* — the plan is still solved on the exchange price, and the
card says so; chasing S1 hours with the network rate in the objective is a separate change.

**Cost.** The audit now prints five or six rows instead of four or five, and the winner is a tariff
that requires a remote-read meter and accepts 2,3756 zł/kWh in the hours PSE demands a reduction.
The report says both, names the household in the fairness panel that pays more (**152,23 zł** for the
five-person heat-pump house with 6 kWp), and keeps the G11-network dynamic row beside it so the two
readings of the same cennik are visible. The plan's saving on the compass row is deliberately smaller
than it could be — it is what the exchange-priced plan is worth, not what a compass-aware one would
be. And the bundled compass ages like the other years: `npm run fetch:compass -- --year 2025`
rebuilds it in about two minutes.

## 2026-12-14 — A plan minimises the tariff's bill, not the exchange price

**Decision.** `marginalPricesFor(option, terms, timeline, {zones, index, compass})` in
`src/lib/tariff.js` returns what one more kilowatt-hour costs in each quarter-hour under one
tariff: the seller's energy price (the zone's price, or the index plus the markup for a dynamic
contract), the operator's network charge of the same zone, the three levies and the excise, in
PLN/MWh. `schedule()` takes it as `objective` and minimises it instead of `prices`, which still
report the exchange money; `planYearFor` passes it down a year; `planYearForOptions` solves the
year once per candidate tariff and bills each plan on its own tariff; `describePlanYear` carries
the card's sentence so a test can print it. A tariff whose marginal price is the same in every
slot — G11, and every regulated group that does not follow the market — keeps the exchange-priced
plan, because a flat objective gives the search nothing to optimise and would return the earliest
feasible start for every cycle.

**Why.** The bill is a sum over slots of the kilowatt-hours in the slot times that slot's price,
so this is the number a plan has to minimise, and the exchange price is not it. A household on
G12w pays 0,622 zł/kWh for energy at a workday noon and 0,413 at night, plus 0,3298 against
0,0512 of network charge: a factor of two inside the day that the exchange knows nothing about.
G14dynamic is the same argument with the compass in place of the clock — S3 costs 0,3881 zł/kWh of
network and S4 2,3756 against S2's 0,0893. Until now the plan followed the exchange and the table
billed that one plan under every tariff, which answered "what is this plan worth on that offer"
but never "what is the best plan on that offer". The report recommends a tariff; the plan has to
be the one that tariff would produce.

**What it says, and the first number is the interesting one.** The flat of four's G12w row goes
from **57,08 zł to 156,65 zł** a year: the exchange-priced plan ran the cycles at noon, which G12w
charges at its peak rate, and the plan that reads the tariff leaves the peak zone. G12 goes from
63,75 to 167,29 zł. On the compass row the gain is small and that is the finding — **260,93 zł
against 258,43** for the flat of four, 1 283,76 against 1 276,23 for the house with a car — because
the exchange is already expensive in the hours PSE marks S3, so a plan chasing the cheapest
quarter-hour has mostly left them. The rows that cannot move do not: G11 pays the same in every
hour, and the dynamic contract on G11 differs from the exchange by a constant, so both keep
205,07 zł and 0,00 zł.

**Why the arithmetic is exact rather than approximate.** Every charge a plan can move is linear in
the kilowatt-hours of a slot, and VAT is one factor on the total, so minimising the marginal price
per slot minimises the bill. The two charges that are not linear do not move: the standing and
subscription charges are per month, and the capacity charge is a step function of the year's total,
which is the same in both arms because a plan moves the same energy. The dynamic cennik's minimum
price is a monthly average and cannot be attributed to a slot; it binds in no month of the bundled
year.

**Rejected.** *Keeping one plan and adding a "compass-aware" row beside it* — the table would then
compare one offer's own best plan against another offer's plan, which is the comparison a switch
does not make. *Planning on the exchange plus the network charge but not the levies* — the same
plan and a number that is not what a kilowatt-hour costs; the constants cannot change a ranking,
so they are carried for honesty and nothing else. *Giving a flat tariff an arbitrary plan* — every
placement costs the same, the search returns the earliest feasible start, and the page would show
a 06:00 wash it cannot justify. *Folding the zone into the search as a second axis, the way carbon
is folded in* — a shadow price is right for carbon because a kilogram is not money; a zone price
is money, and adding it to the bill is exactly what the bill does.

**Cost.** The card now solves the year once per tariff, about 100 ms for five offers — what the
deferred card was already spending on two plans, because the search got cheaper at the same time:
an equal score is pruned when there is no carbon series to break the tie, which is what a zone
tariff needs since G12w charges sixty starts the same price, and `profileFor` caches its year (six
entries) because the page now asks for the same household five times in a row. Each row's number
is the best that offer can do, so two rows are no longer "the same plan" and the sentence has to
say which tariff moved and by how much. The day card still plans on the exchange price, because
that is the curve it draws and tomorrow's compass is not fetched yet; a household on G14dynamic
therefore sees a day plan that ignores the classes, and that is the next item in `PLAN.md`.

## 2026-12-14 — The day card plans on the recommended tariff

**Decision.** The day card's plan minimises the price of the tariff the year report marks cheapest,
not the exchange price: `src/lib/daytariff.js` builds the day's `marginalPricesFor` series from the
published day and the day's zones, and for a compass tariff those zones are the classes PSE
published for that date. The card names the tariff, says what the curve is, and names the window
the compass asks to spare.

**Why.** The exchange is a price no household pays. A G12w bill charges its own two rates, so the
noon hour the exchange marks cheapest is that tariff's peak; a G14dynamic bill charges the class of
the hour, so an hour with a low exchange price can be its dearest. The report now recommends one of
five offers, and advice on any other price is advice the household cannot act on. The year table
already made this argument for the year — G12w's own plan is worth 156,65 zł against the 57,08 an
exchange-priced plan earned on it — and the day card was the last place still pricing the market.
The compass half is what makes the card honest for the offer the report recommends most often: PSE
publishes tomorrow's classes a day ahead from the same host as the price, with the same cross-origin
permission, so the card can price tomorrow's network without a key or a proxy.

**What it says.** On 2026-12-15 the flat of four's card is on Ceny Dynamiczne · sieć G14dynamic, the
compass marks S3 from 06:00 to 18:00, and the network charge there is 0,3881 zł/kWh against 0,0893 —
the curve steps and the card says so. A PGE household on G12w sees its own two rates instead of the
market, and the wash moves to the 13:00–15:00 off-peak for **0,95 zł of the day's 2,01 zł**. The
bundled sample day carries its own 96 classes (S3 at 13:00–14:00), so the offline card prices the
same offer without a request.

**Rejected.** *Planning on the household's current tariff* — the default household is on G11, where
every hour costs the same, so the card would read 0,00 zł and show an arbitrary placement; and
G14dynamic is never a "current" group (`CURRENT_GROUPS` is G11, G12, G12w), so the compass could
never appear at all. *Drawing both curves* — the exchange as a faint line and the tariff as the
solid one — two price lines on a 390 px chart with a carbon line already on its own axis; the
saving is one curve that is the price the plan actually minimises, so the chart, the stats, the
table, the saving and the "why" rows stay one number. *Filling a missing compass with the last
known class* — a class the operator never charged, on a card whose whole claim is that its numbers
can be checked.

**Cost.** The card's money is the tariff's money, which includes the network charge and the levies,
so the same placement shows a smaller saving than the exchange arithmetic did: the flat of four's
wash and dishwasher save 0,23 zł on 15 December, not the 1,68 zł the exchange gap suggested, because
every hour the wash can reach is in the same class. That is the honest number and the card says
which hours it cannot reach. The recommended tariff is chosen at unchanged consumption, so a
household that follows the plan could find another offer cheaper afterwards; the card says
"najtańszą w raporcie roku", and the year card is where the after-plan comparison lives. A compass
tariff whose classes are missing (a request that fails while the price arrives) falls back to the
exchange price and says so, which keeps the page working offline; the bundled day does not have that
hole because `scripts/fetch-day.mjs` now refuses to write a day without its classes. `npm run
tomorrow -- --tariff <id>` prices any of the five offers, so a card and a terminal can be compared.

## 2026-12-14 — The report leads with the figure, not with the sentence

**Decision.** `sentenceFor` in `src/lib/audit.js` returns the headline sentence as before and also
splits it into `verdict: {label, amount, caption, saving}`; the page prints the three parts instead
of the sentence, so `160,05 zł` is the largest type on the page and the words sit under it. The
sentence itself stays whole for `npm run audit` and for the tests. The difference stat card is gone
— the verdict is that number — and the CO₂ kilograms take its place; when the household is already
on the cheapest offer the second card names the next offer instead of repeating the same bill.

**Why.** The report existed to say one thing and printed it as a six-line bold paragraph on a phone,
with the figure somewhere inside it. A reader scanning a calculator looks for a number first; every
figure in the card was already derived from `audit.saving`, so nothing new is computed, only
arranged. Splitting it in the audit rather than in `app.js` keeps the terminal and the screen from
ever disagreeing about what the saving is, and the four cards then carry four different facts
(today's bill, the best offer's bill, the year's energy, its emissions) instead of three readings of
the same difference.

**Rejected.** *Bolding the figure inside the sentence* — a number can be emphasised inside a
paragraph, but it stays a paragraph: six lines of 1.75rem text is not a hierarchy. *A giant number
with no sentence* — the caption has to name both tariffs, or the reader has to look up which offer
the figure belongs to, and `Oszczędzasz w roku` alone does not say against what. *Dropping the
sentence from the audit* — the terminal prints one line, and a test that pins the documented saving
reads better as a sentence than as three fields. *Keeping the difference card and dropping the CO₂
one* — the difference would then appear twice on screen and the emissions not at all.

**Cost.** Two consumers of one field: the page reads `verdict`, the CLI reads `headline`, and both
are produced by the same function so they cannot drift. The figure is green only when it is money
kept; the "already cheapest" state is not green, because a bill is not a saving. The CO₂ stat is
labelled `szacunek na rok` and its method moved into a `<details>` whose summary no longer repeats
the kilograms.

## 2026-12-14 — A phone gets a stacked tariff table and an opaque pinned strip

**Decision.** Below 640 px `table.tariffs` stops being a table: each row is a two-column grid with
the tariff name on its own line and `rok`/`różnica` over their figures, with `role="table"`,
`rowgroup`, `row`, `rowheader` and `cell` written into the markup so the structure survives the
display change. The `#live-result` strip is opaque, two lines tall and pinned at `top: 0`.

**Why.** Four columns on a 390 px screen squeezed `Ceny Dynamiczne · sieć G14dynamic` into four
lines and left `3 176,39 zł` and `−160,05 zł` jammed against the right edge, and the table computed
its columns from the cells' min-content, so no amount of padding fixed it. The strip was
`rgba(19, 26, 48, 0.97)` and three lines tall: a sticky element covers what it passes over, so the
heating options were visible *through* the strip and a whole question sat behind it while the reader
was answering the one above.

**Rejected.** *Hiding the bill column on a phone* — the absolute figure is what people quote and what
the difference is derived from; a table of differences alone cannot be checked. *`::before` labels
instead of markup* — CSS content is not reliably announced, and the cell has to read `rok 3 176,39
zł` to a screen reader once the header row is gone. *Leaving the table as a table and letting the
name wrap* — it worked, in the sense that nothing overflowed, and it read as a wall of four-line
names. *Making the strip non-sticky* — the whole reason it exists is that on a phone the report sits
above the form, so a changed answer would move a figure nobody can see.

**Cost.** A `display: block` table is not a table to assistive technology, which is why the roles
are explicit; the accessibility tree was read at 390 and 1100 px to prove the rows and cells still
appear, and the column headers still announce at desktop width. The phone row is three lines
instead of one, so the table is not shorter than before — it is legible, which is the point. The
`thead` is hidden below 640 px, so a reader who resizes across the breakpoint sees the header
disappear and the labels appear in the cells.

## 2026-12-14 — The first screen says one thing and offers one action

**Decision.** The hero is two sentences. The assumption chip under the figure carries only
`przy niezmienionym zużyciu`; the provenance of the year (`taryfy 2026 · profil na roku 2025 z
modelu`) moved into the tariff table's caption. The other-operator line lost its preamble
(`Dla porównania, u innego operatora:` → `Inny operator:`). The form says what it is for:
`Odpowiedz na osiem pytań — raport liczy się od razu.` under `Twój dom`.

**Why.** A note on the repository asked for exactly this: from the moment someone opens the page it
should be obvious what the app does, what is happening, and what to do next, without reading a
paragraph. The first screen had four pieces of prose before the product's figure — a six-line lede,
a two-line assumption chip full of year numbers, a household line, and a caption — and nothing
saying that the form below the report is live. The provenance is not less true for moving: the
caption of the table is where a reader checking the numbers already looks, and the chip now says the
one thing that changes what the figure means.

**Rejected.** *Dropping the provenance entirely* — a juror and a suspicious household both need to
know which tariff table and which profile the złoty came from; it is the difference between a
calculator and a horoscope. *Cutting the household line* — it is the sentence that makes the number
about the reader's own house, and it is one line of dots, not prose. *A tooltip or a `<details>` for
the provenance* — one more tap for a fact that belongs in a caption. *Putting the next action in the
report card* (`Zmień odpowiedzi poniżej`) — on a wide screen the form is beside the report, not
below it, so the sentence would be wrong at the width where most judging happens; the form's own
heading is the same place at both widths.

**Cost.** A reader who wants the year of the tariff table now finds it under the stats instead of
above them, one line lower than before. The form gained a line, which is the one place a line earns
its space: it is the only instruction on the page.

## 2026-12-14 — The fairness panel becomes five lines, and stays visible

**Decision.** The panel under the tariff table is one row per tariff: the name, how many of the
eight panel households pay less or more, and — only where somebody pays more — the dearest one
with its amount. One household harmed is named bare (`5 osób, mieszkanie, gotowanie gazowe +15,40
zł`); several are introduced (`Więcej płaci: 4 osoby, dom, grzejniki elektryczne +1 685,61 zł`),
because there the count has already said how many. The panel is not folded behind a `<details>`.

**Why.** It was six boxes of prose — a name, a sentence and, for three tariffs, a list of up to
three households — 730 px on a phone in the default state and 875 px when the household is
already on G12w, which is the state where every alternative hurts somebody. The same five facts
now cost 425 and 508 px at 390 px, and 360 and 382 px at 1100 (from 493 and 621). The rows are
comparable down a column: the counts sit at the same right edge, the red line appears only where
there is harm, and a reader who wants to know who loses sees it without reading a paragraph.

**Rejected.** *A `<details>` like the other explainers* — the panel is the one thing this report
does that a bill comparison does not: it says who a recommendation would hurt. Folding the
differentiator behind a tap trades the thing a juror looks for against 400 px of scroll. *Listing
every harmed household* — for the dynamic contract that is eight names with their answers, a
paragraph per row, and the count already carries the breadth. *The label on every hurt line* —
`Więcej płaci:` costs a line on a phone in the two single-household cases, where the count above
already says one. *A number badge or a bar per row* — five rows of two facts do not need a chart,
and the panel already sits under a table of bills. *Colour alone* — the count text says "płaci
więcej" or "płaci mniej"; the red is a second signal, not the only one.

**Cost.** The panel no longer lists the second and third household a tariff hurts, only the
dearest; the data still carries them (`fairness.rows[].hurts`, dearest first) and
`test/audit.test.js` pins the count against the list. A reader who wants the full list has no
route to it on the page — if that turns out to matter, the `<details>` is one line of markup away
and this entry is the place to say so.

## 2026-12-14 — The day card opens on three facts, and its paragraph is deleted, not hidden

**Decision.** The day card's opening is a `Taryfa planu` label, the offer as its largest line, the
day's expensive network window in amber (`Sieć droższa od 06:00 do 18:00: 0,3881 zł/kWh (S3)
zamiast 0,0893`), and one caption (`krzywa PSE, pobrana dziś o 19:23 · cena giełdowa + sieć i
opłaty · dom: prognoza`). `describeDay` returns `flag`/`provenance`/`method` and `dayTariffFor`
returns `name`/`basis`/`window`; neither returns the paragraph any more, and `describeTariffDay`
is gone.

**Why.** The report card lost its paragraph two iterations ago because a note on the repository
asked for the purpose and the next action to be obvious without reading one; the day card was the
last screen that still opened with prose — 238 px of small print at 390 px, 300 px to its first
number, with the only fact a household can act on today in the third sentence. The same facts as
one line each cost 251 px, and a zone tariff 154, because it has no class window to report. Deleting
`describeTariffDay` rather than keeping it for the terminal is the part worth recording: the CLI
printed the same window twice once the card's line existed, so `npm run tomorrow` now prints the
same lines the card shows.

**Rejected.** *Keeping the paragraph and putting the window above it* — the window is not an
addition to the paragraph, it is the paragraph's actionable half, and the rest (what a marginal
price is, when the compass was fetched) is either visible in the caption or not worth a reader's
first screen. *A `<details>` for the provenance* — the caption is one line and the assumption
(`dom: prognoza`) has to stay visible, the way the report's `przy niezmienionym zużyciu` chip
does. *One amber tone for both the fallback flag and the window* — a card that is not on
tomorrow's curve is a warning, a window to avoid is advice, and a day the reader picked by hand
is neither, so `tone` carries three values and the CSS has three looks. *A window line for zone
tariffs* (G12w's off-peak hours) — those hours are fixed and printed in the report's zone column;
the compass window is the one that changes every day and cannot be learned once.

**Cost.** At 1100 px the header is 22 px taller than the two paragraphs it replaced (187 against
165), because the offer's name is set large and the window is a block; the gain there is
scannability, not height. The window line states the normal rate without its unit (`zamiast
0,0893`), which reads as a comparison rather than a second price.

## 2026-12-14 — The demo runs on the house without panels, and checks itself

**Decision.** The five-minute demo asks the questions for four people in a house with a heat
pump for heating and hot water, an induction hob, a washing machine, a dishwasher and an electric
car — **no panels**. `docs/DEMO.md` is the script: one section per beat of `CONCEPT.md` §4, with
what is on screen, what to click, the figure the beat shows and the sentence to say. `npm run demo`
performs the same beats in a headless browser, reads all 41 figures from the page and fails if one
has moved; `test/demo.test.js` requires every one of them to appear in the script, and runs the walk
itself when a browser is installed.

**Why.** The concept's 1:15 beat promises "a number large enough to be worth a phone call". With
6 kWp that household's switch is **105,02 zł** (G12, 7 635,27 zł → 7 530,25 zł), because the roof
already covers the day; without panels it is **473,26 zł** (G14dynamic, 10 149,07 zł → 9 675,81 zł),
and the year plan is worth **949,95 zł**, 91% of the 1 048,76 zł the dynamic contract adds. The day
card with the car is the strongest state the page has: **32,50 zł → 13,96 zł**, and the household's
usual evening draws **11,03 kW** through an 11 kW connection, which the plan brings to 10,83 kW. The
walk also found what the screenshots had missed: the day plan's table is 349 px wide by its own
content, the card gives it 328 px at 390 and 258 at 320, so with the car selected the page scrolled
sideways at every phone width (397 px at 390). The table now stacks below 440 px, which the same walk
checks as a 390 px document width.

**Rejected.** *Keeping the 6 kWp household* — 105 zł undercuts the beat the script exists to
deliver, and the roof answer is worth keeping as a question ("with a roof the switch shrinks; the
timing question stays"), so it lives in `DEMO.md` §If asked with its figures. *A demo on tomorrow's
curve* — it has no emission curve, no slider, and no promise that the day is interesting; the bundled
day is the only one with both curves, and blocking the network makes the rehearsal repeatable.
*Hiding the CO₂ column on a phone* — it would fit, but the slider beat is about per-cycle grams and
the column is where a reader sees them; the summary only carries the day's totals. *Shrinking the
table's type until it fits* — 13 px still overflows at 320. *Letting the table scroll sideways inside
its card* — the design pass removed exactly that. *A screenshot check* — a screenshot proves a
figure was on screen once; the text assertions are exact, cheap, and fail with the expected and the
found string.

**Cost.** The demo no longer uses the exact household of §2 (which has a roof), and §4 now says so.
Below 440 px the plan table's header row is clipped rather than removed: a screen reader still reads
each figure under its column name (checked with the accessibility snapshot), but a sighted reader
sees the units (`06:15–08:15`, `0,67 zł`, `0,64 kg`) without the words above them. The walk needs
Playwright, which the product does not: `npm test` skips it with the reason and `npm run demo` is
strict.

## 2026-12-14 — A metered household gets its own background, with the plan's cycles taken out at its own hours

**Decision.** `backgroundYear` in `src/lib/plan-year.js` returns the house the plan cannot move,
in kWh per slot: from the answers it is the model's background, as before; with a meter it is the
meter's own year with the cycles the plan moves taken out. The cycles are taken out **where the
meter shows the household running them**: the mean local day of the measured year is a 96-slot
shape, and each appliance's own power shape is matched against it, the car first (its charge is the
largest thing in a year and would otherwise be mistaken for a wash) and the wash and the dishwasher
on what is left. The start that fits best is the household's usual hour for that appliance, and it
is the same hour on every day a cycle is due. Nothing is taken below **the quietest quarter-hour of
its own day** — the always-on load the cycles cannot explain, and the floor that keeps the
subtraction from inventing a negative house. The year plan's fuse, the day card's forecast and
`npm run plan -- --meter` all take this one array; `describePlanYear` names it when a fuse violation
is reported.

**Why the meter has to be used at all.** A meter measures the appliances too, so adding the plan's
cycles to the measured year counts the wash twice; that is why the background stayed the model's,
and it is why a metered household's fuse was checked against a house it never lived in. The
question is only where the cycles already are. The measured year's mean day answers it for the one
appliance whose shape is unmistakable (a 7,2 kW charge) and for the two whose shapes are nearly the
same (a 2 kW wash and a 1,8 kW dishwasher) gives the best a meter of totals can: two hours, the
busiest left in each window. On a meter built from a known background and known hours the module
gives the background back **exactly** — RMSE 0 to the last decimal, the year to the kWh — for the
usual evening (19:00/20:00), for a morning wash (08:00/21:00), and for a heat-pump house whose car
charges at 23:00 across midnight. On the bundled 90-day sample the page now reads the wash at
07:00 and the dishwasher at 20:00, and the background is 2 562 kWh of the 2 787 the meter measured.

**What it changes.** The flat of four's usual evening on a background measured 3,5 kW heavier than
the model breaks its 5,75 kW connection in **404 quarter-hours** of the year, and the plan keeps
**4,31 kW and zero** — the same plan, on a fuse that is now the household's. The forecast's error
becomes the household's own: 7,2% against the naive baseline's 6,3% on the sample, where the model's
own background scores 0,4% on the generated year. That is the honest number, and it is the number
`forecast.js` has promised since it was written.

**Rejected.** *The proportional split above the quiet floor* — the first prototype: it removes the
cycles' energy from every slot above the day's minimum in proportion to the excess, which is exact
in the annual total but leaves the appliance's own peak in the background, so the fuse still double
counts the wash where it matters. *Subtracting at the model's usual times* (19:00/20:00) — it makes
the naive arm reproduce the meter when the household really does wash then, and leaves a hole at
19:00 and the real peak at 08:00 when it does not; the bundled sample is exactly that household.
*Scaling the model's background by the meter's total* — one multiply, but it keeps the model's
shape and therefore the model's forecast error, and a house whose evenings are heavier than the
model's still passes a fuse it would not. *Detecting the appliance per day* — the mean day is what
makes the answer stable; a single Tuesday's cooking is not a habit. *A weather term, a learned
decomposition* — nothing to check them against at household resolution, and the shape match is
three lines a reader can follow.

**Cost.** One habit per appliance for the whole year, so a household that washes at a different
hour every week keeps some of its wash in the background (the floor stops the rest). A charge
outside the appliance's window — a car plugged in at noon — is left in the background and can pull
the detection to the wrong hour inside the window, which overstates the background rather than
understating it. The mean day is computed on the 15-minute timeline, so a 30- or 60-minute export
is placed at the same resolution the audit uses. The background costs about **6 ms** with a meter
and nothing without one, which is noise inside the 37 ms an answer change already takes.

## 2026-12-14 — Tomorrow's price is forecast before PSE publishes it, and the card prints how wrong it can be

**Decision.** `src/lib/priceforecast.js` forecasts a day's day-ahead curve **additively**: the mean
deviation from the day's own mean, per quarter-hour of the clock, over the last **14 days of the
same type** (a workday, a Saturday, a Sunday or a holiday), plus the mean level of those days, plus
**0,3 of yesterday's surprise** — how far yesterday's mean sat above what the model expected for it,
fitted on the days before it. When PSE has not published tomorrow, `refreshForecast` in `src/app.js`
fetches the last fortnight of published prices in **one** request (`historyUrl` and
`readPriceHistory` in `src/lib/tomorrow.js`: an OData range filter, `$select`, `$first=1540`, about
115 kB) and the card becomes a third state — `kind: 'forecast'`, heading `Plan na jutro`, an amber
flag naming the forecast *and the error it scores*, and the provenance `prognoza ceny z 14 dób,
pobranych dziś o 20:12`. The two constants were searched by `npm run price-forecast`, which prints
the 5 × 7 grid and refuses to finish when the library has drifted from its answer; `npm run tomorrow`
prints the same forecast from the terminal, with the same sentence.

**Why.** PSE publishes the next day's curve in the afternoon, so for the first half of every day the
card had nothing to draw but a fixed December sample: the screen called *Plan na jutro* answered a
question about 13 December. A household opening the page at 08:00 to decide whether to run the wash
tonight is the product's own use case, and it was the one state the card could not serve. The
forecast is not a guess about a market the product does not know: it is the same published series
the report prices, read two weeks back.

**What a wrong forecast costs the plan, which is the number that decides whether to show it.** The
forecast's mean absolute error on the bundled 2025 year is **86,6 zł/MWh, 19,5% of the day's mean
absolute price**, against **119,0 (26,9%)** for the seasonal-naive baseline and **101,4** for
yesterday; it wins **258 of 351** days. But the scheduler needs the *order* of the quarter-hours,
not their level, so the plan built on the forecast and settled on the published curve costs
**0,03 zł a day** more than the plan the published curve would have produced — **12,31 zł a year**,
against a plan that costs 0,44 zł a day — and the same forecast with the true level added back is
off by only **72,8** of those 86,6. That is why the card is worth showing and why the error is
printed beside it: the shape is what the plan uses, and the shape is the part the model gets right.

**Why additive, and not the household forecast's shape × level.** The Polish day-ahead price goes
negative — 1 414 quarter-hours of 2025, the worst at −532,33 zł/MWh — so a shape of *shares of the
day's total* has nothing to multiply. The shape here is a deviation in zł/MWh and the level is a
mean in zł/MWh; the same two words as `src/lib/forecast.js`, a different arithmetic, and the module
note says so.

**Why the card computes the error it prints.** The page runs the same backtest over the bundled year
at the window the live history actually gave it (44 ms in the browser, on the deferred path) instead
of quoting a constant, so the number cannot drift from the model, and a short history is scored as a
short history rather than as a fortnight. `test/priceforecast.test.js` pins both: the measured
numbers, and that the model never reads the day it forecasts.

**Rejected.** *A forecast fitted on the bundled 2025 year for a 2026 date* — a seasonal prior dressed
as a forecast, and a card claiming to plan tomorrow on last winter. *Persistence, or the same weekday
a week earlier, as the model* — both are printed in the backtest as the baselines they are: 101 and
119 against 87. *A trend on the level*, as the household forecast has — measured at 99 against 87 on
the same year: a price level is driven by wind and weather, not by a straight line through last week.
*A multiplicative shape of shares* — negative prices. *Blending yesterday's shape into the type mean*
— measured at 84,8 against 86,6 for a third constant, and not worth a sentence a reader has to
follow. *Filling a gap in the history with the last known day* — a repeated price would move a wash
by 0,00 zł and look like a finding; the run is the contiguous tail instead, and a hole costs the
oldest day rather than the whole forecast. *Refusing a history shorter than a fortnight* — ten days
still beats a fixed sample day, and the model reports the window it used, which is what the copy and
the error both read. *A pinned error constant* — see above. *A fourth tone for a forecast* — amber
already means "this card is not on tomorrow's published curve", which is exactly true here; a
forecast is a normal state of the market and a warning about certainty at the same time.

**Cost.** When tomorrow is unpublished the card spends one request (115 kB) and about 100 ms before
it can draw, on a path that already waits for a network answer; every failure — no history, a
history shorter than ten days, a network that is down — leaves the sample day and its own sentence,
so the forecast is an addition to a card that already worked. The forecast can be wrong about which
hour is cheapest: on one live out-of-sample day (15 December 2026, forecast from the fortnight
before) it scored **44,8%** and put the cheapest hour at 05:15 where the published curve had 21:15,
because that evening collapsed while the forecast expected the usual peak — the card's error is an
average over a year, not a bound on one day, and the plan it produced still cost grosze more than
the right one. The 14-day window means a wind-driven day is only half visible; a weather or load
input would need a keyless source at quarter-hour resolution, which is the open question in
`PLAN.md`.

## 2026-12-14 — A metered household's plan is measured against its own year

**Decision.** When a meter is loaded, the arm every saving is measured against — *bez planu* — is the
household's own year, not the model's evening. `backgroundYear` already finds where the meter runs each
cycle; those hours now reach `planYearFor`, `planYearForOptions`, `planYearTradeoff` and the day card's
`planFixed` as `naiveTimes`, and `describePlanYear` names them in the card's sentence.

**Why.** The background had been taken out of the meter at the household's usual hours while the cycles
were added back at 19:00 and 20:00, so the baseline was a house that never existed. On the bundled
sample export — wash 07:00, dishwasher 20:00 — the baseline peak read **2,62 kW** against the meter's
**2,14**, and the grams were the model's evening's. With the hours threaded through, background plus
cycles where the meter ran them is the meter's own year: slot for slot in energy, and kilogram for
kilogram in CO₂, which `test/background.test.js` checks on a meter built from a known year. The day
card's *why* rows now read `Pralka 06:00 zamiast 07:00`, which is the hour a reader can check against
their own week.

**Cost.** The saving gets smaller and truer: on the sample the dynamic contract's plan is worth
**161,45 zł** of its 219,14 zł premium (74%, was 205,07 and 94%) and G14dynamic **195,79 zł** (was
260,93), while G12w and G12 do not move, because 07:00 and 19:00 are both their peak — a zone tariff
reads the clock, so a household's own hours only change what the exchange-priced rows are measured
against. The copy gained one sentence naming the meter's hours, and the baseline stopped being called
*wieczorem* whenever a meter says otherwise.

**Rejected.** *Keeping the model's evening for the baseline so the saving stays comparable across
households* — the product's claim is what this household saves, and a household that already washes in
the morning saves less because there is less to move; the comparison across households is the fairness
panel's job, not the plan card's. *Raising the model's `NAIVE_TIMES` to a morning wash* — the answers
say nothing about when the household runs its appliances, and the audit's fixed evening is the honest
default for a house known only from eight answers.

**Also fixed in the same pass.** `npm run plan` without a meter threw on `Object.entries(null)`: the
metered background landed with a `hours` field that the script assumed was always an object, and no
test starts a script, so the documented command was broken for two commits. `test/scripts.test.js` now
runs `npm run plan` both ways and pins the lines it prints.

## 2026-12-14 — The card answers which offer wins after the plan, and the day card follows it

**Decision.** `afterPlanFor` in `src/lib/plan-year.js` ranks the offers by what each one costs once the
household follows *that offer's* plan — the audit's bill at unchanged habits minus the saving that
plan is worth on it. `describeAfterPlan` prints the answer in one sentence, the year-plan card and
`npm run plan` both read it, and the day card plans on the offer that wins there (`dayOffer` in
`src/app.js`) instead of the report's at-unchanged winner. When the year plan lands with a different
winner than the day card painted with, `refreshPlanYear` repaints the header and the plan once.

**Why.** The report ranks the offers at unchanged consumption, which is the right question for "is my
tariff wrong?" and the wrong one for "what should I switch to, knowing that I will move the wash".
The two rankings can disagree: for a house with electric resistance heating the report puts G12w on
top at **16 577,97 zł**, and after each offer follows its own plan the compass row wins at
**16 319,94 zł**. A household that switched on the report's advice alone would land on the
second-best offer for the habits it is about to adopt. Two of the 32 answer combinations checked flip
this way, and the flat of four and the heat-pump house with a car keep the same winner on both
rankings (**2 915,45** and **8 392,05 zł** after the plan, **420,98** and **1 757,03 zł** below G11
after its own plan).

**Why the day card has to move with it.** The day card is one day of the year plan: its curve, its
window and its placements are all the chosen offer's marginal price. Left on the report's winner it
would recommend one offer in one card and plan another's hours in the next — the two sentences that
"nearly agree" the previous decision recorded. The card is complete before the year plan lands, so it
paints on the report's winner first and repaints once, in the deferred pass that was already running.

**Why the bill is subtracted rather than re-priced.** A plan moves the same energy at a different
time, so the rest of the house bills identically in both arms and the whole bill falls by exactly the
flexible part's saving. Re-pricing the household under each offer after its plan would compute the
same number from 35 040 quarter-hours per offer, and the saving the table already has is that number.

**Rejected.** *Ranking only the flexible loads' bills* — the table the card already had; a household
does not pay for its washing machine alone, so the comparison has to be the whole bill. *Re-pricing
the year per offer* — see above. *Keeping the day card on the at-unchanged winner and footnoting the
difference* — the state the previous decision left, and the one a juror would catch by asking which
offer the plan's hours belong to. *Hiding the sentence for a household with panels* — the roof makes
the after-plan bill a little high rather than wrong, and the sentence says which way. *Skipping the
ranking under `--kwh` silently* — the CLI says why it leaves the table out, because a scaled audit
bill minus an unscaled plan saving would describe two different households.

**Cost.** The day card can change tariff about 100 ms after the first paint, which is a repaint of the
header and the plan, not of the chips or the slider. A PV household's after-plan bill is the higher
one, because the plan prices its cycles without the roof; the sentence carries that in six words.
`afterPlanFor` throws when an offer has no unchanged bill, which is a programming error rather than a
user state. And the answer depends on the tariff table: a January update moves these numbers, and
`test/marginal.test.js` pins them to the grosz so the move is visible.

## 2026-12-14 — The roof is spent on the plan, and the after-plan bill is computed on what is bought

**Decision.** `profileFor` returns `pvSurplusKwh` — the production a house did not use, quarter-hour
by quarter-hour, which is exactly what it exports — and the plan spends it. `backgroundYear` carries
the surplus with the house the plan cannot move, and that house now keeps the **dryer and the air
conditioner**, because they are not in `APPLIANCES` and the search never places them. `planYearFor`
takes the surplus, bills both arms on `importKwhPerSlot = max(0, cycles − surplus)` and discounts the
search's objective by the share of the wash's peak quarter-hour (0,5 kWh) the surplus covers.
`planYearForOptions` keeps the marginal objective on a flat tariff when there is a roof, because the
roof breaks the tie. The card's hedge (*Plan liczy cykle bez paneli…*) is gone and the plan card says
what the roof covers.

**Why.** The after-plan bill is the product's headline figure and it was too high for every prosumer:
the plan priced its cycles on the tariff and `afterPlanFor` subtracted that price from an audit bill
the panels had already netted, so the two arms described different houses. With the surplus netted
the flat of four with 6 kWp falls from **1 939,96 to 1 780,40 zł** (−159,56), 2 kWp is worth 90,57 and
the heat-pump house with a car 125,15. The plan moves too: 284 of the flat's 380 kWh are covered and
the wash and the dishwasher leave the evening for 07:00–14:00. The model's own convention says an
exported kilowatt-hour is worth nothing (`profile.js` counts only self-consumption), so a surplus
kWh a cycle takes is free; before this pass the plan and the bill disagreed about that, and the
sentence apologised instead of computing.

**Why the search is approximate and the bill is not.** A quarter-hour's surplus is finite and shared
by every cycle placed in it. Making the search exact would need the surplus as joint state beside the
fuse; instead the objective discounts a slot by `1 − surplus / 0,5 kWh`, which is exact for a wash's
peak and pessimistic for its tail, and the bill is computed on the placements slot by slot, so the
figure is right even where the placement is optimistic. The car is the case that matters — 7,4 kW
against a roof's 2–4 kW — and its window (17:00–07:00) has no sun: it finds 220 kWh of roof in a
whole year.

**Rejected.** *Leaving the bill and the hedge as they were* — the sentence was the last place the
product admitted a figure it could compute. *Netting the bill without moving the plan* — exact, but a
PV household's wash would still run at 19:00 while its own roof gave the noon away. *Crediting the
export at a net-billing rate* — no keyless public source for the monthly rate, and it would move every
bill in the product; the documented simplification is that exports earn nothing, and the plan now
follows it instead of contradicting it. *A hard threshold for a free slot* — a winter noon with a
trickle of sun would jump between free and paid. *Making the day card roof-aware in the same pass* —
it needs the day's own production, an effective price the chart can explain and a *why* row that names
the roof; `PLAN.md` carries it as the next item, and until then the year card is the one that tells a
prosumer the truth.

**Cost.** Two cycles placed in the same sunny quarter-hour are both treated as free even when the roof
covers one, so a big roof can place slightly more than it covers; the bill nets it and the number
stays right. A PV household's after-plan ranking can change, because its plan's hours changed — the
flat of four lands on G12w at 1 780,40 instead of the compass row. A household with a dryer or an air
conditioner now has a heavier background, which moves its fuse peak and its forecast: the honest
direction, but a number that changed. And the day card still plans on the tariff's price, so on a flat
day it says nothing can move while the year card moves the same cycles — the next iteration's work.

## 2026-12-14 — The day card plans on the roof, and the surplus is shared rather than spent twice

**Decision.** `src/lib/roofday.js` turns a prosumer's panels into the price of a flexible
kilowatt-hour, and the day card plans on that price. Three pieces:

- `pvProductionFor` in `profile.js` gives the model's production for one local day: a slot is its
  hour's solar weight times `pvKwp × 1 000 kWh` divided by the year's weight, so a day of a month is
  the month's share of the annual yield shaped by the same clear-sky bell. Summed over a year it is
  exactly `pvKwp × 1 000 kWh`, which the year model already assumes.
- `modelSurplusDay` reads the model's own surplus (`profileFor(...).pvSurplusKwh`, production less
  the background's draw) at the plan's month and day type. That is not a smoothing: the model's
  solar weight depends on the month and the hour only, and its background on the month and whether
  the day is free, so every slot of a month and type carries the same surplus. With a meter there is
  no roof to spend, for the reason `backgroundYear` gives — an export is energy already imported.
- `roofedPrices` discounts a quarter-hour by the share of the wash's peak (0,5 kWh, 2 kW) the surplus
  covers, which is the rule `plan-year.js` had privately; it now imports it, so the year and the day
  cannot drift. `dayTariffFor` takes the roof and returns the discounted series as `prices` (what the
  search minimises) beside `tariffPrices` (what the household pays), and the card's stats, chart and
  caption all read the first.

The money is not the discount. `billRoofed` computes each arm on the placements: the roof covers
what the cycles draw in a quarter-hour, up to the surplus, and each cycle pays for its share of the
rest. `withRoofBill` puts that on an arm and on every placement, so the table, the summary, the
`why` rows and the saving above them are one number.

**Why.** The year plan has spent the surplus since the last iteration, and the day card still planned
on the tariff alone: the flat of four with 6 kWp on G11 read *Jedna cena przez całą dobę — przesuwanie
nic nie zmienia* on the bundled Sunday while the year card moved the same wash into the sun. That is
the one screen a household uses to decide tonight, and it was telling a prosumer the opposite of the
year report. The rule the card needs is not a second forecast: the surplus is already the series the
year plan spends, and reading it at the plan's month and type is the resolution the model was written
at.

**What it says.** On 2026-12-13 a 6 kWp roof over the flat of four gives **1,59 kWh** of spare energy
between 09:00 and 15:00 (a Sunday's background is light), and on G11 the wash and the dishwasher leave
19:00/20:00 for 11:00: **1,50 → 0,89 zł**, **0,61 zł** a day. On the G12w the report recommends for
that roof the same day is **0,97 → 0,58 zł**, 41% less, and the roof covers **0,78 of the 1,9 kWh** the
cycles carry. A ten-person roof over a heat-pump house with a car has almost nothing spare in December
(**0,43 kWh**), so its plan stays on the tariff's off-peak and the card says why: the panels made
something and the house used all of it.

**Why the bill is exact and the search is not.** Two cycles placed in the same sunny quarter-hour are
both credited with the whole surplus by the search's discount, and the roof covers one. On a day with
0,5 kWh spare over two cycles that is a **0,5 zł** over-credit — half the day's saving — so the card
cannot print the objective as money. The search keeps the additive discount (it is what makes the
depth-first bound valid and the year plan already works this way) and the bill is computed on the
placements, where the shares add up to `max(0, draw − surplus)` to the last decimal. The `why` rows
price each alternative by the same rule with the plan's other cycles in place, which is what keeps
them summing to the saving.

**A bug the roof exposed.** The `why` panel's `blocked` branch — *the fuse took the hour* — fired
whenever the plan's start was not the individually cheapest, without checking that the cheapest start
did not fit. That was invisible while the fuse was the only coupling between cycles: with the others
fixed, the chosen start minimised its own score. The roof's shared surplus makes the plan a joint
choice, so the card claimed *dom przekroczyłby tam przyłącze 5,75 kW* about a quarter-hour drawing
2,4 kW, and *samo tło domu pobiera tam 0,07 kW* under an 11 kW connection. The branch now requires
`!fitsAt(...)`, and a cheaper alternative that fits is described as the joint optimum it is. The
`why` row also stopped blaming the slider for a dearer start when the slider is at zero and the
alternative is cleaner — the slider sentence now needs a carbon price and a dirtier alternative.

**Rejected.** *A second forecast for the surplus* — the background forecast is fitted on imported
kilowatt-hours, which are already net of the roof's self-use, so it cannot say what the panels gave
away; the model's own surplus can. *Crediting each cycle with the whole surplus* — the plausible
implementation, and the reason `billRoofed` exists. *Billing the search's discounted price* — the
card would print a number the household does not pay, which is the one thing this product refuses.
*Drawing the tariff's curve and marking the sunny hours* — the plan would stand at an hour the chart
calls expensive, which is the contradiction the effective price removes; the zeros get a caption
(`Cena z dachem (…)`, the basis line `…, po odjęciu dachu`, the aria-label) instead. *A second line
for a household without panels* — the roof's line is absent rather than empty, so the card is no
taller for most readers. *Netting the naive arm without the roof* — both arms are billed on what they
buy, or the saving compares two houses.

**Cost.** The day card now reads `backgroundForDay()` before it paints the header, which the plan and
the forecast already needed, so nothing extra is computed for a household without panels. A prosumer
pays one pass over the year's surplus per answer change (35 040 values, a few milliseconds) and the
`pvProductionFor` year weight once. `withRoofBill` adds a pass over the day's placements to every
repaint, which the slider already spends on a search. The chart's axis still includes zero, so a flat
tariff's curve sits near the top and the roof's dip is small on a phone — the dip is what the roof
line above it explains. And the model's December is a clear-sky bell: a grey day makes less than the
card says, which is the same assumption the year plan has carried since the profile was written.
