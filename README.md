<p align="center">
  <img src="frontend/public/logo.svg" alt="WalkWise logo" width="84" height="84" />
</p>

<h1 align="center">WalkWise</h1>

<p align="center">
  <strong>Offline-first, attention-aware safer walking companion for Indian streets.</strong>
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/Android_APK-5.19_MB-146c43?style=flat-square" />
  <img alt="Tests" src="https://img.shields.io/badge/pytest-5%2F5_passing-146c43?style=flat-square" />
  <img alt="Quality Gate" src="https://img.shields.io/badge/Vision_Quality_Gate-5%2F5_(100%25)-1d4ed8?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/License-MIT-141517?style=flat-square" />
</p>

---

## Product Demo

<p align="center">
  <a href="docs/demo/walkwise-demo.mp4">
    <img src="docs/demo/walkwise-demo.gif" alt="WalkWise product demo — offline-first safer walking companion" width="100%" />
  </a>
</p>

<p align="center">
  <sub>76s walkthrough exported with <a href="https://getopenscreen.com/">OpenScreen</a> · <a href="docs/demo/walkwise-demo.mp4">Watch / download full 1080p MP4 (18.4 MB)</a></sub>
</p>

---

## Mobile App Screenshots (`390×844` Live Build)

| Routes (Day Mode) | Night Mode + Late-Night Layer | Crossing Guard + Live Vision |
| :---: | :---: | :---: |
| <img src="docs/screenshots/mobile-routes-day.png" alt="WalkWise mobile routes in day mode" width="240" /> | <img src="docs/screenshots/mobile-routes-night.png" alt="WalkWise mobile night mode" width="240" /> | <img src="docs/screenshots/mobile-guard.png" alt="WalkWise crossing guard and live vision" width="240" /> |

| Dynamic Street Hazards | BMC `IRC:103` Civic Audit |
| :---: | :---: |
| <img src="docs/screenshots/mobile-hazards.png" alt="WalkWise dynamic hazards list" width="240" /> | <img src="docs/screenshots/mobile-audit.png" alt="WalkWise IRC 103 civic audit export" width="240" /> |

---

## 1. Theme, Problem & Evidence

**Theme:** Protecting Two-Wheeler Riders and Pedestrians

In India, **two-wheeler occupants (46.2%) and pedestrians (20.6%)** together account for **66.8% of all road deaths** (MoRTH *Road Accidents in India* 2024), with pedestrians alone losing **~36,500+ lives/year** (up from 35,221 in 2023 and 32,825 in 2022). People aged **18–45** represent **66.1%** of road deaths. In **Mumbai**, pedestrians make up **40%** of all road fatalities and **54%** of fatal hit-and-runs (Mumbai Traffic Police & BIGRS 2023). Missing or encroached footpaths, uncontrolled arterial crossings, open drains, and poor night lighting turn everyday walks fatal—compounded when navigation apps pull a pedestrian's eyes to the screen right before stepping off the curb (~80% of Indian drivers flag phone-using pedestrians at crossings as high risk; SaveLIFE Foundation).

---

## 2. Solution Overview

**WalkWise** is an offline-first, attention-aware pedestrian safety copilot piloted on **Mumbai** corridors:

1. **Risk-Transparent Offline Routing + Custom Sliders:** Compares *Safest*, *Balanced*, and *Fastest* routes with ETA, Risk `/100`, explicit **Data Confidence**, tradeoffs, and 4 live priority sliders (*arterials, crossings, lighting, hazards*)—plus **1-tap `Navigate in Google Maps`** carrying safer waypoints. WalkWise never promises a route is completely safe.
2. **Route-Free Ambient Guard & Quick Settings Tile:** Runs inside Android's native `ForegroundService` (`WalkWiseSafetyService.java`) over Google Maps, WhatsApp, or a locked screen—even **without picking an A→B route**. Loads `ambient_watch.json` (**1,205 high-conflict crossings + 6 seeded hazards**, `119 KB`), toggles in 1 tap from the Android shade (`WalkWiseTileService.java`), stays silent inside BEST buses/autos via GPS + step cadence, scales geofences dynamically under flyovers (`min(45m, 25m + 1.5 * acc)`), fires **SOS vibration + high-priority heads-up alerts**, and drives the **Crosswalk Visibility Beacon** (screen strobe + hardware rear torch via `CameraManager.setTorchMode`).
3. **Dual-Model Forward Vision + Live Camera Watch:** Runs **`yolox_nano.onnx`** (`3.49 MB`, vehicles/pedestrians/dogs/cows) + **`municipal_hazards.onnx`** (`10.13 MB`, `pothole`, `open_manhole`, `waste_pile`) behind a **Frame Quality Gate** (luminance, glare, rain/motion blur, pocket check).
4. **1-Tap Dynamic Hazard Loop & Municipal Audit Export (`BMC / IRC:103`):** Proximity-validated (`<=100 m`) hazard reporting with `"Still there"` / `"Cleared"` voting, exponential TTL decay, and offline-capable **CSV / GeoJSON `IRC:103` Blackspot Exports** separating **`MISSING_FOOTPATH`** (Engineering) from **`OBSTRUCTED_FOOTPATH`** (Enforcement/Maintenance).

**Novelty:** Route choice, attention-aware background guarding (with or without a route), forward open-drain/pothole vision, and civic `IRC:103` feedback adapt together—while communicating explicit uncertainty instead of claiming any route is safe.

### Privacy by Design (DPDP Act 2023 Aligned)
- **On-device sensors:** Step cadence, phone tilt, and crossing geofence checks run locally inside Android—no continuous GPS trails or background telemetry uploaded.
- **Zero video or face storage:** Live Camera frames are analyzed transiently for hazards only; images are never saved to disk, logged, or used for facial recognition.
- **Anonymous hazard voting:** Proximity verification (`<= 100 m`) uses an ephemeral, rotating `reporter_token`—no accounts, names, phone numbers, or persistent device IDs.
- **Zero-PII civic exports:** Generated `IRC:103` CSV & GeoJSON audit reports contain only street-segment coordinates, timestamps, and footpath defect categories.

---

## 3. System Design & Flowcharts

### A. End-to-End Edge-First Architecture

```mermaid
flowchart LR
    subgraph Build["Build-Time Data Pipeline (Python)"]
        OSM[("OSM Extracts<br/>Bandra / Dadar / Andheri / Rural")] --> Compiler["build_graph.py<br/>LCC + (E, C, N, conf)"]
        Seeds[("Seeded Corridor<br/>Hazards JSON")] --> Pack["Compact Offline Packs<br/>(131–758 KB each)"]
        Compiler --> Pack
    end

    subgraph Edge["On-Device App (React + Capacitor + Android Java)"]
        direction TB
        Pack --> Router["Offline Weighted A* Router<br/>+ Custom Priority Sliders"]
        Router --> GMaps["1-Tap Navigate in<br/>Google Maps (Waypoints)"]
        Router --> FG["WalkWiseSafetyService<br/>(ForegroundService)"]
        GShare["Share from Google Maps<br/>(geo: / maps.app.goo.gl)"] --> MainAct["MainActivity.java<br/>Redirect Resolver"] --> Router
        FG --> Alerts["SOS Haptics + Heads-Up<br/>Notification + Torch Beacon"]
        Cam["Live Camera / Photo"] --> Vision["Dual ONNX Pipeline<br/>(Quality Gate + 2 Detectors)"]
        Vision --> Alerts
        Router <--> LocalDB[("localStorage / Offline Queue")]
    end

    subgraph Server["Optional Sync & B2G Server (FastAPI + SQLite WAL)"]
        API["/api/route · /api/search<br/>/api/hazards · /api/vision/analyze"]
        Export["IRC:103 Audit Export<br/>(CSV / GeoJSON — Zero PII)"]
        API --> Export
    end

    LocalDB <-->|"When online (httpx live fallback)"| API
```

### B. Background Crossing & Hazard Guard State Machine

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> IN_TRANSIT: speed > 2.6 m/s OR steps_10s < 4
    IDLE --> WALKING: 0.4 <= speed <= 2.6 m/s AND steps_10s >= 4

    IN_TRANSIT --> IDLE: stops moving
    WALKING --> IN_TRANSIT: boards BEST bus / auto (silent)
    WALKING --> LOW_GPS_PRECISION: accuracy > 20m (flyover drift)
    LOW_GPS_PRECISION --> WALKING: accuracy <= 20m

    WALKING --> ALERT_FIRED: dist <= min(45m, 25m + 1.5*acc)
    ALERT_FIRED --> WALKING: 45s per-target cooldown
```

### C. Dual-Model Forward Vision Pipeline

```mermaid
flowchart LR
    Frame["Street Photo /<br/>Live Camera Frame"] --> Gate{"Frame Quality Gate<br/>Luma · Glare · Blur"}
    Gate -->|"Dark / Glared / Rain / Pocket"| Deg["Early Exit (5–6 ms)<br/>Warn: Vision Degraded"]
    Gate -->|"Clear Frame"| Y["YOLOX-Nano ONNX<br/>Vehicles · People · Dogs/Cows"]
    Gate -->|"Clear Frame"| M["Municipal Hazards ONNX<br/>Open Manhole · Pothole · Waste"]
    Y --> Zone{"Forward Danger<br/>Corridor Check"}
    M --> Zone
    Zone -->|"open_manhole / close vehicle"| Danger["DANGER: SOS Vibration + Voice"]
    Zone -->|"pothole / animal / waste / vehicle"| Caution["CAUTION: Watch Step Alert"]
    Zone -->|"None"| Clear["CLEAR"]
```

---

## 4. Setup and Run

### Backend API & Tests
```powershell
uv venv .venv --python 3.13
uv pip install --python .venv\Scripts\python.exe -e ".\backend[dev]"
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
| **Ambient Watch Pack (`android/.../assets/ambient_watch.json`)** | Derived (ODbL + PoC) | `119 KB` offline bundle: 1,205 high-conflict crossings (`C ≥ 0.5`) + 6 hazards |

---

## 6. Results & Known Limitations

### A. Offline Routing Benchmark (`eval/benchmark_routing.py`, 14 OD Pairs)

| Corridor & Mode | Graph Size | Avg Time | Distance Overhead | Arterial Cut | Crossing Cut | Overall Risk Cut | Data Confidence |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Bandra – Hill Rd (Day)** | `758.3 KB` | `6.34 ms` | `+3.4%` | **`-95.1%`** | **`-26.2%`** | **`-11.0%`** | `47.5%` |
| **Bandra – Hill Rd (Night)** | `758.3 KB` | `3.74 ms` | `+5.9%` | `-20.5%` | **`-37.3%`** | **`-15.0%`** | `53.3%` |
| **Dadar – Parel (Day)** | `405.1 KB` | `1.96 ms` | `+5.1%` | **`-45.4%`** | **`-26.1%`** | **`-12.1%`** | `18.3%` |
| **Andheri – WEH (Day)** | `600.2 KB` | `4.42 ms` | `+2.4%` | `-20.3%` | `-0.8%` | `-6.2%` | `2.4%` |
| **Rural Panvel NH-48** | `130.8 KB` | `0.43 ms` | `+0.2%` | `-4.9%` | `+2.4%` | `-1.7%` | **`0.0%`** |

### B. Dual-Model Vision Frame Quality Gate (`eval/benchmark_vision.py`, CPU)

| Condition | Degraded Flag | Reason | Latency | Luma / Glare / Blur |
| :--- | :---: | :--- | :---: | :---: |
| **Daylight (both models)** | `False` | — | `174.21 ms` | `144.3` / `0.00` / `804.1` |
| **Night (Unlit)** | **`True`** | `too_dark` | `5.71 ms` | `25.1` / `0.00` / `28.0` |
| **Headlight Glare** | **`True`** | `headlight_glare` | `6.20 ms` | `187.2` / `0.35` / `1025.3` |
| **Rain / Motion Blur** | **`True`** | `rain_or_motion_blur` | `5.55 ms` | `144.4` / `0.00` / `2.0` |
| **Pocket / Blocked** | **`True`** | `pocket_or_blocked` | `5.34 ms` | `4.0` / `0.00` / `0.0` |

**Quality Gate Accuracy:** `5/5 (100%)` — skips both ONNX models on unusable frames.

### C. Known Limitations & Deployment Plan
- **OSM Tag Sparsity:** Even in Mumbai, `lit=*` drops from `27.5%` (Bandra) to `0.4%` (Andheri) and `0.0%` (Rural Panvel NH-48). WalkWise never labels sparse lanes "Safe"; it triggers *"Insufficient Night Data — Prefer Main Arterials."*
- **Vision Benchmark Scope:** Current metrics verify the deterministic Frame Quality Gate (`5/5`) and dual-ONNX latency; real Mumbai monsoon-street mAP/F1 field validation is next on the 90-day roadmap.
- **Urban Building Search:** OSM Nominatim does not index most private Indian apartment societies; solved via **Share-from-Google-Maps** (`geo:` / `maps.app.goo.gl`) into WalkWise.
- **Deployment Owner & Pilot Cost:** **BMC (Ward H/West)** & **Mumbai Traffic Police** via `IRC:103` exports. Offline routing/guard: **₹0/user**; 3-month single-ward sync VPS: **< ₹15,000**.
