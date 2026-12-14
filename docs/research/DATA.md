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
- Observed range: **−282.14** PLN/MWh (2025-01-01) to **2 078.71** PLN/MWh (2026-12-13).
- Published for the next day around 13:30 local time, which is the deadline our planner
  has to respect.

The bundled day `src/data/day-2026-12-13.json` is this endpoint, unmodified except for
rounding to 2 decimals: min 424.21, max 2 078.71, mean 989.77.

## 2. National load — PSE `kse-load`

```
https://api.raporty.pse.pl/api/kse-load?$filter=business_date eq '2026-12-13'
```

15-minute actual and forecast national demand in MW (`load_actual`, `load_fcst`). Used for
the scale view: how much of the evening peak a given number of households could remove.

- Note: this entity rejects a plain `?business_date=` parameter and needs the OData
  `$filter` form, unlike the price endpoint.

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
