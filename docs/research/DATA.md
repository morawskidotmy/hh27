# Data sources

Everything the product needs is public and needs no key. Each endpoint below was called
on 2026-12-14 and the response recorded, so a later iteration can tell a broken source
from a changed one.

The product bundles a snapshot of each dataset so it runs offline and inside a static
host. A refresh script re-fetches them; nothing is fetched at runtime.

## 1. Day-ahead price — PSE `rce-pln`

```
https://api.raporty.pse.pl/api/rce-pln?$filter=business_date eq '2026-12-13'
```

The Polish transmission operator publishes the day-ahead market price (RCE, *rynek dnia
następnego*) at 15-minute resolution. This is the price a dynamic retail contract is
built on, and the hourly variant is the one net-billing prosumers sell at.

- Shape: `{"value": [{dtime, period, rce_pln, business_date, publication_ts, ...}]}`
- 96 rows per day; `rce_pln` is PLN/MWh.
- Coverage tested: 2025-01-01 → today. A query for 2024-01-01 returns an empty `value`.
- Published for the next day around 13:30 local time, which is the deadline our planner
  has to respect.
- A range query (`business_date ge ... and business_date le ...`) is accepted but the
  response stops at 100 rows, and `$skip` is rejected with a 400, so a year is fetched
  one day per request. That takes about 90 seconds at four requests in flight.
- **The local time labels are not reliable.** `dtime` is the *end* of the period, and on
  the day summer time ends the repeated hour carries an `a` suffix: `2025-10-26 02a:15:00`
  for the period `03:00 - 02a:15`. `dtime_utc` is clean, so every row is placed by
  `dtime_utc` minus one slot and the local labels are ignored.

The bundled day `src/data/day-2026-12-13.json` is this endpoint, unmodified except for
rounding to 2 decimals: min 424.21, max 2 078.71, mean 989.77. Since the plan screen draws a
carbon curve beside the price and a slider trades one against the other, the file also carries
that day's **grid carbon intensity** — 96 values, 616.99 to 804.39 g CO₂eq/kWh, mean 723.82 —
computed from the same energy-charts response and the same factors as the year in §3. It also
carries that day's **Energetyczny Kompas** — 96 classes, the zone schedule of G14dynamic, read
from `pdgsz` with `is_active eq true` by the same reader the page uses for tomorrow, so the
offline sample day is priced on the tariff the report recommends. All of it is written by
`npm run fetch:day -- --date 2026-12-13`, which refuses a date whose compass is not published
yet rather than writing a day the card cannot price. The file is 3.2 kB and can be refreshed
whenever the demo wants a current day.

### The bundled year, `src/data/prices-2025.csv`

The whole of 2025 as one dense series: **35 040 quarter-hours**, from local 2025-01-01
00:00 (2024-12-31T23:00Z) to local 2026-01-01 00:00, fetched 2026-12-14.

| Fact | 2025 |
| --- | --- |
| min | **−532.33** PLN/MWh, 2025-06-19 14:00 |
| max | **1 864.27** PLN/MWh, 2025-06-02 20:00 |
| mean | **441.87** PLN/MWh |
| negative slots | **1 414** (4.0% of the year) |
| size | 239 kB |

The format is one price per row and no timestamps: the header records `start-utc` and
`step-minutes`, and slot *i* starts at `start-utc + i × step-minutes`. Density is the
point. A missing quarter-hour breaks the arithmetic, so the file cannot silently contain
a gap, and a year costs 239 kB instead of 1.4 MB. `src/lib/series.js` reads it,
`src/lib/warsaw.js` converts an instant to Polish wall-clock time.

Two days of 2025 are not 96 slots long: 2025-03-30 has **92** (summer time starts) and
2025-10-26 has **100** (it ends). The year still totals 35 040 quarter-hours, and
`test/data.test.js` asserts every local day appears exactly once with the right count.

Refresh and check:

```bash
npm run fetch:prices -- --year 2025   # rewrites the CSV, header carries the fetch date
npm run verify:data                   # re-fetches 4 days from PSE, compares to the grosz
```

The verifier re-checks the first day of the year, the day of the year minimum, and both
days the clock changes. The last live run matched **384 of 384 rows with a maximum
difference of 0.00 PLN/MWh**.

## 2. National load — PSE `kse-load`

```
https://api.raporty.pse.pl/api/kse-load?$filter=business_date eq '2026-12-13'
```

15-minute actual and forecast national demand in MW (`load_actual`, `load_fcst`). Used for
the scale view: how much of the evening peak a given number of households could remove.

- Note: this entity rejects a plain `?business_date=` parameter and needs the OData
  `$filter` form, unlike the price endpoint.
- The row shape is the price one: `dtime_utc` is the **end** of the period, the local
  labels are unreliable on the clock-change days, and a range query stops at 100 rows.
  A year is therefore fetched one business date per request, exactly like the prices.
- Values are MW with five decimals upstream; the bundle keeps two (0.01 MW, 10 kW).

### The bundled year, `src/data/load-2025.csv`

The whole of 2025 as one dense series on **the same timeline as the prices**: slot *i*
names the same quarter-hour in both files. **35 040 slots**, 309 kB, fetched 2026-12-14,
`filled: 0`, the same 92-slot and 100-slot days at the clock changes.

| Fact | 2025 |
| --- | --- |
| min | **10 463.96** MW, 2025-04-21 05:45 (Easter Monday) |
| max | **26 134.96** MW, 2025-11-24 12:00 (cold snap) |
| mean | **18 074.65** MW |
| peak hour of an average day | 19:00, **20 325** MW |
| trough hour | 03:00, **14 572** MW |
| winter vs summer mean | January **19 784**, August **16 272** MW |

The evening is what the scale view divides: the average 18:00–20:00 block is
**20 178 MW**, the 02:00–04:00 block **14 649 MW**, so the shiftable gap is about
**5.5 GW**. One household moving 2 kW is a rounding error against that, which is the
honest way to present the number.

Only `load_actual` is bundled. `load_fcst` is PSE's own day-ahead forecast for the same
slot; nothing in the product reads it, and a second column would add 300 kB to a file the
browser downloads.

Refresh and check:

```bash
npm run fetch:load -- --year 2025   # rewrites the CSV, header carries the fetch date
npm run verify:load                 # re-fetches 5 days from PSE, compares to 0.01 MW
```

The verifier re-checks the first day, the day of the annual minimum, the day of the annual
maximum, and both days the clock changes. The last live run matched **480 of 480 rows with
a maximum difference of 0.00 MW**.

Both years are read by one codec and one timeline (`src/lib/series.js`), so a slot index
cannot drift between them; `test/data.test.js` asserts the two files start at the same
instant and have the same length.

## 3. Generation mix — energy-charts.info

```
https://api.energy-charts.info/v2/public_power?country=pl&start=2025-01-01&end=2025-12-31
```

Fraunhofer ISE's energy-charts API, keyless, 15-minute net public generation by source for
Poland. One request returns a whole year: **35 040 slots × 19 series in about 19 MB and
2.8 seconds**, where the PSE years need 365 requests each.

The v2 endpoint is used rather than v1 because it describes itself, and the fetch script
checks that description instead of trusting it: `timezone: Europe/Warsaw`,
`interval_minutes: 15`, `unit: MW`, timestamps marking the **start** of the interval, and a
`license` field. A silent change from MW to GW, or from 15 to 60 minutes, would otherwise
turn every number in the product wrong without an error.

- Series returned: lignite, hard coal, gas, oil, coal-derived gas, biomass, onshore wind,
  solar, run-of-river and reservoir hydro, pumped storage generation and consumption,
  `Others`, `Other renewables`, `Load`, `Residual load`, both renewable shares, and net
  cross-border trading.
- Rate limit: a token bucket per IP and endpoint, 2 requests per minute with a burst of 4.
  One request per run, and the script honours `Retry-After` when it is refused.

**Licence, confirmed 2026-12-14.** The response declares
`CC BY 4.0 (creativecommons.org/licenses/by/4.0), attribution: energy-charts.info`, and the
API documentation says the same ("unless stated otherwise, the data provided by the
Energy-Charts API is licensed under the CC BY 4.0 license"). The attribution string the
project uses, in the file header and in the interface footer, is:

```
energy-charts.info / Fraunhofer ISE, CC BY 4.0
```

The chart site's own `llms.txt` asks for non-commercial use with attribution to
"Energy-Charts / Fraunhofer ISE", which is narrower than the API's licence; we take the
API's terms, which cover the data we actually read, and credit the same party. This closes
the open question in `PLAN.md` — a derived dataset may be published.

### The bundled year, `src/data/carbon-2025.csv`

**242 kB, 35 040 slots**, on the same timeline as the prices and the load, so slot *i* is
the same quarter-hour in all three files. The mix itself is not bundled: a year of it is
19 MB, and nothing in the product plots individual fuels.

| Fact | 2025 |
| --- | --- |
| min | **294.92** g CO₂eq/kWh, 2025-06-30 12:00 (a sunny Monday noon) |
| max | **904.79** g CO₂eq/kWh, 2025-01-15 20:45 (a January evening) |
| mean | **656.04** g CO₂eq/kWh |
| midday 11:00–13:00 | **534** g/kWh |
| evening 18:00–21:00 | **711** g/kWh |
| night 02:00–04:00 | **721** g/kWh |
| cleanest month | June, **556**; dirtiest February, **758** |

The night is as dirty as the evening: the clean hours are the solar ones. That matters for
the product, because the cheapest hours are the solar ones too — over all 35 040 slots the
price and the intensity correlate at **r = 0.67**, so a plan that follows the money usually
follows the carbon, and the złoty/CO₂ slider has real work only where they part.

### The method

Per quarter-hour, the output-weighted average of each fuel's lifecycle emission factor:

\[ \text{intensity} = \frac{\sum_i \text{MW}_i \times \text{factor}_i}{\sum_i \text{MW}_i} \]

It is the average intensity of the electricity generated in that slot, **not** the marginal
plant that would have ramped if the load had not moved. arXiv:2504.07248 is the reason that
distinction is written down rather than glossed over, and the interface presents the figure
as an estimate.

| Source | g CO₂eq/kWh | Table |
| --- | --- | --- |
| lignite | 1093 | UNECE 2021, §3.1, lignite at 38% net efficiency |
| hard coal | 1001 | UNECE 2021, §3.1, hard coal PC at 39% net efficiency |
| gas | 490 | IPCC AR5 Annex III, gas combined cycle, median |
| oil, coal-derived gas, `Others` | 700 | IPCC AR5 Annex III, other fossil median, as quoted by Ember (2024) |
| biomass | 230 | IPCC AR5 Annex III, dedicated biomass, median |
| solar | 48 | IPCC AR5 Annex III, utility-scale PV, median |
| other renewables | 38 | IPCC AR5 Annex III, geothermal median |
| wind onshore | 11 | IPCC AR5 Annex III, wind onshore, median |
| wind offshore | 12 | IPCC AR5 Annex III, wind offshore, median; Poland's first farm appears in the 2026 mixes |
| hydro | 24 | IPCC AR5 Annex III, hydropower, median |
| pumped storage | 0 | its emissions are counted at the charging slot |
| grid battery | 0 | the same rule: the energy was bought at the charging slot |

Two tables rather than one because coal is half of Polish generation and the IPCC publishes
a single "Coal — PC" row (820) that cannot separate lignite from hard coal, while UNECE
publishes both for European plants. Everything else takes the AR5 median. The factors, the
formula and the list of what is left out are written into the file's own header by
`describeMethod()`, so the method travels with the numbers.

Left out of the sum, each for a stated reason: `Load` and `Residual load` (demand),
the two renewable shares (per cent, not megawatts), net cross-border trading (the
neighbouring mix is not in this file, so this is the **domestic** intensity), and pumped
storage consumption (a load; its emissions sit at the charging slot).

**Cross-check.** Ember, in the Our World in Data export read on 2026-12-14, puts Poland's
2025 intensity at **588.6** g CO₂eq/kWh. Ours is 11% higher, which is the expected direction:
Ember blends capacity-weighted country factors while we take European plant-level coal
factors. `test/carbon.test.js` keeps the annual mean within 20% of Ember's figure, so a
wrong factor or a dropped fuel fails the suite.

Refresh:

```bash
npm run fetch:carbon -- --year 2025   # one request, about three seconds
```

Re-running the script is also the check on the file: unlike the PSE years there is nothing
to spot-check day by day, because the whole year arrives in one response and the script
refuses a response whose resolution, unit, timezone or slot count has changed.

## 4. Reference prices

- **Average household price.** URE, *Średnia cena energii elektrycznej dla gospodarstw
  domowych*: 2025 — **0.9198 zł/kWh** including distribution; 2024 — 0.8280; 2023 — 0.7840.
  <https://www.ure.gov.pl/pl/energia-elektryczna/ceny-wskazniki/7853,Srednia-cena-energii-elektrycznej-dla-gospodarstw-domowych.html>
- **Dynamic distribution tariffs.** Tauron's G14 Dynamic has applied since 1 January 2025;
  Stoen's G12eko was approved on 17 December 2025; three distribution operators had
  introduced such a tariff during 2025 (URE report on dynamic contracts, 2025).

### The reference household, `src/lib/profile.js`

A questionnaire cannot ask for a year of quarter-hours, so the product generates one. The
generated year is checked against a published survey rather than against a number we chose:
GUS, *Zużycie energii w gospodarstwach domowych w 2024 r.* (Statistics Poland, tablica 4 and
§3.4), read 2026-12-14.

| Fact | 2024 |
| --- | --- |
| electricity per household, arithmetic mean | **2 578 kWh** |
| electricity per household, median | **2 000 kWh** |
| decile range per household | 962 – 4 608 kWh |
| electricity per m² of dwelling, city flat | **35.8 kWh** |
| electricity per m² of dwelling, house | **25.1 kWh** |
| electricity per m², national | 33.0 kWh |
| households that heat with electricity | 7.0% |
| households with an electric boiler or water heater | 19.4% |

<https://stat.gov.pl/files/gfx/portalinformacyjny/en/defaultaktualnosci/3304/2/7/1/energy_consumption_in_households_in_2024.pdf>

Two numbers are derived from it. A flat reference of `900 + 480 × persons` reproduces the
**2 000 kWh median at the average Polish household of 2.3 persons** (2 004 kWh). A house is
then a quarter heavier, because GUS measures a larger floor area at a lower intensity per m²
(25.1 against 35.8). The generator itself is built from appliance budgets — a fridge at
0.77 kWh a day, a wash at 0.9, 30 litres of hot water a person a day — so the comparison
between its total and this reference is a real check on the budgets, and
`test/profile.test.js` keeps every size from one to five persons, in both a flat and a
house, within **15%** of it. Today they land between **−11%** and **+2%**, which is the
expected direction: GUS's average includes the 7% of households that heat with electricity
and the 19% that heat water with it, and the reference answers describe neither.

**What it costs.** On the generated year the flat of four uses **2 880 kWh** and pays
**3 218,12 zł** on TAURON G12w against **3 336,44 zł** on its G11 — **118,32 zł** a year at
unchanged consumption — while the same household in a house with a heat pump uses
**7 714 kWh** and the gap grows to **449,41 zł**. The two operators are not a choice: the
household cannot change its distribution operator, so the audit compares within one.

### The 2026 household tariffs, `src/data/tariffs.json`

Two sellers of last resort and the two distribution operators they are paired with, for
groups G11, G12 and G12w. Every rate is transcribed from the URE-approved tariff document
below, netto, as printed. Nothing here comes from a comparison site.

| Document | Company | Decision | Valid |
| --- | --- | --- | --- |
| [TauronSprzedaz.pdf](https://bip.ure.gov.pl/download/3/20340/TauronSprzedaz.pdf) | TAURON Sprzedaż | `DRE.WRE.4211.53.10.2025.ASa1`, 17 Dec 2025 | 2026-01-01 … 2026-12-31 |
| [PGEObrot.pdf](https://bip.ure.gov.pl/download/3/20342/PGEObrot.pdf) | PGE Obrót | `DRE.WRE.4211.55.10.2025.JTr`, 17 Dec 2025 | 2026-01-01 … 2026-12-31 |
| [wyciąg … grup G](https://tauron-dystrybucja.pl/-/media/offer-documents/dystrybucja/aktualna-taryfa/wyciag-z-taryfy-td-sa-na-rok-2026-dla-odbiorcow-grup-g.ashx) | TAURON Dystrybucja | `DRE.WRE.4211.54.8.2025.ASa1`, 17 Dec 2025 | 2026-01-01 … 2026-12-31 |
| [wyciąg … 01.01.2026](https://pgedystrybucja.pl/content/download/cd45f59eac0f9136b8fa66d3c0180f85/file/wyciag-z-taryfy-dla-uslug-dystrybucji-energii-elektrycznej-obowiazujacej-od-dnia-01.01.2026r.pdf) | PGE Dystrybucja | `DRE.WRE.4211.50.7.2025.JTr`, 17 Dec 2025 | 2026-01-01 … 2026-12-31 |

Energy price, PLN/kWh netto. Neither tariff has a commercial fixed charge (*opłata handlowa*).

| Seller | G11 | G12 dzień / noc | G12w szczyt / pozaszczyt |
| --- | --- | --- | --- |
| TAURON Sprzedaż | 0.4970 | 0.5430 / 0.4130 | 0.6220 / 0.4130 |
| PGE Obrót | 0.4982 | 0.5656 / 0.3718 | 0.5821 / 0.4235 |

Network charge, PLN/kWh netto, and the standing charge, PLN/month netto. PGE's G12w prices
sit in its own "dzienna / nocna" columns; the two operators name the same two zones
differently, and the data keeps each operator's words because they are what appears on a
bill.

| Operator | G11 | G12 dzień / noc | G12w szczyt / pozaszczyt | Standing 1-faz / 3-faz |
| --- | --- | --- | --- | --- |
| TAURON Dystrybucja | 0.2464 | 0.2841 / 0.0558 | 0.3298 / 0.0512 | 7.38 / 10.86 (all three groups) |
| PGE Dystrybucja | 0.3469 | 0.4014 / 0.0765 | 0.4276 / 0.0845 | G11 5.50 / 9.98 · G12 8.50 / 14.40 · G12w 9.15 / 14.98 |

Charged on every kWh in every group, netto: jakościowa **0.0332**, OZE **0.0073**,
kogeneracyjna **0.0030**, excise **0.0050**. The capacity charge (*opłata mocowa*) is a
monthly flat rate by annual consumption: **4.29** below 500 kWh, **10.31** to 1 200,
**17.18** to 2 800, **24.05** above. The abonament is **4.56** (Tauron) and **4.50** (PGE)
per month for a one-month settlement cycle.

**Zone hours.** TAURON G12 puts 22:00–06:00 and 13:00–15:00 in the cheap zone all year and
every day; G12w moves all hours of Saturdays, Sundays and statutory holidays there too. PGE
adds a seasonal split: in the summer half (1 April – 30 September) the day zone runs
06:00–15:00 and 17:00–22:00, in the winter half 06:00–13:00 and 15:00–22:00, with the
afternoon dip in the cheap zone; G12w adds the whole weekend and every holiday. Both
operators state that the metering clocks are set to winter time and not changed during
summer time unless the meter maintains the hours itself — the one modelling choice this
table leaves open, recorded in `docs/DECISIONS.md`.

**The check.** Two independent published annual bills reconcile with this table to the
grosz, which is what makes the transcription trustworthy rather than merely careful:

| Case, 1 800 kWh, no abonament | Published | `npm run audit` |
| --- | --- | --- |
| TAURON G11, single-phase | **2 115,77 zł** brutto | 2 115,77 |
| PGE Obrót G11, single-phase | **2 313,19 zł** brutto | 2 313,19 |
| PGE Obrót G11, three-phase | **2 379,31 zł** brutto | 2 379,31 |

The published figures are Selectra's, read 2026-12-14; the rates above are the URE
decisions. The two agree only if the chain — energy + network + three levies + excise +
standing charge + capacity charge, then VAT on the whole — is built the way an invoice is,
so `test/tariff.test.js` pins all three to the grosz.

### The dynamic contract, `sellers.tauron.dynamic`

A dynamic price is not a tariff group. The seller publishes a formula — the day-ahead
fixing plus a fixed addition — and the household keeps whatever distribution group its
meter is on. `src/data/tariffs.json` therefore keeps it in a `dynamic` block on the seller,
not in `groups`, and `dynamicOptionFor` pairs it with the network group the household
already has.

| Fact | Value | Source |
| --- | --- | --- |
| index | **RDN Fixing I** (TGE) | tauron.pl, *Ceny Dynamiczne* |
| seller's addition | **0,1097 zł/kWh brutto** | tauron.pl, "Co wpływa na rachunek końcowy?" |
| the same, netto | **8,42 gr/kWh** netto over excise | (0,1097 / 1,23) − 0,005 = 0,0842 |
| settlement | hourly weighted average over the month | tauron.pl, "rozliczenie odbywa się na podstawie średniej ważonej" |
| minimum price | **0,005 zł/kWh netto** (0,0062 brutto) on the monthly average | cennik par. 2, read through two secondary summaries |
| commercial charge | none | tauron.pl |

The transcription is checkable in the way the regulated bills are: our chain charges the
markup netto and adds excise as its own line, so the two only reproduce the seller's
figure together — (0,0842 + 0,005) × 1,23 = **0,109716**, which is the published 0,1097.
`test/dynamic.test.js` pins that to four decimals, so a wrong markup cannot hide inside a
plausible bill. The minimum price is transcribed from two summaries rather than from the
cennik itself and is flagged as such in the data; on the bundled year it binds in no month
(the lowest monthly average is **0,4306 zł/kWh**), so it moves no figure the product prints.

**What it says, and it is the product's best argument.** On the 2025 price year the flat of
four would pay **3 624,64 zł** on the dynamic contract against **3 336,44 zł** on its G11 —
**288,20 zł more**, at unchanged habits. The reason is in the household's own numbers: its
kilowatt-hours would buy at an average of **494,16 zł/MWh** while the year averaged
**441,87**, because the household uses electricity in the evening. That gap is what moving
the load has to win back, and it is a target the scheduler can now be measured against.
**120,0 kWh** of its year (4,2%) fell in quarter-hours with a negative exchange price.

The fairness panel makes the same point about everybody: at unchanged consumption the
dynamic contract is dearer for **all eight** representative households, from **114,95 zł**
(one person in a flat) to **1 685,61 zł** (four people in a house heated by resistance
radiators). A report that hid that would be selling the product's headline rather than
showing it.

**Resolution.** TAURON settles hourly, the bundled index is a quarter-hour series, and the
audit prices both. They agree to the grosz on the generated profiles — **0,00 zł** — because
`src/lib/profile.js` builds four equal quarter-hours per hour, so averaging cannot move a
bill. The report says exactly that instead of claiming a precision it does not have, and
`test/dynamic.test.js` shows the two settlements do differ once a profile varies inside the
hour. A meter import is where that would start to matter.

**The network side, G14dynamic, is billed off the compass.** TAURON Dystrybucja's 2026
tariff puts four usage classes in place of the usual zones, netto per kWh: **S1 zalecane
użytkowanie 0,0224**, **S2 normalne 0,0893**, **S3 zalecane oszczędzanie 0,3881**,
**S4 wymagane ograniczenie 2,3756**, with the same standing charge as G11 (7,38 / 10,86) and
the same 4,56 abonament. The tariff itself says the fixed network component for group G is
charged per month, so there is no per-kWh addition to the four class rates.

The hours come from PSE's *Energetyczny kompas*, bundled as a year in
`src/data/compass-2025.csv` (see §5), and the pairing of the cennik with the group is
what a household on G14dynamic actually buys. On the flat of four's 2 880 kWh the classes
land at **S2 76%, S3 12%, S1 12%, S4 0%** of its energy, which is **424,59 zł brutto** of
network instead of G11's **872,85** — a bill of **3 176,39 zł** against **3 336,44** on G11
and **3 218,12** on G12w. The saving of **160,05 zł** is the largest the audit finds for that
household, and it is not free: the 12% of its year that lands in S3 is charged 0,3881 zł/kWh,
and S4 costs 2,3756. The fairness panel keeps the product honest about it — 7 of 8
representative households pay less, and the five-person heat-pump house with 6 kWp pays
**152,23 zł more** because its winter evening is what it is.

**PGE is not transcribed.** PGE Obrót sells a dynamic contract too, but two sources read on
2026-12-14 disagree about its addition (0,1113 zł/kWh brutto on Selectra, 0,1052 on
VoltValue citing URE), so `dynamicOptionFor` returns null for that operator and the audit
shows no dynamic row there. A number with an error nobody can size is worse than a gap.
PGE Dystrybucja also has no compass-driven group, so `g14OptionFor` returns null for it and
a PGE report keeps its three regulated rows and no dynamic one.

**What is deliberately not sized.** The bundled index is PSE's RCE, not TGE's Fixing I. They
are the same day-ahead market, but different published series, and the difference between
them cannot be measured from the files in this repository. The report says that in one
sentence instead of estimating it. Bundling a year of Fixing I is the way to close it.

**Caveats, all of them small and all of them stated.**

- Jakościowa was **0.0331** in the December 2025 decisions and rose to **0.0332** from
  1 February 2026, after PSE's transmission tariff changed. We use 0.0332 for the whole
  year, which is 0.18 zł on a 1 800 kWh year and identical in every tariff, so it cannot
  move a ranking.
- From 1 October 2026 the *abonament* moved from the operator to the seller, at 4.59 zł
  netto for PGE Obrót (URE, 17 November 2026). The amount barely changes and we keep one
  figure for the year.
- Only G11, G12 and G12w are transcribed as tariff groups, plus TAURON's dynamic cennik
  and the G14dynamic network group it is sold with. G13, G12n, G12as and G12e wait, as do
  Enea, Energa and Stoen.
- The dynamic contract is priced twice: on the household's **current** distribution group,
  which is what a household keeps when it changes only the energy price, and on
  **G14dynamic**, whose network charge follows the compass. The second is the offer the two
  halves were built for, and the one the report ranks.
- The **spread a household can act on is smaller than the spread in the table**. A household
  cannot choose its operator, so the comparison that matters is within one operator: on the
  stated 2 000 kWh shape, Tauron's three groups span 91 zł a year and PGE's span 170 zł,
  while the gap between the two operators' best tariffs is 316 zł. The seller barely matters
  at all: the two regulated G11 energy prices differ by 0.12 gr per kWh, which is 2.40 zł netto on
  a 2 000 kWh year. The audit must therefore say *which* of these numbers is a choice.

## 5. Energetyczny Kompas — PSE `pdgsz`

```
https://api.raporty.pse.pl/api/pdgsz?$filter=business_date eq '2025-06-10' and is_active eq true
```

PSE's *Energetyczny kompas* is the system operator's hourly recommendation for how the grid
wants to be used, and it is the zone schedule of TAURON's G14dynamic group: the distribution
tariff says in so many words that the time zones for G14dynamic are the ones in the compass.
The API publishes it as one row per hour with a code in `usage_fcst`, which PSE's own
endpoint map (`https://api.raporty.pse.pl/EndpointsMap.pdf`, page 5) spells out:

| `usage_fcst` | PSE's wording                 | class | G14dynamic, netto |
| ------------ | ----------------------------- | ----- | ----------------- |
| 0            | ZALECANE UŻYTKOWANIE          | S1    | 0,0224 zł/kWh     |
| 1            | NORMALNE UŻYTKOWANIE          | S2    | 0,0893 zł/kWh     |
| 2            | ZALECANE OSZCZĘDZANIE         | S3    | 0,3881 zł/kWh     |
| 3            | WYMAGANE OGRANICZENIE         | S4    | 2,3756 zł/kWh     |

- Hourly, and `dtime_utc` is the **start** of the hour here — unlike the 15-minute price and
  load entities, where it marks the end. Every hour covers four quarter-hours.
- PSE revises the day's compass as the system moves, so a business date carries many rows per
  hour. The rows the API marks `is_active` are the ones in force, and TAURON settles on the
  zones fixed **after the day ended** (its G14dynamic page says so), so the bundle keeps the
  settled value of each hour: `is_active eq true`, and the latest publication where PSE
  repeats an hour.
- A day is 24 hours, 23 on 2025-03-30 and 25 on 2025-10-26. The year is 35 040 quarter-hours
  on the same timeline as the prices, the load and the carbon, so slot *i* is one instant in
  all four files.
- History reaches back to at least 2024-12-25; the year is fetched one business date per
  request, like the two PSE years.

### The bundled year, `src/data/compass-2025.csv`

**69 kB, 35 040 slots**, one integer class per row, fetched 2026-12-14, `filled: 0`.

| Class | Slots  | Share of the year | Mean RCE in those slots | Mean KSE load |
| ----- | ------ | ----------------- | ----------------------- | ------------- |
| S1    | 5 164  | **14,7%**         | **183,89 zł/MWh**       | 16 675 MW     |
| S2    | 27 488 | **78,4%**         | 469,52                  | 18 115 MW     |
| S3    | 2 376  | **6,8%**          | 678,69                  | 20 645 MW     |
| S4    | 12     | 0,0%              | 1 212,98                | 19 118 MW     |

The classes are where the tariff says they are: S1 sits on the cheapest, sunniest quarter-hours
of the year (its mean price is a third of S2's), S3 on the evening peak, and the twelve S4
quarter-hours are three hours of system stress — 2025-06-02 20:00 local, the year's highest
price (**1 864,27 zł/MWh**), 2025-06-30 20:00 and 2025-09-20 19:00. `test/compass.test.js`
asserts that ordering against the bundled price year rather than against the code that maps
the codes, so a reversed mapping fails the suite.

The share of S3 is the number that decides whether G14dynamic is cheap: at 0,3881 zł/kWh it
costs more than G11's flat 0,2464, and a household would have to put roughly 60% of its
kilowatt-hours into S3 hours to lose the network comparison outright. The compass of 2026
looks like 2025's — a sample of 20 days across January, April, July, October and November
2026 read 19% S1, 76% S2 and 5% S3 — so the finding is not an artefact of one algorithm;
PSE changed how the compass is computed in 2026, and the change moved stability rather than
the mix.

Refresh and check:

```bash
npm run fetch:compass -- --year 2025   # 365 requests, about two minutes
```

The script refuses a `usage_fcst` outside 0-3, an hour that falls outside the year, or two
hours claiming the same quarter-hour, and reads the file back through the codec before it
declares success. `test/data.test.js` asserts the compass starts on the price timeline with
the same slot count, and `test/compass.test.js` (10 tests) pins the class shares, the
92- and 100-slot days, the bill arithmetic and the audit's own numbers.

## 6. Market context worth quoting in the interface

- Dynamic price contracts have been available to Polish households from every seller with
  at least 200 000 customers since **24 August 2024** (URE).
- By the end of 2025, **about 4 800 households** had one — growth of nearly 3 500% in a
  year, from a very small base. **73%** of them were prosumers. URE's own framing is that
  the offer suits customers who follow the exchange and can move their consumption.
  <https://www.ure.gov.pl/pl/urzad/informacje-ogolne/aktualnosci/13308,Juz-ponad-48-tys-gospodarstw-domowych-korzysta-z-umow-z-cenami-dynamicznymi.html>
- A dynamic contract means giving up the maximum-price protection that applied to
  households (500 zł/MWh net in 2025), so the downside is real and the tool must show it.

## 7. What we deliberately do not use

- No API keys, no paid services, no LLM calls at runtime.
- No live weather. A PV estimate uses a clear-sky model with a seasonal factor, and the
  interface labels it as an estimate rather than a forecast.
- No personal data. Profiles are generated locally from a questionnaire; an uploaded meter
  file is parsed in the browser and never leaves it.
