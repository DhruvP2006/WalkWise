# WalkWise — CoERS IIT Madras Road Safety Hackathon 2027 Submission Pack

> Ready-to-submit copy built strictly from verified repo metrics (zero invented claims).

---

## 1. Eight-Item Idea Submission (Unstop Form)

1. **Theme:** Theme 02 — Protecting Two-Wheeler Riders and Pedestrians (Target Road Users: **Pedestrians**).
2. **Problem Definition:** Pedestrians account for **20.6%** of all road deaths in India (~36,500+/yr; MoRTH 2024) and **40%** of all road crash fatalities in Mumbai (**54%** of fatal hit-and-runs; Mumbai Traffic Police & BIGRS 2023). Missing footpaths, uncontrolled crossings, and poor lighting kill walkers—compounded when navigation apps pull eyes down to the screen right before junctions.
3. **Road Users and Place:** Urban pedestrians (especially ages **18–45**, representing **66.1%** of Indian road fatalities) walking in dense mixed-traffic Indian corridors such as Mumbai's **Bandra–Hill Rd**, **Dadar–Parel**, and **Andheri–WEH**—plus unlit peri-urban/rural highways (**Panvel NH-48** stress test).
4. **Proposed Solution:** **WalkWise** is an offline-first, **`5.19 MB` Android & Web companion** that works *alongside* Google Maps. It (a) compares *Safest / Balanced / Fastest* routes with explicit **Data Confidence** and custom priority sliders, (b) opens the chosen safer route directly inside Google Maps while running a native **Background Crossing & Hazard Guard** (`ForegroundService`, bus/auto passenger filter, dynamic flyover geofences, SOS vibration + **Crosswalk Visibility Beacon** torch strobe), (c) adds **dual-model ONNX vision** (vehicles, stray dogs/cows, potholes, open manholes, waste piles) behind a **dark/glare/rain Quality Gate**, and (d) exports anonymized **BMC `IRC:103` Engineering vs. Enforcement** audits.
5. **Novelty:** Instead of trying to replace Google Maps or promising an "AI route is safe," WalkWise couples **uncertainty-honest macro routing** (exposing missing OSM tags honestly), **cross-app distraction & visibility intervention** (including rear-torch crossing beacon), **early-exit vision degradation gating**, and **actionable `IRC:103` civic telemetry** in a single zero-hardware companion.
6. **Road Safety Impact (Target Outcome & Measurement):** Reduces pedestrian exposure to uncontrolled crossings and unseparated arterials while cutting curb-entry screen distraction. Verified graph-level benchmarks (`eval/benchmark_routing.py`, 14 OD pairs):
   - **Bandra Day:** **`-95.1%` arterial exposure** and **`-26.2%` high-risk crossings** for only `+3.4%` extra distance.
   - **Bandra Night:** **`-37.3%` high-risk crossings** and **`-15.0%` overall risk** (`+5.9%` distance).
   - **Dadar Day:** **`-45.4%` arterial exposure** and **`-26.1%` high-risk crossings** (`+5.1%` distance).
   - **Vision Quality Gate (`eval/benchmark_vision.py`):** **`5/5 (100%)`** degradation detection (`5–6 ms` early-exit when dark, glared, rain-blurred, or pocketed).
7. **Evidence:** MoRTH *Road Accidents in India* 2024 (`1,77,175` total deaths, `20.6%` pedestrians, `66.1%` aged 18–45, `36.3` deaths/100 accidents), IIT Delhi TRIP Centre (`~1.5 lakh` pedestrian deaths 2019–2023), SaveLIFE Foundation (`~80%` drivers flag phone-using pedestrians at crossings as high risk), Mumbai Traffic Police / BIGRS 2023 (`40%` pedestrian share, `54%` hit-and-runs), and our live OSM sparsity audit (`lit=*` drops from `27.5%` Bandra → `0.4%` Andheri → `0.0%` Rural Panvel).
8. **Feasibility:** Zero roadside hardware, **₹0/user** offline routing/guard, **< ₹15,000** for a 3-month single-ward pilot (1 VPS for FastAPI + SQLite sync). Primary institutional deployer: **BMC (Ward H/West) & Mumbai Traffic Police** via `IRC:103` CSV/GeoJSON audits.

---

## 2. Two-Minute Demo Video Script (Product Only — No Slides)

- **`0:00–0:20` (Problem on Real Road):** Quick B-roll/photo of a crowded Mumbai crossing (Dadar/Bandra) + voiceover: *"In Mumbai, 40% of road deaths are pedestrians—and over half of fatal hit-and-runs. Worse, maps optimize for minutes and pull our eyes to the screen right before the curb."*
- **`0:20–1:30` (Live Working PoC):**
  1. **Routes (`0:20–0:40`):** Open `http://localhost:5173/` (Bandra Day). Show *Fastest* vs *Safest* (`+3.0 min` cuts **`1,116 m` arterial exposure** and **`21` high-risk crossings**). Drag a **Customize road preferences** slider live, then point to **`Navigate Safest Route in Google Maps`**.
  2. **Honest Night Mode (`0:40–0:55`):** Switch to **Panvel NH-48 + Night Mode**. Show `0%` OSM coverage, **`Insufficient Night Data — Prefer Main Arterials`** advisory, and **`SOS 112`**.
  3. **Guard + Visibility Beacon (`0:55–1:10`):** Open **Guard** tab. Tap *Inside BEST bus / auto* (stays silent!) → *Unlit crossing ahead* → `Test Alert Cue` → flash **`Visibility Beacon`**.
  4. **Dual-Model Vision + Hazards + `IRC:103` (`1:10–1:30`):** Show a photo in **Forward Vision Check** (`YOLOX-Nano` + `municipal_hazards.onnx`), show a dark/blur frame triggering **`degraded`**, then open **Hazards → `Still there / Cleared`** → **Audit → `Export CSV`** (`MISSING_FOOTPATH` vs `OBSTRUCTED_FOOTPATH`).
- **`1:30–2:00` (Impact & Next Steps):** Voiceover over the `README.md` benchmark table: *"5.19 MB standalone Android APK, 0.4–6.3 ms offline routing, ₹0 roadside hardware, and a 90-day Bandra H/West field pilot costing under ₹15,000."*

---

## 3. Pitch Deck Outline (10 Slides — Novelty First)

1. **Novelty:** *Don't replace Google Maps—protect the distracted moments it ignores.* Closed-loop coupling of uncertainty-aware routing, background crossing/visibility intervention, early-exit dual-ONNX vision, and `IRC:103` civic exports (`5.19 MB`).
2. **The Real Insight (Why Existing Maps Fail):** MoRTH 2024 (`20.6%` pedestrians), Mumbai BIGRS 2023 (`40%`, `54%` hit-and-runs), SaveLIFE (`~80%` distracted crossing risk).
3. **Architecture (4 Tight Modules):** Macro offline A\* + Meso native Android `ForegroundService` + Micro dual-ONNX vision gate + B2G `IRC:103` CSV/GeoJSON.
4. **Live PoC — Risk-Transparent Routing & Custom Sliders:** Screenshot + Bandra/Dadar/Andheri/Panvel real metrics (`0.4–6.3 ms`, `-95.1%` arterial cut in Bandra Day).
5. **Cross-App Background Guard & Visibility Beacon:** `Share-from-Google-Maps`, `Navigate in Google Maps` waypoints, bus/auto passenger filter, dynamic flyover geofences (`25–45 m`), rear-torch crossing beacon.
6. **Honest Failure Modes & Vision Quality Gate (Guideline 02):** `lit=*` drops `27.5% → 0.4% → 0.0%`; `5/5` dark/glare/rain/pocket early-exit (`5–6 ms`); explicit *"no Mumbai mAP yet"* disclosure.
7. **Road Safety Impact & Privacy-by-Edge:** Measurable proxy reductions + DPDP Act 2023 alignment (RAM-only vision, no PII, `100m` proximity pins, TTL decay).
8. **Dual-Sided Feasibility & Cost:** BMC Ward H/West / Mumbai Traffic Police (`IRC:103` Engineering vs Enforcement); **₹0/user**, **`< ₹15,000`** 3-month ward pilot.
9. **90-Day Field-Validation Roadmap (Honest Next Steps):** Days 1–30: 20 volunteers / 100 km across Xiaomi/Oppo/Samsung → Days 31–60: fine-tune `municipal_hazards.onnx` on real Mumbai drain/monsoon frames → Days 61–90: BMC Ward H/West pilot & self-hosted OSRM/Mappls.
10. **Team & Repo:** Roles, MIT licence, live demo & 1-command reproducible benchmark links.
