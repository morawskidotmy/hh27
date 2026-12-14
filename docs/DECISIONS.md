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
