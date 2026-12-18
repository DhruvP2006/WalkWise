# WalkWise — Attention-Aware Safer Walking

> **CoERS & RBG Labs, IIT Madras — Road Safety Hackathon 2027**  
> **Theme 02:** Protecting Two-Wheeler Riders and Pedestrians *(Target Road Users: **Pedestrians**)*  
> **Status:** Architecture, Dataset Audit & Design Spec Complete — Ready for Implementation

---

## 1. Theme and Problem

Pedestrians account for **20.6%** of all road deaths in India (~36,500+ lives/year; MoRTH *Road Accidents in India* 2024) and **40%** of all road crash fatalities in Mumbai (**54%** of fatal hit-and-runs; Mumbai Traffic Police & BIGRS 2023), while **66.1%** of Indian road victims are aged **18–45**. Missing or encroached footpaths, uncontrolled multi-lane crossings, and poor night lighting turn everyday walks fatal—compounded when navigation apps pull a pedestrian's eyes to the screen right before stepping off the curb (~80% of Indian drivers flag phone-using pedestrians at crossings as high risk; SaveLIFE Foundation).

---

## 2. Solution Overview

**WalkWise** is an offline-first, attention-aware pedestrian safety copilot piloted on **Mumbai** corridors, designed around CoERS's **5E Framework** (Engineering, Enforcement, Education, Emergency Care, and **Empathy / Human Factors**):

1. **Risk-Transparent Offline Routing:** Ranks walking routes (*Fastest*, *Balanced*, *Safest*) using crossing complexity, arterial exposure, footpath availability, lighting, active public frontage, and an explicit **Data Confidence Score**—plus an optional **Night / Women's-Safety Layer** with 1-tap `112` SOS. WalkWise explains tradeoffs and uncertainty; it never promises a route is safe.
2. **Cross-App Background Crossing & Hazard Guard:** Runs in an Android native `ForegroundService` (even while Google Maps is on screen) using map-matched step dead-reckoning and IMU/screen distraction detection to fire eyes-free **SOS haptic + floating pill / heads-up alerts** before curbs and geo-fenced hazards (open drains, potholes, blocked footpaths)—plus a **Crosswalk Visibility Beacon** (screen flash / rear torch pulse) at unlit crossings.
3. **Event-Triggered On-Device Forward Vision:** Wakes lightweight **Apache-2.0** vision (`YOLOX-Nano` / `EfficientDet-Lite0` INT8) only for short bursts at high-risk crossings when the phone is held near-horizontal, warning of fast-approaching vehicles/two-wheelers and large path obstacles while automatically degrading under darkness or rain blur.
4. **1-Tap Dynamic Hazard Loop & Municipal Audit Export (`BMC / IRC:103`):** Lets walkers 1-tap report or confirm/clear stationary hazards (with passive stumble prompts and TTL time-decay) and exports anonymized **`MISSING_FOOTPATH`** vs. **`OBSTRUCTED_FOOTPATH`** blackspot reports for **BMC, Mumbai Traffic Police, and BIGRS**.

---

## 3. Architecture & Tech Stack (Edge-First & Offline-First)

- **App & Cross-App Overlay:** React 19 + TypeScript + Vite + Tailwind CSS + Capacitor (Android custom Kotlin `ForegroundService`, `SensorManager`, `FusedLocationProviderClient`, `CameraManager.setTorchMode`).
- **Offline Routing:** Pre-compiled compact Mumbai OSM adjacency graph (`~175–477 KB` per corridor) + on-device Weighted A\*.
- **On-Device Vision:** Event-triggered LiteRT (`EfficientDet-Lite0` INT8 `4.39 MB`, `Apache-2.0`) on Android + `YOLOX-Nano` (`3.49 MB`, `Apache-2.0`) via ONNX Runtime Web / Python for desktop demo & evaluation.
- **Optional Sync & B2G Audit Backend:** Python 3.12+ + FastAPI + SQLite (WAL mode).

---

## 4. Verified Data & Model Assets

| Asset | Licence | Verified Scope |
| :--- | :--- | :--- |
| **OpenStreetMap Extracts** (Bandra–Hill Rd, Dadar–Parel, Andheri–WEH, Rural Panvel NH-48) | ODbL | Audited live: `175–477 KB` compact per corridor; exposes real `lit=*` (`0.2%–18.0%`) & `sidewalk=*` (`0.0%–4.9%`) sparsity + `0.0%` rural baseline. |
| **YOLOX-Nano (`yolox_nano.onnx`)** | Apache-2.0 | `3.49 MB` edge object detector for web/desktop demo & `eval/`. |
| **EfficientDet-Lite0 INT8 (`.tflite`)** | Apache-2.0 | `4.39 MB` quantized TFLite/LiteRT detector for budget Android hardware. |
| **Mumbai Traffic Police / BIGRS & MoRTH Reports** | Public | Empirical fatality & hit-and-run problem evidence. |

---

## 5. Planned Honest Failure Modes (Guideline 02)

WalkWise is designed to measure and explicitly report failure limits across:
- **Night & Headlight Glare:** Luminance/glare quality gate disables degraded vision and relies on Map + Crossing Guard + Crosswalk Visibility Beacon.
- **Monsoon Rain / Lens Blur:** Laplacian blur gate disables camera alerts; geo-fenced open-drain pins and haptic alerts continue.
- **Flyovers / Urban Canyons:** Accuracy-scaled geofences (`25–45m`) + step dead-reckoning + `"Low GPS Confidence"` degradation when `accuracy > 20m`.
- **Rural / Peri-Urban Roads:** Zero-tag baseline (`Panvel NH-48`) drops Data Confidence to `"Low Confidence — High Exposure"` instead of showing false safety scores.

---

## 6. Project Workspace & Planning Docs

- Planning specs, hackathon research, and technical architecture live in `.gemini/` (gitignored for clean repository delivery).
- Next build phases:
  1. **Phase 1:** Mumbai OSM graph compiler, offline Weighted A\* router, `IRC:103` audit export, and `eval/` benchmarks.
  2. **Phase 2:** Mobile-first React PWA (route explorer, Night/`112` SOS HUD, dynamic hazard pins, interactive simulator).
  3. **Phase 3:** Capacitor Android native Kotlin plugin (`ForegroundService`, overlay/notification, Crosswalk Visibility Beacon) & `.apk` build.
  4. **Phase 4:** On-device vision integration + Guideline 02 day/night/rain/rural benchmark report & submission pack.
