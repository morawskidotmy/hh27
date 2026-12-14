# Research: papers behind the design

Every entry below was read from the arXiv API (`export.arxiv.org/api/query`) and its ID
checked against `arxiv.org/abs/<id>` on 2026-12-14. Titles, authors and dates are copied
from the API record. Nothing here is invented; where a paper is older than five years it
says why it is still the reference.

The ordering is by how directly the paper shapes the product.

---

## 1. The Online Pause and Resume Problem: Optimal Algorithms and an Application to Carbon-Aware Load Shifting

Adam Lechowicz, Nicolas Christianson, Jinhang Zuo, Noman Bashir, Mohammad Hajiesmaili,
Adam Wierman, Prashant Shenoy — **2023** — arXiv:2303.17551 —
<https://arxiv.org/abs/2303.17551>

**What it found.** A player must pick the *k* lowest prices in a sequence that arrives one
step at a time, and pays a switching cost whenever it pauses or resumes. That is the
carbon-aware load-shifting problem with the state-saving cost made explicit. The authors
give double-threshold algorithms for both the minimisation and maximisation variants and
prove their competitive ratios are the best any deterministic online algorithm can
achieve, then validate them on real carbon traces against existing baselines.

**What it becomes here.** The reason our planner is honest about *when* it plans. Tomorrow's
quarter-hour prices appear around 13:30 the day before, so a plan made earlier is an online
decision. This paper supplies the fallback for that case and justifies charging a
pause/resume cost for interruptible loads such as a dishwasher, instead of pretending a
load can be chopped into free fragments.

---

## 2. Can Carbon-Aware Electric Load Shifting Reduce Emissions? An Equilibrium-Based Analysis

Wenqian Jiang, Olivier Huber, Michael C. Ferris, Line Roald — **2025** — arXiv:2504.07248 —
<https://arxiv.org/abs/2504.07248>

**What it found.** The paper builds a market equilibrium in which carbon-sensitive loads
respond to average carbon-intensity signals, and shows that the widely used average signal
is a limited guide for actually reducing emissions. It contrasts an ideal world where
carbon preferences enter market clearing with current practice, where the signal reaches
consumers only after the market has cleared, and extends the model to temporal shifting
with time-varying renewable maxima.

**What it becomes here.** A design constraint, not a feature. We may not claim that shifting
a wash reduces emissions. The product leads with the bill, treats CO₂ as a secondary
estimate with a stated method, and says in the interface that if enough households shift,
the cheap hours move too.

---

## 3. LiteCast: A Lightweight Forecaster for Carbon Optimizations

Mathew Joseph, Tanush Savadi, Abel Souza — **2025** — arXiv:2511.06187 —
<https://arxiv.org/abs/2511.06187>

**What it found.** More forecast accuracy does not buy proportionally more savings; what
matters is preserving the *ranking* of slots relative to the truth. LiteCast needs only a
few days of history, adapts quickly, and across 50 regions delivered 20% higher savings
than the state of the art while reaching 97% of the maximum attainable average savings.

**What it becomes here.** Permission to keep the forecast small and explainable. We score
candidate hours by rank and use a few days of recent history plus a calendar term, rather
than shipping a neural network into a browser tab.

---

## 4. EnsembleCI: Ensemble Learning for Carbon Intensity Forecasting

Leyi Yan, Linda Wang, Sihang Liu, Yi Ding — **2025** — arXiv:2505.01959 —
<https://arxiv.org/abs/2505.01959>

**What it found.** An adaptive ensemble of sublearners beats CarbonCast across 11 regional
grids, with the lowest MAPE in almost all of them and an average improvement of 19.58%.
It is more robust at long horizons and identifies which features matter in each region.

**What it becomes here.** The shape of our carbon-intensity forecast when we add one: a
weighted blend of a seasonal-naive term, a recent-mean term and a linear term, each of
which can be explained in one sentence to a jury. The regional-feature finding also warns
us that a model tuned on Polish data should not be reused for another country's grid.

---

## 5. Short-Term Load Forecasting Using AMI Data

Haris Mansoor, Sarwan Ali, Imdadullah Khan, Naveed Arshad, Muhammad Asad Khan,
Safiullah Faizullah — **2019** — arXiv:1912.12479 —
<https://arxiv.org/abs/1912.12479>

**What it found.** Forecasting by Matrix Factorization (FMF) predicts hourly household load
from smart-meter history alone — no demographics, no activity labels — and works at any
temporal or spatial granularity. It beat LSTM, random forest, SVM and regression trees on
three benchmarks while costing substantially less to compute.

**What it becomes here.** The household's own forecast for tomorrow, computed in the browser
from a day × hour matrix of the household's history. Six years old, but it is the standard
reference for "forecast a single household without extra data", which is exactly our cold-start
problem, and its low compute cost is why it fits a static site.

---

## 6. A Comprehensive Review on the NILM Algorithms for Energy Disaggregation

Akriti Verma, Adnan Anwar, M. A. Parvez Mahmud, Mohiuddin Ahmed, Abbas Kouzani — **2021** —
arXiv:2102.12578 — <https://arxiv.org/abs/2102.12578>

**What it found.** A survey of non-intrusive load monitoring: the frameworks, the benchmark
algorithms, NILMTK as the reproducible baseline, and how the methods perform on three public
datasets. It maps which approaches suit which level of granularity and data quality.

**What it becomes here.** The upgrade path from "answer eight questions" to "upload your
meter export and we find your appliances". Out of scope for the six weeks, but recorded
because it changes the product's onboarding from a guess to a measurement, and it is the
obvious answer when a jury asks how the profile could be real. Five years old, and still
the review to cite for what disaggregation can and cannot do on a single meter.

---

## 7. Capacity-Aware Residential Incentive-Based Demand Response through Appliance-Level Load Coordination

Shafagh Abband Pashaki, Sepehr Maleki, Amir Badiee — **2026** — arXiv:2612.17430 —
<https://arxiv.org/abs/2612.17430>

**What it found.** A provider sets household-specific hourly incentives with a Double Deep
Q-Network while an appliance-level energy management system does the curtailment and
shifting. On real residential consumption and wholesale price data it cuts
capacity-exceedance hours by 43.5–56.1% and mean daily peak by 25–26%, and the shifted
demand is fully restored without creating secondary capacity violations.

**What it becomes here.** The argument for the constraint our first prototype deliberately
lacks: the main fuse. "Run everything at 3 a.m." creates a new peak and can trip a breaker.
This paper supplies both the reason to model a shared capacity limit and the metric —
exceedance hours — that our scheduler tests should assert on.

---

## 8. Sharing Coefficient-Based Price Signals for Demand Response in Renewable Energy Communities

Alireza Shooshtari, Antonio Pepiciello, Jose Luis Dominguez-Garcia — **2026** —
arXiv:2607.09357 — <https://arxiv.org/abs/2607.09357>

**What it found.** Surplus-sharing coefficients, normally used after the fact for billing,
are turned into household-specific day-ahead price signals; a convex model then reshapes
household load. Using measured profiles from 15 households with AC power flow, the
feeder-aware design cut feeder reverse energy by 45.0% on selected high-reverse days and
69.0% across the year.

**What it becomes here.** The school, campus or housing-cooperative mode: one building, many
households, one shared roof. It also tells us how to price a shared resource honestly,
which is what a Polish "wspólnota energetyczna" demo would need.

---

## 9. An Optimal Battery-Free Approach for Emission Reduction by Storing Solar Surplus in Building Thermal Mass

Michela Boffi, Jessica Leoni, Fabrizio Leonforte, Mara Tanelli, Paolo Oliaro — **2026** —
arXiv:2603.28217 — <https://arxiv.org/abs/2603.28217>

**What it found.** Instead of a battery, the building's thermal mass stores surplus solar
energy by moving the indoor setpoint within comfort bounds, using forecasts of consumption,
PV production and grid carbon intensity. Across three TRNSYS models with different thermal
mass, every case cut grid electricity against a baseline that does not use the surplus.

**What it becomes here.** The heat-pump appliance in our catalogue: preheat while the roof
is producing or the price is low, stay inside the comfort band. It matters because almost no
Polish household will buy a battery, and this is the flexibility they already own.

---

## 10. Comparative Evaluation of MILP, MPC, and Reinforcement Learning for Commercial Battery Dispatch Under Time-of-Use Tariffs

Hafiz Majid Hussain, Wajiha Samar, Lurian Klein, Pedro Nardelli — **2026** —
arXiv:2609.14776 — <https://arxiv.org/abs/2609.14776>

**What it found.** On a full year of a commercial PV-plus-battery site under a time-of-use
tariff, a perfect-foresight MILP cut annual cost by 24.6%; a model-predictive controller
using only a day-ahead persistence forecast recovered **99.2%** of that gain; and a soft
actor-critic reinforcement-learning agent ended up costing *more* than having no storage at
all.

**What it becomes here.** The evidence for choosing a deterministic optimiser and a simple
forecast over anything fashionable. When asked why there is no neural network, the answer is
this paper: the last 0.8% of the optimum is not worth the opacity, and the fashionable
alternative lost to doing nothing.

---

## 11. A Fair Dynamic Distribution Grid Tariff

Alice Foster, Bolun Xu — **2026** — arXiv:2612.13944 —
<https://arxiv.org/abs/2612.13944>

**What it found.** A bilevel conditional-value-at-risk formulation designs a dynamic
distribution tariff that shifts demand without adding to consumers' energy burden, with a
numerical algorithm and a convex relaxation, evaluated on 2021 Norwegian iFlex residential
data. Both beat a time-of-use benchmark.

**What it becomes here.** The fairness column in our tariff report. A tariff that is cheap
on average can be expensive for someone who is home all day. The product should say who
wins and who loses under each option, not only what the total would be.

---

## 12. Electricity Consumption Forecasting for Out-of-distribution Time-of-Use Tariffs

Jyoti Narwariya, Chetan Verma, Pankaj Malhotra, Lovekesh Vig, Easwara Subramanian,
Sanjay Bhat — **2022** — arXiv:2202.05517 — <https://arxiv.org/abs/2202.05517>

**What it found.** Forecasting a household's consumption under a tariff it has never been
on is hard, because the historical data is biased by whichever tariffs were offered before.
The paper proposes attention and permutation-equivariant architectures that learn tariff
representations robust to that bias.

**What it becomes here.** The caveat that keeps our audit honest. "You would have paid
1 240 zł less on G12w" assumes the household does not change its behaviour — and it will.
Every number in the tariff report is labelled *przy niezmienionym zużyciu*, and the plan
view shows the saving that is actually available once behaviour does change.

---

## How these shaped the design

| Decision | Papers |
| --- | --- |
| Plan from published day-ahead prices; fall back to an online rule before 13:30 | 1, 3 |
| Lead with money, treat CO₂ as a labelled estimate | 2, 4 |
| Small, explainable forecast instead of a neural network | 3, 4, 5, 10 |
| Deterministic optimiser, no reinforcement learning | 10 |
| Shared capacity limit in the scheduler | 7 |
| Audit labelled "at unchanged consumption" | 12 |
| Heat pump as a flexible load, no battery assumed | 9 |
| Fairness view in the tariff report | 11 |
| Meter-upload disaggregation as the next onboarding step | 6 |
| Community / school mode as a later extension | 8 |
