# Submission — what goes in the form, and the evidence behind it

The entry is a website, so the rules (B, points 17–19) ask for three things: a public source
repository, a description of the app, and the app at a publicly reachable address, plus install
instructions if any are needed, completable within ten minutes. Everything below is ready to paste
into the form; the checklist at the end says how each requirement was checked and what is still
open.

## The fields

**Repository:** <https://github.com/morawskidotmy/hh27> — public, licence AGPL-3.0, no build step,
no runtime dependencies.

**App:** <https://morawskidotmy.github.io/hh27/> — the same files as `main`, served by GitHub Pages.

**Installation:** nothing to install. The app is the address above; it is checked in a current
Chrome (headless Chromium, 320–1440 px) and in a current Firefox (162, 390 px), on a phone and a
desktop, and it keeps working offline because the year of data is bundled.

### Short description (one or two sentences, ~300 characters)

> Przesuń Prąd liczy, ile polskie gospodarstwo zapłaci za prąd w każdej taryfie, i mówi, o której
> godzinie włączyć pranie, zmywarkę i ładowanie auta, żeby zapłacić mniej. Przelicza prawdziwy rok
> cen PSE przez rok zużycia domu, a plan dnia układa pod terminem i wspólnym bezpiecznikiem. Bez
> konta, bez kluczy API, działa też bez internetu.

### Long description (~1 500 characters)

> Prąd w Polsce przestał mieć jedną cenę: na giełdzie dnia następnego dobowa cena potrafi zmienić
> się pięciokrotnie, a umowy z ceną dynamiczną są dostępne od sierpnia 2024 r. — i mimo to korzysta
> z nich ok. 4 800 gospodarstw w kraju. Przesuń Prąd odpowiada na dwa pytania, które z tego wynikają:
> **na jakiej taryfie ten dom zapłaci najmniej** i **kiedy uruchomić pralkę, zmywarkę i ładowanie
> auta**, żeby zapłacić mniej, nie zmieniając przyzwyczajeń bardziej, niż to konieczne.
>
> Osiem pytań (ile osób, dom czy mieszkanie, czym grzane, czym gotowane, jakie urządzenia, auto,
> panele) buduje rok zużycia w kwadransach. Ten rok jest przeliczany przez prawdziwy rok cen PSE —
> 35 040 kwadransów 2025 r. — pod każdą taryfą operatora: G11, G12, G12w, umową z ceną dynamiczną
> (RDN Fixing I plus marża sprzedawcy) i G14dynamic, której opłata sieciowa idzie za klasą PSE
> (Energetyczny Kompas). Raport podaje rachunek w złotych na rok, różnicę do obecnej taryfy i mówi,
> komu zmiana podniosłaby rachunek — na panelu ośmiu typowych gospodarstw.
>
> Plan dnia stawia cykle w najtańszych godzinach pod terminem (pranie do 23:00, auto naładowane do
> 07:00) i pod wspólnym bezpiecznikiem domu, na prognozie tła dopasowanej do tego domu. Dla każdego
> urządzenia widać, jaką alternatywę plan pobił i o ile. Suwak złoty/CO₂ wycenia kilogram emisji i
> przelicza plan na tych samych danych. Widok skali mnoży plan przez tysiąc, dziesięć tysięcy i sto
> tysięcy gospodarstw i odejmuje go od prawdziwej krajowej krzywej zapotrzebowania.
>
> Dane: PSE (ceny RCE, zapotrzebowanie KSE, Energetyczny Kompas), energy-charts.info / Fraunhofer ISE
> (intensywność emisji, CC BY 4.0), taryfy TAURON i PGE zatwierdzone przez URE. Bez kluczy API, bez
> usług płatnych, bez wywołań modeli językowych w czasie działania — wszystko liczy się w przeglądarce
> deterministycznymi algorytmami, na danych dołączonych do repozytorium.

### What a juror should try (five lines, two minutes)

1. Open the address. The report is already there for a flat of four; the figure at the top is the
   year's saving, and the table under it ranks every offer of that operator.
2. Change one answer in `Twój dom` — a house instead of a flat, or a heat pump — and watch the
   figure and the ranking move without a reload.
3. Scroll to `Plan na jutro`: the curve is the one PSE published for tomorrow — or, before the
   afternoon, a forecast of it fitted on the last fortnight, with the line above saying so and how
   wrong it can be — and the wash and the dishwasher are placed where that household's own tariff is
   cheapest. `Dlaczego tutaj` says what each placement beat, in złoty.
4. Move the `złoty ↔ CO₂` slider: the plan re-solves on a shadow price for a kilogram of CO₂.
5. Scroll to `Skala`: a hundred thousand households like this one, subtracted from the national load
   curve.

## Theme and areas

The theme is *Power Up! Zaprogramuj energię jutra*. The entry sits in two of the eight inspiration
areas, and the second one is the reason it exists:

- **Energia dostępna dla wszystkich** — the beneficiary is a household with a bill: choosing a
  tariff, understanding a dynamic one, and spending less without buying hardware.
- **Inteligentne zarządzanie energią** — a constrained optimiser over a year of quarter-hours, a
  forecast of the house's own background, and a złoty/CO₂ trade-off.
- **Edukacja i świadomość energetyczna** — every figure carries its method, and the app works from a
  file:// copy with no network, so it can be used in a classroom.

## How it meets the rubric (B, point 22)

| Criterion | Points | What the entry offers |
| --- | --- | --- |
| Social usefulness | 1–5 | A named household, a bill in złoty per year, and the tariff it should be on. The dynamic contract is priced honestly: it costs the flat of four **288,20 zł more** at unchanged habits, and the plan wins back **205,07 zł** of that — 71%, not all of it, and the report says so. |
| The idea | 1–5 | Not a dashboard: a counterfactual replay of a real year of market prices through one house under every offer, including the one whose network charge follows PSE's compass class. |
| Aesthetics | 1–3 | One page, dark, the number first at 35 px on a phone and 48 px on a desktop, the report before the questions on a phone, no sideways scroll from 320 px. |
| Responsiveness (speed) | 1–3 | No framework, no build step, no dependencies. A year of 35 040 quarter-hours is re-priced in about 2 ms per tariff; an answer change repaints the whole report in **67 ms** in the browser. |
| Technology bonus | 0–2 | A forecast fitted on real PSE data and scored against a seasonal-naive baseline (**3,1%** against **4,6%** on 351 held-out days), an exact constrained optimiser checked against brute force, and four quarter-hour Polish datasets at 15-minute resolution. |

## Requirements checklist (rules B, points 17–19)

- [x] **Public source repository** — <https://github.com/morawskidotmy/hh27>, licence AGPL-3.0, no
      secrets in the tree, no build step: a clean clone runs with `npm run dev` on Node 22.
- [x] **Description of the app** — the long description above; the repository's `README.md` and
      `docs/CONCEPT.md` carry the same argument at length.
- [x] **App at a publicly reachable address** — <https://morawskidotmy.github.io/hh27/> answers 200
      and serves the same `src/lib/audit.js` as `main` (checked 2026-12-14: identical SHA-256).
- [x] **Works in a current Chrome** — every design pass in `PLAN.md` was checked in headless
      Chromium at 320–1440 px with no console errors.
- [x] **Works in a current Firefox** — checked 2026-12-14 in Firefox 162 at 390 px: the report, the
      tariff table, the fairness panel, tomorrow's plan, the `why` rows, the scale view and the SVG
      chart all render, with no console errors and no sideways scroll.
- [x] **Installation within ten minutes** — there is none: the address is the app. A local copy is
      `git clone` + `npm run dev` (Node 22, no `npm install`), about a minute including the clone.
- [x] **Social purpose and theme** — see the areas above; the saving is in złoty for a household, not
      in a system diagram.
- [x] **Original work, no third-party rights infringed** — all code is ours; the data is PSE's public
      keyless API (RCE, KSE, pdgsz — the endpoint states no licence terms, and the page footer credits
      PSE as the source), energy-charts.info under **CC BY 4.0** (credited in the page footer), and the
      tariff figures transcribed from URE-approved documents with each decision number in
      `src/data/tariffs.json` and `docs/research/DATA.md`.
- [x] **Unfinished-prototype clause** (B, point 17) — not needed: the product works end to end, and
      what is unfinished is listed in `PLAN.md` rather than hidden.
- [ ] **Registration by 28 December 2026** — page A says 28 December; rules point 10 still carries
      the previous edition's 9 November 2025. Register before 28 December and confirm the date by
      email (`hackheroes@media30.pl`).
- [ ] **Submission by 31 January 2027, 23:59** — this form, filled from the text above.

## What is deliberately not claimed

- The household's year is a model, not a meter reading — unless the reader uploads a CSV export, in
  which case the report says so. The model lands within 15% of GUS's 2024 survey for every household
  size from one to five persons.
- The forecast's 0,4% error on the card is measured on a generated year that repeats weekly; the
  number that says what the method is worth is the national load's **3,1%**, and the card prints both.
- Hourly and quarter-hour settlement of the dynamic contract agree here only because the generated
  profile is hourly; the report says that instead of claiming a precision the model does not have.
- The scale view is a simulation: a shift that large would move the night's price and carbon too.
