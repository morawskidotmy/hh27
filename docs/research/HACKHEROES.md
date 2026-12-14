# Hack Heroes 2026 — the competition, as published

Fetched 2026-12-14 from the pages listed under each section. Everything below is a
record of what those pages say, in English, with the original Polish wording where
it matters. Where a page is silent, the entry says **unknown** instead of guessing.

Sources:

- A — <https://hackheroes.pl/index.php/hack-heroes-2026/> (theme, areas, schedule, registration)
- B — <https://hackheroes.pl/index.php/regulamin/> (rules: participants, judging, prizes, technical requirements)
- C — <https://hackheroes.pl/index.php/hack-heroes-2025/> (previous edition, for calibration)
- D — <https://hackheroes.pl/index.php/kontakt/> (organiser contact)

There is no FAQ page on the site: the page list served by `/wp-json/wp/v2/pages`
contains only the editions 2016–2026, the rules and the contact page.

## 1. The theme

**"Power Up! Zaprogramuj energię jutra"** (A). The XI edition asks how to make energy
available, safe and affordable; how to use data, algorithms and AI to manage resources
better; and how to produce, store and use energy more intelligently.

## 2. The eight inspiration areas (A)

The page calls them *inspiracje*, not categories: "katalog możliwych projektów nie jest
zamknięty" — the catalogue of possible projects is not closed, and teams may combine
areas.

1. **Inteligentne zarządzanie energią** — smart energy management. Apps that monitor
   consumption, systems that control devices, algorithms that predict demand, tools
   that cut losses in homes, schools and workplaces.
2. **Energia dostępna dla wszystkich** — energy affordable for everyone. Analysing
   bills, choosing tariffs, planning spending, supporting people at risk of energy
   poverty.
3. **Bezpieczeństwo i niezależność energetyczna** — security and energy independence.
   Outage warning systems, blackout simulators, apps that help residents during a
   crisis, tools that raise a community's independence.
4. **Energia w dobie sztucznej inteligencji** — energy in the age of AI. Using AI to
   optimise consumption, reducing the energy cost of digital technology, writing
   software that is fast and energy-efficient.
5. **Nowoczesne źródła i magazynowanie energii** — modern sources and storage. Solar,
   wind, nuclear, hydrogen, storage; simulators and analytical tools.
6. **Energia w miastach i transporcie** — energy in cities and transport. Electromobility,
   smart street lighting, public transport optimisation, EV charging networks.
7. **Energia, przemysł i gospodarka** — energy, industry and economy. IT that helps
   companies cut costs and use resources better, in small firms, large plants,
   agriculture or data centres.
8. **Edukacja i świadomość energetyczna** — education and energy awareness. Games,
   interactive simulations, data visualisations that make energy understandable.

## 3. What a project may be (A)

A mobile or web app, a game, a simulator, an analytical tool, a system using artificial
intelligence, an Internet of Things solution, "or a completely different IT product".
Projects may address a small local problem or a global one. The page states explicitly
that teams do not need to be energy experts.

Rules B, point 17, adds that an entry may be a finished product **or an unfinished
prototype** — a prototype only has to include source code — and that IoT projects,
including hardware prototypes, are eligible.

## 4. What teams may use (A)

Open data, sensor data, predictive algorithms, machine learning, and their own models
and simulations ("własne modele i symulacje"). No restriction on languages, frameworks
or hosting appears in either page.

## 5. Schedule as published

| What | When | Source |
| --- | --- | --- |
| Theme published | 1 December 2026 | B, point 14; A |
| Competition stage | 1 December 2026 – 31 January 2027 | A ("od 1 grudnia do 31 stycznia") |
| Team registration | by 28 December | A ("Do 28 grudnia możecie zgłaszać swoje zespoły") |
| Project submission | 31 January 2027, 23:59 | A, B point 11 |
| Finalists announced | by 28 February 2027 | B, point 15 |
| Jury judging | February 2027 | A ("W lutym jury dokona oceny") |
| Gala | March 2027, in Warsaw, by 31 March | A, B point 16 |

Two caveats:

- A does not print a year next to "28 grudnia". The edition is 2026/2027 and the stage
  ends 31 January 2027, so 28 December 2026 is the only reading that fits, but the page
  does not say it.
- B still carries dates from the previous edition: point 10 says teams register "do
  9 listopada 2025r." and point 19 mentions source code by "30 grudnia 2025r.". These
  contradict A and the rest of B. Treat A's 28 December as current and confirm by email
  (`hackheroes@media30.pl`, source B point 26) before relying on either date.

## 6. How entries are judged (B, point 22)

This is the only quantitative information the site publishes about scoring. The
Kapituła (jury) consists of programming and social-competence experts.

| Criterion | Polish wording | Points |
| --- | --- | --- |
| Social usefulness | przydatność społeczna | 1–5 |
| The idea | pomysł | 1–5 |
| Execution — visual side | wykonanie – część estetyczna | 1–3 |
| Execution — responsiveness | wykonanie – responsywność *(w znaczeniu szybkości działania)* | 1–3 |
| Technology bonus | wykorzystane technologie — extra points for unusual or new technology | 0–2 |

Maximum 18 points. The bonus list names: beacons, NFC, big data, 3D, artificial
intelligence, distance sensors, Kinect, Google Cardboard, augmented reality.

Two things worth noticing:

- "Responsywność" is glossed **as speed of operation**, not as mobile layout. Performance
  is scored explicitly.
- Social usefulness and the idea together carry 10 of the 18 points. A beautiful but
  pointless app cannot win.

The rubric's weighting, tie-breaking rules, and whether these exact criteria apply to
the 2026/2027 edition are **unknown** — B is titled for 2026-2027, but it is a standing
document that has been carried over before, so the numbers may be revised.

## 7. Submission requirements (B, points 17–19)

An entry must include:

- source code, as a link to GitHub or another public repository, or as an email attachment;
- a description of the app;
- the app itself, in the form required below.

Technical requirements, by form:

- **Website**: hosted on a server (even a temporary one) at a publicly reachable address,
  working in the latest stable Firefox or Chrome.
- **Android**: an APK file, a Google Play listing, or source code that compiles without
  extra configuration.
- **iOS**: App Store, or source code that compiles without extra configuration.
- **Windows / macOS / Linux**: a binary, or source code that compiles without extra
  configuration.
- Installation instructions, if needed, must be completable **within 10 minutes** using
  publicly available tools, counting the time to download packages.
- Source code must be in a public repository or delivered to the organiser.

Also: the app must serve a social purpose, must match the announced theme, must be
original work, and must not infringe third-party rights. Entries may be published under
any licence. The organiser may publish the project on Media 3.0 services and use it for
promotion and education (B, point 20).

## 8. Teams and prizes (B)

- Participants: secondary-school students (uczniowie szkoły średniej). Teams of 1–5
  people, possibly from different schools, with an optional teacher as mentor.
- No limit on the number of teams per school; entry is free and voluntary.
- Prize pool for the XI edition: **10 000 zł** (B, point 21). Awards for at least the
  three best entries. The organiser covers travel to the gala for finalists and mentors.
- Decisions of the jury are final (B, point 23).

## 9. Calibration from the 2025 edition (C)

The X edition drew **182 projects**; the jury picked **7 finalists**; the prize pool was
12 000 zł; the gala was held on 14 January 2026 at the Centralny Dom Technologii in
Warsaw. Winners: *Signly* (1st), *Life Link* (2nd), *Tłumacz Międzypokoleniowy* and
*TruthLens* (3rd ex aequo); distinctions for *HelpForMind*, *GoodLoop* and *OdpalGadke*.

The winning entries named on that page are communication and accessibility tools with a
clear human story (sign-language translation, an intergenerational translator, a
misinformation detector). That is one edition and seven projects, so it is weak evidence,
but it points the same way as the rubric: a recognisable person with a recognisable
problem beats an impressive but abstract system.

## 10. What the pages do not say

- The exact scoring procedure inside each criterion, and how ties are broken. **Unknown.**
- Whether the 2026/2027 rubric differs from the table above. **Unknown.**
- What the "zestaw dodatkowych materiałów" sent after registration contains. **Unknown.**
- Whether a hosted web app may be a static site on a free host. The rules only require a
  public address; they do not restrict the host.
- Whether AI use in the product is required for the technology bonus, or whether "big
  data" alone qualifies. The wording lists both, so both should count.

## 11. What this means for us

| Rubric criterion | Our answer |
| --- | --- |
| Social usefulness (1–5) | A household bill is the most concrete energy problem there is. Polish prices swing 5× inside a day, dynamic tariffs exist since August 2024, and roughly 4.8 thousand households out of some 15 million use them. |
| The idea (1–5) | Not another dashboard: replay a real year of quarter-hour prices through one household and answer two questions — which tariff, and when to run what. |
| Aesthetics (1–3) | One screen: a price curve, the loads placed on it, and the money saved. Dark, high-contrast, readable on a phone. |
| Speed (1–3) | No framework, no build step, no runtime dependencies, no network calls after load. Everything is computed in the browser from a bundled dataset. |
| Technology bonus (0–2) | A forecasting model trained on real PSE data, a constrained optimiser, and two real Polish datasets at quarter-hour resolution. |
