# WalkWise — Attention-Aware Safer Walking

> **CoERS & RBG Labs, IIT Madras — Road Safety Hackathon 2027**  
> **Theme 02:** Protecting Two-Wheeler Riders and Pedestrians *(Target Road Users: **Pedestrians**)*  
> **Status:** Working PoC — Phase 1 (Offline Router + `IRC:103` API), Phase 2 (Minimal Web/PWA), Phase 3 (`YOLOX-Nano` ONNX Vision + Guideline 02 Benchmark), Phase 4 (Capacitor Android Native Service)

---

## 1. Theme and Problem

Pedestrians account for **20.6%** of all road deaths in India (**~36,500+ lives/year**; MoRTH *Road Accidents in India* 2024, up from 35,221 in 2023 and 32,825 in 2022) and **40%** of all road fatalities in Mumbai (**54%** of fatal hit-and-runs; Mumbai Traffic Police & BIGRS 2023). People aged **18–45** represent **66.1%** of road deaths. Missing or encroached footpaths, uncontrolled arterial crossings, and poor night lighting turn everyday walks fatal—compounded when navigation apps pull a pedestrian's eyes to the screen right before stepping off the curb (~80% of Indian drivers flag phone-using pedestrians at crossings as high risk; SaveLIFE Foundation).

---

## 2. Solution Overview

**WalkWise** is an offline-first, attention-aware pedestrian safety copilot piloted on **Mumbai** corridors (aligned with CoERS's **5E Framework**: Engineering, Enforcement, Education, Emergency Care, and **Empathy / Human Factors**):

1. **Risk-Transparent Offline Routing:** Compares *Safest*, *Balanced*, and *Fastest* routes using crossing complexity, arterial exposure, footpath availability, lighting, active public frontage, and an explicit **Data Confidence Score**—plus **Night / Women's-Safety Mode** (late-night 24/7 anchor weighting, anti-false-confidence advisories, and 1-tap `SOS 112`). WalkWise explains tradeoffs and uncertainty; it never promises a route is completely safe.
2. **Cross-App Background Crossing & Hazard Guard:** Runs natively inside Android's `ForegroundService` (`WalkWiseSafetyService.java`) over Google Maps or a locked screen using GPS + step cadence to stay silent inside BEST buses/autos, scale geofences dynamically under flyovers (`min(45m, 25m + 1.5 * acc)`), fire **SOS vibration + high-priority heads-up alerts**, and drive the **Crosswalk Visibility Beacon** (`screen flash` + native rear torch via `CameraManager.setTorchMode`) at unlit crossings.
3. **Event-Triggered On-Device Forward Vision:** Apache-2.0 `YOLOX-Nano` (`3.49 MB` ONNX) / `EfficientDet-Lite0` INT8 (`4.39 MB` LiteRT) behind a **Frame Quality Gate** (luminance, headlight glare, rain/motion blur, pocket detection) that warns of vehicles in the forward path and exits early in degraded conditions.
4. **1-Tap Dynamic Hazard Loop & Municipal Audit Export (`BMC / IRC:103`):** Proximity-validated (`<=100 m`) hazard reporting (`open_drain`, `pothole`, `blocked_footpath`, `missing_footpath`, `dark_stretch`) with `"Still there"` / `"Cleared"` voting, exponential TTL decay, and anonymized **CSV / GeoJSON `IRC:103` Blackspot Exports** separating **`MISSING_FOOTPATH`** (Engineering) from **`OBSTRUCTED_FOOTPATH`** (Enforcement/Maintenance).

---

## 3. How It Works (Architecture)

```text
WalkWise/
├── backend/walkwise/
│   ├── geo.py                 # WGS84 Haversine & polyline distance helpers
│   ├── compiler/build_graph.py # Overpass OSM -> compact LCC walkable graph + (E, C, N, conf) scores
│   ├── routing/router.py      # Weighted A* (Fastest / Balanced / Safest), late-night decay, crossings
│   ├── community/store.py     # SQLite WAL store, TTL decay, 100m proximity check, IRC:103 export
│   ├── vision/detector.py     # Frame Quality Gate + YOLOX-Nano ONNX road-vehicle detector
│   └── app.py                 # FastAPI service (/api/corridors, /api/route, /api/search, /api/vision/analyze, /api/audit/export)
├── data/
│   ├── corridors/             # Compiled Mumbai (Bandra, Dadar, Andheri) + Rural Panvel NH-48 packs
│   ├── hazards/               # Seeded corridor hazard pins snapped to real Mumbai street IDs
│   └── models/                # yolox_nano.onnx (3.49 MB) & efficientdet_lite0_int8.tflite (4.39 MB)
├── frontend/
│   ├── src/                   # React 19 + TypeScript + Tailwind v4 + Leaflet (Day/Night Swiss-minimal UI)
│   ├── capacitor.config.ts    # Capacitor Android app config (in.walkwise.app)
│   └── android/               # Native Android project + WalkWiseSafetyService & WalkWiseSafetyPlugin
└── eval/
    ├── benchmark_routing.py   # Day & Night exposure/crossing delta benchmark across 14 OD pairs
    └── benchmark_vision.py    # Guideline 02 day/night/glare/rain/pocket quality-gate benchmark
```

- **Search Strategy (Honest Indian Building Reality):** Hybrid `/api/search` combines instant offline street search with live OpenStreetMap Nominatim landmark/station geocoding. Because OSM lacks most private Indian housing societies, the Android app includes **`ACTION_SEND` / `geo:` Share-from-Google-Maps** intent filters so users can search *any* building in Google Maps and share the pin straight to WalkWise at ₹0 API cost.

---

## 4. Setup and Run

### Backend API & Tests
```powershell
uv venv .venv --python 3.13
uv pip install --python .venv\Scripts\python.exe -e ".\backend[dev]" onnxruntime numpy pillow python-multipart
.venv\Scripts\python.exe -m pytest backend\tests -v
.venv\Scripts\uvicorn.exe walkwise.app:app --app-dir backend --port 8010
```

### Frontend PWA
```powershell
npm --prefix frontend install
npm --prefix frontend run dev   # Opens http://localhost:5173 (proxied to port 8010)
```

### Reproducible Benchmarks
```powershell
.venv\Scripts\python.exe eval\benchmark_routing.py
.venv\Scripts\python.exe eval\benchmark_vision.py
```

### Android Native Build (Capacitor)
```powershell
npm --prefix frontend run build
Push-Location frontend; npx cap sync android; cd android; .\gradlew.bat assembleDebug; Pop-Location
```

---

## 5. Data & Models (Verified Licences)

| Asset | Licence | Role & Verified Size |
| :--- | :--- | :--- |
| **OpenStreetMap Extracts** (Bandra–Hill Rd, Dadar–Parel, Andheri–WEH, Rural Panvel NH-48) | ODbL | Offline compiled graphs: `758.3 KB`, `405.1 KB`, `600.2 KB`, `130.8 KB` |
| **YOLOX-Nano (`yolox_nano.onnx`)** | Apache-2.0 | `3.49 MB` edge detector (vehicles, pedestrians & stray animals via ONNX Runtime) |
| **Municipal Hazards (`municipal_hazards.onnx`)** | MIT weights (`Ank0805/waste-pothole-manhole-detection`, HF; exported via AGPL Ultralytics CLI) | `10.13 MB` ONNX detector for `waste_pile`, `pothole`, and `open_manhole` *(no Mumbai mAP published yet — runtime uses MIT `onnxruntime`)* |
| **EfficientDet-Lite0 INT8 (`.tflite`)** | Apache-2.0 | `4.39 MB` quantized TFLite/LiteRT detector staged for Android |
| **Mumbai Traffic Police / BIGRS (2023) & MoRTH (2024)** | Public Reports | Empirical crash evidence (`40%` Mumbai pedestrian deaths, `54%` hit-and-runs) |
| **Seeded Hazards (`data/hazards/seeded_mumbai.json`)** | PoC Sample | 6 corridor-snapped sample pins for Day-1 demonstration |

---

## 6. Results & Honest Failure Modes (Guideline 02)

### A. Offline Routing Benchmark (`eval/benchmark_routing.py`, 14 OD Pairs)

| Corridor & Mode | Graph Size | Avg Time | Distance Overhead | Arterial Cut | Crossing Cut | Overall Risk Cut | Data Confidence |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Bandra – Hill Rd (Day)** | `758.3 KB` | `6.34 ms` | `+3.4%` | **`-95.1%`** | **`-26.2%`** | **`-11.0%`** | `47.5%` |
| **Bandra – Hill Rd (Night)** | `758.3 KB` | `3.74 ms` | `+5.9%` | `-20.5%` | **`-37.3%`** | **`-15.0%`** | `53.3%` |
| **Dadar – Parel (Day)** | `405.1 KB` | `1.96 ms` | `+5.1%` | **`-45.4%`** | **`-26.1%`** | **`-12.1%`** | `18.3%` |
| **Andheri – WEH (Day)** | `600.2 KB` | `4.42 ms` | `+2.4%` | `-20.3%` | `-0.8%` | `-6.2%` | `2.4%` |
| **Rural Panvel NH-48** | `130.8 KB` | `0.43 ms` | `+0.2%` | `-4.9%` | `+2.4%` | `-1.7%` | **`0.0%`** |

### B. Vision Frame Quality Gate (`eval/benchmark_vision.py`, `YOLOX-Nano` ONNX CPU)

| Condition | Degraded Flag | Reason | Latency | Luma / Glare / Blur |
| :--- | :---: | :--- | :---: | :---: |
| **Daylight** | `False` | — | `37.42 ms` | `144.3` / `0.00` / `804.1` |
| **Night (Unlit)** | **`True`** | `too_dark` | `11.02 ms` | `25.1` / `0.00` / `28.0` |
| **Headlight Glare** | **`True`** | `headlight_glare` | `10.11 ms` | `187.2` / `0.35` / `1025.3` |
| **Rain / Motion Blur** | **`True`** | `rain_or_motion_blur` | `13.75 ms` | `144.4` / `0.00` / `2.0` |
| **Pocket / Blocked** | **`True`** | `pocket_or_blocked` | `9.22 ms` | `4.0` / `0.00` / `0.0` |

**Quality Gate Accuracy:** `5/5 (100%)` — skips full ONNX inference on unusable frames.

### C. Known Limitations (Honest Reporting)
- **OSM Tag Sparsity:** Even in Mumbai, `lit=*` drops from `27.5%` (Bandra) to `0.4%` (Andheri) and `0.0%` (Rural Panvel NH-48). WalkWise never labels sparse lanes "Safe"; it triggers *"Insufficient Night Data — Prefer Main Arterials."*
- **Monocular Waterlogged Drains & Darkness:** RGB vision cannot reliably separate a harmless puddle from a flooded open drain; stationary hazards rely on geo-fenced pins + haptic warnings.
- **Urban Building Search:** OSM Nominatim does not index most private Indian apartment societies; solved on Android via Share-from-Google-Maps intents.
- **Flyover GPS Drift & OEM Battery Killers:** Handled via accuracy-scaled geofences (`25–45 m`), `"Low GPS precision"` degradation above `±20 m`, and high-priority foreground notifications.
- **Vision Benchmark Scope:** Current vision metrics test the deterministic Frame Quality Gate (`5/5`); real Mumbai monsoon-street mAP/F1 field validation is next.

### D. Deployment Owner, Pilot Plan & Cost (Guideline 04)
- **Deployer / Buyer (B2G DDHI):** Brihanmumbai Municipal Corporation (**BMC**) Ward H/West (Bandra) & Mumbai Traffic Police via **`IRC:103` CSV/GeoJSON exports**, paired with citizen distribution through commuter apps / campus safety drives.
- **Estimated 3-Month Single-Ward Pilot Budget:**
  - Offline routing & hazard guard: **₹0 / user** (runs locally on-device with no roadside hardware).
  - Minimal sync/audit VPS (FastAPI + SQLite WAL): **~₹1,500–₹3,000 / month** (**< ₹15,000** total for 3 months).
  - **Scaling note:** Beyond pilot scale, self-hosted Photon/OSRM or paid Mappls/Google Places keys replace public Nominatim/OSRM rate-limited endpoints.

---

## 7. Demo & Pitch Links

- *Demo video (2 min max):* To be added upon final recording.
- *Pitch deck (≤10 slides, novelty first):* To be added upon submission packaging.

---

## 8. Team

- Built for **CoERS & RBG Labs, IIT Madras — Road Safety Hackathon 2027** (WalkWise project).
