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
rounding to 2 decimals: min 424.21, max 2 078.71, mean 989.77.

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
https://api.energy-charts.info/public_power?country=pl&start=2026-12-12&end=2026-12-12
```

Fraunhofer ISE's energy-charts API, keyless, 15-minute generation by source for Poland:
lignite, hard coal, gas, oil, biomass, onshore and offshore wind, solar, hydro, pumped
storage, battery, plus `Load` and `Residual load`. A one-month request (November 2026)
returned 2 880 slots × 22 series in about 400 kB.

Carbon intensity is computed from this mix with published emission factors, in a script,
at build time. It is an **estimate**, and the interface says so.

- Licence and attribution must be confirmed before publishing a derived dataset; the
  site is the reference. Recorded as an open item in `PLAN.md`.

## 4. Reference prices

- **Average household price.** URE, *Średnia cena energii elektrycznej dla gospodarstw
  domowych*: 2025 — **0.9198 zł/kWh** including distribution; 2024 — 0.8280; 2023 — 0.7840.
  <https://www.ure.gov.pl/pl/energia-elektryczna/ceny-wskazniki/7853,Srednia-cena-energii-elektrycznej-dla-gospodarstw-domowych.html>
- **Tariff price lists.** Seller tariffs are approved annually by URE. The 2026 PGE Obrót
  list, for example, prices G11 energy at 0.6189 zł/kWh gross, or 1.0991 zł/kWh including
  distribution. Tauron, Enea, Energa and Stoen publish their own. Each table must be
  transcribed with its decision date and a link, never from memory.
- **Dynamic distribution tariffs.** Tauron's G14 Dynamic has applied since 1 January 2025;
  Stoen's G12eko was approved on 17 December 2025; three distribution operators had
  introduced such a tariff during 2025 (URE report on dynamic contracts, 2025).

## 5. Market context worth quoting in the interface

- Dynamic price contracts have been available to Polish households from every seller with
  at least 200 000 customers since **24 August 2024** (URE).
- By the end of 2025, **about 4 800 households** had one — growth of nearly 3 500% in a
  year, from a very small base. **73%** of them were prosumers. URE's own framing is that
  the offer suits customers who follow the exchange and can move their consumption.
  <https://www.ure.gov.pl/pl/urzad/informacje-ogolne/aktualnosci/13308,Juz-ponad-48-tys-gospodarstw-domowych-korzysta-z-umow-z-cenami-dynamicznymi.html>
- A dynamic contract means giving up the maximum-price protection that applied to
  households (500 zł/MWh net in 2025), so the downside is real and the tool must show it.

## 6. What we deliberately do not use

- No API keys, no paid services, no LLM calls at runtime.
- No live weather. A PV estimate uses a clear-sky model with a seasonal factor, and the
  interface labels it as an estimate rather than a forecast.
- No personal data. Profiles are generated locally from a questionnaire; an uploaded meter
  file is parsed in the browser and never leaves it.
