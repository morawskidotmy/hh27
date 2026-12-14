# DEMO — the five minutes

The script for the demo in `CONCEPT.md` §4, with the figures this repository's
bundled data produces. The demo never depends on tomorrow's curve: every number
below comes from the bundled day, 13 December, the one day the page carries with
both of its curves and can plan without a network.

**Rehearse it.** `npm run demo` performs these beats in a headless browser, reads
every figure below from the page and fails if one has moved. `npm test` keeps this
document and that walk in step: a figure the walk reads must appear here.

**Run it.** <https://morawskidotmy.github.io/hh27/> or `npm run dev` →
<http://localhost:5173>. Nothing to install, no account, no key.

## Before the clock starts

- **The household:** four people in a house with a heat pump for heating and for
  hot water, an induction hob, a washing machine, a dishwasher and an electric
  car — no panels. That is four clicks, listed at 0:30; the other four answers are
  the page's defaults and are already the family's.
- **The day:** the card must show **13 grudnia**. If it shows tomorrow's date and
  offers `Pokaż dobę z emisją CO₂ (13 grudnia)`, click that button: only that day
  carries the emission curve and the slider. If the amber line says the prices for
  tomorrow could not be fetched, the card is already on 13 December — that is the
  offline proof, not a failure.
- **The window:** a desktop browser at 1100 × 800 or wider, zoom 100%. The report
  and the questions then sit side by side, so an answer changes a number that is
  already on screen. On a phone the report comes first and the questions after it,
  and the saving is pinned to the top of the form; the figures are the same.
- **The cursor:** visible and slow. Point at the figure you are about to say.

## 0:00 — The problem in one chart

**On screen.** `Plan na dzień` and its chart: one real Polish day of quarter-hour
prices, 96 points, the appliances sitting on it, and the emission curve behind
them. Under the heading, the caption says which side is published and which is a
forecast: `krzywa PSE na 13 grudnia`.

**Do.** Scroll to the chart. Point at the trough and then at the peak.

**Figures.** 646 zł/MWh at 00:00 · 2 301 zł/MWh at 15:00 · 3,6× peak over trough.

**Say.** „Jedna doba polskich cen: od 646 do 2 301 złotych za megawatogodzinę,
prawie cztery razy. Z piętnastu milionów gospodarstw umowę, która tę cenę widzi,
ma cztery tysiące osiemset."

## 0:30 — Eight questions

**Do.** In `Twój dom`, answer four of the eight: `Dom`, then `Pompa ciepła` under
`Czym ogrzewasz dom?`, `Pompa ciepła` under `Czym podgrzewasz wodę?`, and `Auto
elektryczne`. The other four are already the family's: 4 osoby, płyta elektryczna,
pralka i zmywarka, brak paneli.

**Figures.** The household line reads `4 osoby · dom · pompa ciepła · płyta
elektryczna · pralka i zmywarka · auto elektryczne`. The report beside the form
already says 473,26 zł; on a phone the strip at the top of the form says
−473,26 zł w roku.

**Say.** „Osiem odpowiedzi i rachunek liczy się od razu, w przeglądarce — bez
wysyłania czegokolwiek na serwer."

## 1:15 — The year report

**On screen.** `Raport roku`: the figure, the four cards under it, the five-row
tariff table and the fairness panel.

**Figures.** Today on G11: 10 149,07 zł a year. The best offer, Ceny Dynamiczne ·
sieć G14dynamic, 9 675,81 zł. G12w 9 848,74 zł, which is −300,34 zł against today;
the dynamic contract sold on the G11 network +1 048,76 zł. The year emits 6 658 kg
CO₂. And the fairness panel names who the winner hurts: `5 osób, dom, pompa ciepła,
PV 6 kWp +152,23 zł` pays more.

**Say.** „Dziś G11: dziesięć tysięcy sto czterdzieści dziewięć złotych w roku.
Najtańsza umowa: dziewięć tysięcy sześćset siedemdziesiąt sześć — czterysta
siedemdziesiąt trzy złote mniej, bez zmiany nawyków. I uczciwie: jednemu z ośmiu
typowych gospodarstw ta taryfa podniosłaby rachunek o sto pięćdziesiąt dwa złote."

## 2:15 — The day on the tariff the year plan leaves cheapest

**On screen.** The amber line: `Sieć droższa od 13:00 do 14:00: 0,3881 zł/kWh (S3)
zamiast 0,0893`.

**Do.** In `Co chcesz przesunąć?` click `Samochód elektryczny`. The car is the load
worth moving: 18 kWh in one cycle.

**Figures.** The plan places the car at Samochód elektryczny 04:15–06:45, the wash
at Pralka 06:15–08:15 and the dishwasher at Zmywarka 06:00–07:30. The summary under
the table reads WIECZOREM, BEZ PLANU 32,50 zł → Z PLANEM 13,96 zł, which is −18,53 zł
and 57% mniej. The connection: bez planu 11,03 kW — ponad przyłączem, z planem
10,83 kW przy przyłączu 11 kW. The year line: 949,95 zł, 91% of the 1 048,76 zł the
dynamic contract adds at unchanged habits, and it closes with the offer that wins once the
plan is followed — Ceny Dynamiczne · sieć G14dynamic, 8 392,05 zł, which is 1 757,03 zł
below G11 after G11's own plan (a flat tariff cannot move a plan).

**Say.** „Auto ładuje się o 04:15 zamiast o 18:00, pranie o 06:15, bo o 06:00 stoją
już zmywarka i auto. Wieczorne trzydzieści dwa i pół złotego robi się czternaście.
Bez planu ta doba przekracza przyłącze — z planem nie."

## 3:00 — The slider

**Do.** Drag `Cel planu` to the far right, `CO₂`.

**Figures.** The car moves to samochód elektryczny o 00:00 zamiast 04:15 and the
wash to 06:00. The note under the slider says it costs 0,14 zł więcej i 0,79 kg
mniej. The day costs 14,11 zł and emits 12,6 kg instead of 15,3 kg at the usual
times.

**Say.** „Plan czystszy o siedemdziesiąt dziewięć dekagramów kosztuje czternaście
groszy więcej. Tyle kosztuje czystsza doba — nie trzeba w to wierzyć na słowo."

## 3:40 — Why

**On screen.** The `Dlaczego` rows under the plan table, one per appliance.

**Figures.** The car: 04:15 zamiast 18:00, at 705 zł/MWh o 04:15 zamiast
1 728 zł/MWh o 18:00, so the cycle costs 12,58 zł zamiast 29,45 zł. The wash: its
row says the cheapest hour in the window, 06:00, jest zajęta: stoją tam zmywarka i
samochód elektryczny — the plan takes 06:15 for 0,02 zł more rather than break the
fuse.

**Say.** „Każda decyzja ma swoją alternatywę i swoją liczbę: pralka o 06:15, bo o
06:00 przyłącze by nie wytrzymało."

## 4:15 — Scale

**On screen.** `Skala`, the slider at 100 000 households.

**Figures.** 923 MW off the evening peak at 20:00, when the country draws 20 221 MW
on average — 4,6% — and 245 GWh moved out of the 17:00–21:00 window in the year,
2 450 kWh per household. That is 0,67% of Poland's ~15 mln households.

**Say.** „Sto tysięcy takich domów zdejmuje dziewięćset dwadzieścia trzy megawaty
z wieczornego szczytu — cztery i pół procent krajowego zapotrzebowania o 20:00."

## 4:30 — How it is built

**On screen.** The footer: the sources, the licence, the method.

**Figures.** The household's forecast is 2,3% off on 351 held-out days; the naive
"same as last week" is 5,0%. No key, no server, no build step: static files, and
one optional request for tomorrow's curve.

**Say.** „Dwa publiczne zbiory PSE, prognoza dopasowana offline i optymalizator —
bez kluczy, bez serwera, bez instalacji. Adres otwiera się na telefonie i działa
bez sieci."

## If asked

- **With a roof.** The same house with 6 kWp: the switch shrinks to 105,02 zł on
  G12 (7 635,27 zł → 7 530,25 zł), because the panels already cover the day. The
  plan is still worth 1 117,64 zł on G12. The roof answers the tariff question and
  leaves the timing question.
- **The default flat of four.** 160,05 zł a year on G14dynamic (3 336,44 zł →
  3 176,39 zł), and its day card saves 1,68 zł of 3,04 zł without a car.
- **The dynamic contract alone.** On the G11 network it costs +1 048,76 zł at
  unchanged habits; the plan wins back 949,95 zł of that, 91%, and 98,81 zł stays.
  That is why the report ranks the compass network above it.
- **Where a figure comes from.** `npm run audit -- --people 4 --building house
  --heating heatPump --hot-water heatPump --car ev` prints the report;
  `npm run plan` with the same flags prints the year plan; `npm run tomorrow`
  prints the day.
- **Before PSE publishes.** Run in the morning and the card is on a forecast of
  tomorrow's price instead of the published curve: the amber line names the model
  and the error it scores on the bundled year (19,5% of the day's price), and the
  plan on it is worth grosze less than the one the published curve would give. The
  walk blocks the network, so the recording always sees the sample day.
- **Not modelled.** Heat-pump preheat, PV net-billing settlement, a battery, and a
  price for the emissions a shift causes. The card says which side is a forecast,
  and the emission number is labelled an estimate.

## What the recording needs

Five minutes, one take, 1100 × 800, no cuts. The times above are the script's, not
a rule: if a beat lands early, wait on the figure rather than the clock. The page
is deterministic — the figures are the ones the rehearsal has just checked — so
say them, do not hunt for them on screen.

The one state that can differ is the day card's first: online it opens on
tomorrow's published curve, which has no emission curve and no slider. Click
`Pokaż dobę z emisją CO₂ (13 grudnia)` before 2:15. Offline the card is already
there and its amber line says why.

If the page disagrees with this script — a refreshed tariff, a new day — run
`npm run demo`: it prints the figure that moved next to the one the page shows,
and the script is what changes.
