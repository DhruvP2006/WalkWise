# WalkWise — The Complete ELI5 Guide (Start to Finish)

> **What is this document?**  
> Everything we built in **WalkWise** — from the very first map script all the way to the latest Android safety service, privacy protections, demo video, and security audits — explained simply like you're 5 (ELI5), without leaving out a single technical detail.

---

## 1. The Big Idea in One Breath

**Walking in Indian cities is dangerous** because footpaths are often missing or blocked, crossings have no traffic lights, streetlamps don't work at night, and potholes or open drains hide in the dark. And **looking at Google Maps on your phone right before stepping off the curb makes it even worse.**

Think of **WalkWise** like a **smart, quiet walking buddy** living in your phone:
- Before you walk, it helps you pick a **safer route** (not just the shortest one) — and tells you honestly if it doesn't have enough street data.
- While you walk (even if you're using **Google Maps, WhatsApp, or your screen is locked!**), it **taps you on the shoulder** with a vibration and voice alert before you reach a risky crossing or hazard.
- If you're looking at your phone near an **open drain, pothole, waste pile, stray animal, or car**, its **AI camera checker** spots it and shouts a warning.
- When you see a new broken footpath or open drain, you can **report it in 1 tap** — and WalkWise turns those anonymous reports into clean **government repair sheets (`IRC:103`)** for city engineers.

### Real Numbers That Prove Why This Matters
- **20.6%** of all road deaths in India are pedestrians (**~36,500+ people every year**, MoRTH *Road Accidents in India* 2024).
- **46.2%** are two-wheeler riders — so **two-wheelers + pedestrians together = 66.8%** (more than two out of every three road deaths).
- **66.1%** of road deaths happen to people aged **18–45**.
- In **Mumbai**, pedestrians are **40%** of all road deaths and **54%** of fatal hit-and-runs (Mumbai Traffic Police & BIGRS 2023).
- About **80%** of Indian drivers say pedestrians staring at phones while crossing are a high crash risk (SaveLIFE Foundation).

---

## 2. How the Whole App Fits Together (The Restaurant Analogy)

Imagine WalkWise is a **small, super-fast restaurant** with 4 parts:

1. **The Kitchen Prep (`backend/walkwise/` + `data/`) — Build-Time Maps & Optional Server:**  
   Chops huge OpenStreetMap city files into tiny pocket-sized **map packs** (`131–758 KB`) so your phone can route **even with zero internet**. When online, a **FastAPI** Python server helps with live place search, community hazard syncing, lighting stats, and dual-AI vision checks.
2. **The Waiter & Menu (`frontend/src/`) — What You See on Screen:**  
   Built with **React + TypeScript + Tailwind CSS + Leaflet**. Shows the map, *Safest / Balanced / Fastest* route cards, sliders, Guard tab, Hazards tab, and Audit tab. Styled to look clean and minimal — easy for both young commuters and older parents.
3. **The Bodyguard (`frontend/android/`) — Native Android App (`5.19 MB` APK):**  
   Wrapped with **Capacitor**, plus custom **Java** code that browsers aren't allowed to run:
   - **`WalkWiseSafetyService.java`**: Keeps watching GPS, steps, tilt/fall impacts, ambient light, and voice alerts **even when the app is closed or your screen is locked**.
   - **`WalkWiseTileService.java`**: Adds a **1-tap button** inside your Android pull-down shade so you can turn protection on without even opening the app.
   - **`WalkWiseSafetyPlugin.java`**: The translator between React (JavaScript) and Android (Java).
   - **`MainActivity.java`**: Catches links you **Share from Google Maps** (like your apartment building) so WalkWise knows where you want to go.
4. **The Two Robot Eyes (`data/models/` + `backend/walkwise/vision/`) — Dual ONNX AI:**  
   Two lightweight AI models working behind a **smart bouncer** (the Frame Quality Gate) that immediately stops if the photo is too dark, blinded by headlights, blurry from rain, or stuck inside your pocket.

```mermaid
flowchart LR
    OSM["OpenStreetMap Files<br/>(Free city maps)"] --> Pack["Tiny Offline Packs<br/>(131–758 KB)"]
    Pack --> Phone["WalkWise Phone App<br/>(React + Android Java)"]
    Phone --> Route["Safer Routes + Sliders<br/>(Works Offline!)"]
    Phone --> Guard["Background Guard<br/>(GPS + Steps + Fall SOS + TTS)"]
    Phone --> Cam["Live Camera AI<br/>(Quality Gate + 2 ONNX Models)"]
    Phone <-->|"Only when online"| API["FastAPI Server<br/>(SQLite Database)"]
    API --> Audit["IRC:103 Repair Sheets<br/>(CSV / GeoJSON — Zero PII)"]
```

---

## 3. Feature-by-Feature Tour (ELI5)

### Feature A: Risk-Transparent Offline Routing (`Routes` Tab)
- **What it does:** You pick Point A (start) and Point B (end). WalkWise runs a smart path-finding algorithm called **Weighted A\*** (*pronounced "A-star"* — think of a maze solver that avoids muddy hallways instead of just picking the straightest line).
- **The 3 choices it shows you:**
  - **Safest** (green solid line): Prefers quieter streets, sidewalks, fewer uncontrolled crossings, and better lighting.
  - **Balanced** (blue solid line): A middle ground between speed and safety.
  - **Fastest** (dashed line): Shortest distance — shown side-by-side so you can see the exact tradeoff (e.g., *"+1.2 min, avoids 6 high-risk crossings"*).
- **Honest "Data Confidence" score:** If OpenStreetMap volunteers forgot to tag streetlights on a lane, WalkWise **never lies and calls it safe**. On Rural Panvel NH-48 (where `lit=*` is `0.0%`), it explicitly warns: *"Insufficient Night Data — Prefer Main Arterials."*
- **Custom Road Priority Sliders:** Don't want WalkWise guessing? Open **Customize road preferences** and slide 4 controls yourself:
  1. Avoid busy / arterial roads
  2. Avoid uncontrolled crossings
  3. Prefer lit & active streets
  4. Avoid reported hazards
- **Works Offline:** Bundled JSON corridor packs in `frontend/public/corridors/` (`bandra_hillrd.json`, `dadar_parel.json`, `andheri_weh.json`, `rural_panvel_nh48.json`) power `offlineRouter.ts` right inside the phone. If you pick places *outside* those 4 areas (like Chembur), the backend falls back to live **OSRM walking directions** instead of snapping you to the wrong neighborhood.
- **Google Maps Bridges (Solving the "I Can't Find My Building" Problem):**
  - **Share-in:** Find your exact apartment in Google Maps → tap **Share** → pick **WalkWise**. `MainActivity.java` safely follows short `maps.app.goo.gl` links (HTTPS + Google-host allowlist only!) and drops your destination pin.
  - **Hand-off out:** Tap **Navigate in Google Maps** to open turn-by-turn walking directions in Google Maps while carrying WalkWise's **safer intermediate waypoints**.

### Feature B: Night Mode & Women's Safety Layer
- **What it does:** Tap **Night Mode** in the top corner.
  - The map switches to a calm dark palette (CSS filter on keyless OpenStreetMap tiles — zero API key popups!).
  - Routing automatically boosts the importance of **street lighting (`lit=yes`)** and **24×7 active places** (hospitals, pharmacies, petrol pumps, late-night shops).
  - Surfaces a red **`SOS 112`** dial button and 1-tap **`Share Location`** button.

### Feature C: Cross-App Background Guard (`WalkWiseSafetyService.java`)
- **The problem it solves:** A safety app is useless if you have to stare at it all day.
- **How it works (ELI5):** Android has a special mode called a **Foreground Service** — like a lifeguard sitting in a chair wearing a bright badge (*the persistent `"WalkWise Guard active"` notification*) so the OS knows it's allowed to keep working while you open **Google Maps, WhatsApp, or lock your phone**.
- **Smart anti-annoyance filter:**
  - If you're **standing still** or **riding inside a BEST bus / auto / train** (`speed` outside `0.4–2.6 m/s` or fewer than `4` steps in 10s), it stays **completely silent**.
  - Under **flyovers or tall buildings**, when GPS gets fuzzy (`accuracy > 20 m`), it warns *"Low GPS precision"* instead of giving a wrong distance.
  - Dynamically adjusts the alert bubble size: `min(45m, 25m + 1.5 * accuracy)`.
  - Uses a **45-second cooldown** per crossing/hazard so it doesn't spam you.
- **Crosswalk Visibility Beacon:** Turns your screen into a bright high-contrast strobe **and** blinks your phone's real rear camera flashlight (`CameraManager.setTorchMode`) so drivers see you at unlit crossings.
- **Prevent Battery Kill button:** Some Android brands (Xiaomi, Oppo, Vivo, Realme) aggressively shut down background apps. One tap opens Android's battery exemption settings so the guard stays alive.

### Feature D: Route-Free **Ambient Guard** + 1-Tap Quick Settings Tile *(Recently Added!)*
- **The problem it solves:** *"What if I already know my way from A to B and don't need directions?"*
- **How it works:**
  - We compiled **`frontend/android/app/src/main/assets/ambient_watch.json`** (`119 KB`) containing **1,205 real high-conflict crossing nodes (`C ≥ 0.5`)** + **6 seeded hazards** across all 4 corridors.
  - If you start Guard **without picking any route**, `WalkWiseSafetyService.java` automatically loads `ambient_watch.json` and watches everything around you in the background using a fast `±0.0007°` (~78 m) box check before doing distance math.
  - **`WalkWiseTileService.java`** puts a **WalkWise Guard** tile in your Android pull-down Quick Settings menu — tap it once from *any* screen to arm or disarm protection!

### Feature E: Two-Wheeler Rider Mode *(Recently Added!)*
- **Why it exists:** Protects both **two-wheeler riders (`46.2%` of deaths)** and **pedestrians (`20.6%`)**.
- **What changes when ON:**
  - Relaxes the speed filter from walking (`0.4–2.6 m/s`) to riding (**`2.8–22.0 m/s`**, ~**`10–80 km/h`**).
  - Expands warning radius from `45 m` → **`60 m`** for crossings and `25 m` → **`45 m`** for hazards so riders get earlier reaction time.
  - Fires **audio-only cues** so riders never have to glance at a screen.

### Feature F: Offline Vernacular Voice Cues (`EN` / `हिन्दी` / `मराठी`) *(Recently Added!)*
- **Why it exists:** Short spoken cues in your mother tongue are way easier to react to than English text — especially for older walkers.
- **How it works:**
  - **On Android:** Uses Android's built-in offline **`TextToSpeech`** engine (`en-IN`, `hi-IN`, `mr-IN`).
  - **In Browser/PWA:** Uses Web Speech API (`SpeechSynthesisUtterance`) with `msg.lang` properly set for **English, Hindi, and Marathi**.
  - Changing the language or Rider Mode in `GuardPanel.tsx` **live-syncs** straight to the running Android service (no restart needed!).

### Feature G: Passive Fall / Crash Detection + 15-Second SOS Countdown *(Recently Added!)*
- **How it works (ELI5):** Your phone has a tiny motion sensor called an **accelerometer** that feels bumps and drops.
  - If it feels a huge impact spike (**`≥ 27.5 m/s²` ≈ `2.8g`**, with a 60-second cooldown), `WalkWiseSafetyService.java` starts a **real 15-second countdown** notification (*"Opening emergency dialer (112) in 15s"*), vibrates in an SOS pattern, and speaks a warning in your chosen language.
  - If you're fine (say you just dropped your phone), tap **`I'm okay`** on the notification *or* inside the app (`cancelNativeSos()`) to stop it immediately.
  - Inside the app, a **`Simulate Fall SOS`** button lets you test the full countdown safely.

### Feature H: Ambient Light Sensor (`Sensor.TYPE_LIGHT`) → Router *(Recently Added!)*
- **Why it exists:** OpenStreetMap is missing streetlamp tags on many Indian streets (`0.0%` on Rural Panvel NH-48).
- **How it works:**
  - Inside `WalkWiseSafetyService.java`, the phone's tiny front light sensor measures brightness in **lux** (zero camera, zero battery hit!) and tags alerts `"(unlit stretch)"` when `< 5 lux`.
  - On the backend, **`POST /api/lighting/report`** and **`GET /api/lighting/summary`** store anonymous readings rounded to **`~55 m` grid cells** (`0.0005°` rounding: `unlit < 5 lux`, `dim < 20 lux`, `lit ≥ 20 lux`).
  - **`router.py`** automatically checks those verified cells (`sample_count ≥ 2`) during **night / late-night routing** to penalize dark stretches and reward well-lit ones (skipping the SQLite query entirely during daytime routes for speed!).

### Feature I: High-Contrast / Low-Vision Mode *(Recently Added!)*
- Toggle **`High-Contrast / Low-Vision`** inside the Guard tab.
- Turns on `[data-high-contrast="true"]` in `frontend/src/index.css` with pure-black surfaces, crisp white borders, `color-scheme: dark`, high-contrast dark-tinted badge backgrounds, and dark `#000000` text on bright active green/blue/yellow buttons for WCAG readability.

### Feature J: Dual-Model Forward Vision + Live Camera Watch Mode
- **What it watches for:** Open manholes/drains (`open_manhole`), potholes (`pothole`), garbage obstructions (`waste_pile`), cars, motorcycles, buses, trucks, pedestrians, **stray dogs**, and **cattle**.
- **The Smart Bouncer — Frame Quality Gate (`5/5` = 100%):**
  Before running any heavy AI model, it checks **brightness (luma)**, **headlight glare**, **blur (rain/shaking)**, and **pocket occlusion**. Unusable frames exit early in **`5–6 ms`** with a clear warning (*"Vision degraded"*).
- **The Two AI Models (CPU ONNX Runtime, MIT runtime):**
  1. **`yolox_nano.onnx`** (`3.49 MB`, Apache-2.0): People, vehicles, stray dogs, cows.
  2. **`municipal_hazards.onnx`** (`10.13 MB`, MIT weights from `Ank0805/waste-pothole-manhole-detection` on Hugging Face; exported via AGPL Ultralytics CLI): `open_manhole`, `pothole`, `waste_pile`.
- **Forward Corridor Check:** Draws a dashed box representing the path straight ahead of your feet. An object *inside* that box triggers **`DANGER`** (open manhole / close vehicle) or **`CAUTION`** (waste pile / pothole / animal).

### Feature K: 1-Tap Dynamic Hazard Loop & `IRC:103` Civic Audit
- **Proximity Rule:** You can only report a hazard if you are within **`≤ 100 m`** of it (prevents armchair spam).
- **Automatic Aging (TTL Decay):** Every pin loses confidence over time unless walkers tap **`Still there`**. Tapping **`Cleared`** drops confidence rapidly until the pin disappears (`< 0.15` threshold).
  - Half-life: `blocked_footpath = 48h`, `open_drain = 96h`, `pothole / dark_stretch = 168h`, `missing_footpath = 336h`.
- **Two Types of City Action (`IRC:103` Standard):**
  - **`MISSING_FOOTPATH`** → Goes to **Engineering** (build a sidewalk).
  - **`OBSTRUCTED_FOOTPATH`** → Goes to **Enforcement / Maintenance** (clear parked cars/carts/debris or fix grates).
  - Exportable offline as **CSV** or **GeoJSON** with **zero PII**.

---

## 4. Privacy by Design (DPDP Act 2023 Aligned)

WalkWise follows one golden rule: **Safety without surveillance.**
- **On-device sensors:** Step counts, phone tilt, accelerometer impacts, ambient lux, and crossing geofences are processed locally on Android. No continuous GPS trails are uploaded.
- **Zero video or face storage:** Camera frames are analyzed transiently in memory (`10 MB + 1` byte streaming cap on `/api/vision/analyze`) and immediately discarded — never saved to disk or used for facial recognition.
- **Anonymous hazard voting:** No logins, no phone numbers, no names, no persistent device IDs.
- **Rounded lighting cells:** Any lighting sample submitted to `/api/lighting/report` is snapped to a **`~55 m` grid cell** (`0.0005°`) containing only aggregate sums and counts.
- **Zero-PII civic exports:** `IRC:103` CSV/GeoJSON files contain only street coordinates, categories, and counts.

---

## 5. Verified Benchmarks & Honest Failure Modes

### A. Offline Routing Benchmark (`eval/benchmark_routing.py`, 14 OD Pairs)

| Corridor & Mode | Pack Size | Avg Time | Dist Overhead | Arterial Cut | Crossing Cut | Risk Cut | Data Confidence |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Bandra – Hill Rd (Day)** | `758.3 KB` | `6.34 ms` | `+3.4%` | **`-95.1%`** | **`-26.2%`** | **`-11.0%`** | `47.5%` |
| **Bandra – Hill Rd (Night)** | `758.3 KB` | `3.74 ms` | `+5.9%` | `-20.5%` | **`-37.3%`** | **`-15.0%`** | `53.3%` |
| **Dadar – Parel (Day)** | `405.1 KB` | `1.96 ms` | `+5.1%` | **`-45.4%`** | **`-26.1%`** | **`-12.1%`** | `18.3%` |
| **Andheri – WEH (Day)** | `600.2 KB` | `4.42 ms` | `+2.4%` | `-20.3%` | `-0.8%` | `-6.2%` | `2.4%` |
| **Rural Panvel NH-48** | `130.8 KB` | `0.43 ms` | `+0.2%` | `-4.9%` | `+2.4%` | `-1.7%` | **`0.0%`** |

### B. Vision Frame Quality Gate (`eval/benchmark_vision.py`, CPU)

| Condition | Degraded? | Reason | Latency |
| :--- | :---: | :--- | :---: |
| **Daylight (both ONNX models)** | `False` | Clear frame | `174.21 ms` |
| **Night (Unlit)** | **`True`** | `too_dark` | `5.71 ms` |
| **Headlight Glare** | **`True`** | `headlight_glare` | `6.20 ms` |
| **Rain / Motion Blur** | **`True`** | `rain_or_motion_blur` | `5.55 ms` |
| **Pocket / Blocked** | **`True`** | `pocket_or_blocked` | `5.34 ms` |

---

## 6. Product Demo Video & Brand Assets

- **Logo (`frontend/public/logo.svg`):** Minimal crosswalk-W beacon icon used on the website, PWA manifest, and all Android `mipmap-*` app icons.
- **Launch Demo Video (`docs/demo/walkwise-demo.mp4`):**
  - **`76 seconds`**, **`1920×1080`**, **true native `30fps`** (`2,280` unique frames — **zero duplicate frames / zero jitter!**), strictly silent, **`18.4 MB`**, polished and exported through **OpenScreen v2.5.0**.
  - **9 Scenes:** Problem Stats → Risk-Transparent Routing → Night Safety → Route-Free Ambient Guard → **Walking → Open Drain Ahead → `DANGER` Alert** (real `open_manhole` ONNX detection!) → Dynamic Hazards → `IRC:103` Audit → Privacy by Design → Honest Limits & Pilot Impact.
- **Inline README GIF (`docs/demo/walkwise-demo.gif`):** `7.35 MB` looping preview.
- **Mobile Screenshots (`docs/screenshots/`):** 5 live `390×844` @ 2x DPR captures (`mobile-routes-day.png`, `mobile-routes-night.png`, `mobile-guard.png`, `mobile-hazards.png`, `mobile-audit.png`).

---

## 7. Security, Bug & Quality Audits (What We Caught and Fixed)

We ran multiple independent audits (including a **2-round Verifier → Fixer → Verifier loop** that ended with **`VERDICT: CLEAN`, 9/9 PASS**):
- **Earlier 14-bug audit fixed:** Android 14+ FGS permission checks, rear torch camera index check, `maps.app.goo.gl` short-link resolver, stored XSS fix in Leaflet popups, offline CSV export, camera timer/objectURL leaks, SQLite connection leaks, Night Mode weight floor, `httpx` cross-platform HTTP, audit dedup, `pyproject.toml` deps, Night Mode `A`-badge white-on-white contrast.
- **Latest Round-1 → Round-2 audit fixes (`f0cda1b`):**
  - Wrapped `startForeground(...)`, `startForegroundService(...)`, and `startService(...)` in `try/catch (SecurityException | IllegalStateException)` so Android 14+ never crashes on background limits.
  - Added HTTPS + Google-host redirect allowlist + coordinate bounds check + `Locale.ROOT` + reused static `LINK_EXECUTOR` in `MainActivity.java` (blocks SSRF / open redirects).
  - Added strict Pydantic bounds (`ge/le`, `max_length`, `min_length`) on `RouteRequest`, `HazardCreateRequest`, and `AuditEventRequest`, plus `10 MB + 1` streaming read cap on `/api/vision/analyze` and `404` on unknown `segment_id`.
  - Fixed `[data-high-contrast="true"]` missing `color-scheme: dark` and all five `*-bg` tokens, plus WCAG AA `#000000` text on bright green/blue active toggle buttons in Night/High-Contrast mode.
  - Merged duplicate `useEffect` in `GuardPanel.tsx`, guarded `syncNativeWatchlist` behind `bgGuardRunning` in `App.tsx`, and set `ttsReady = false;` before `tts.shutdown()`.
  - Stripped noisy/boilerplate/AI-style comments across Python, TypeScript, and Java.

---

## 8. Complete Timeline of Commits (`main`, Local — Not Pushed)

| Commit | What Changed |
| :--- | :--- |
| `4c6da84` – `642c4ce` | Initial repo, README, FastAPI backend, React frontend, Capacitor Android wrapper |
| `e5dc27d` | Added OSRM walking fallback outside pilot corridors |
| `04c8ff4` | Wired native Android ForegroundService guard + torch beacon bridge |
| `1f40c30` | Parsed shared Google Maps pins into destination |
| `01b7c04` | Standalone offline A* router + 4 bundled corridor packs |
| `06490e9` | Original crosswalk-W beacon logo for web, PWA, and Android |
| `777fcf2` | Custom route priority sliders for full road control |
| `be4c831` – `3462282` | Live rear-camera watch mode, stray dog/cattle detection, `municipal_hazards.onnx` |
| `c5f90b1` – `c8583b8` | 14-bug backend/Android/frontend audit fixes + MIT license |
| `cffb0d7` | 1-tap `Navigate in Google Maps` with safer waypoints |
| `7fec39f` – `627df43` | Mermaid flowcharts, mobile screenshots, README cleanup |
| `b7ed802` – `2e4cd02` | OpenScreen demo video pipeline → mobile launch → smooth 30fps open-drain alert |
| `2d85793` | Route-free **Ambient Guard** (`1,205` crossings + `6` hazards) & **Quick Settings Tile** |
| `2eb44ae` | Extended **76s true-30fps** launch demo video + README **Privacy by Design** section |
| `d444aa6` | Anonymous `~55 m` rounded-cell lighting API (`POST /api/lighting/report`, `GET /api/lighting/summary`) |
| `4810b30` | **Two-Wheeler Rider Mode**, offline **EN/HI/MR TTS**, **Fall SOS**, `TYPE_LIGHT`, battery helper |
| `0990491` | Live rider/lang sync, real **15s native Fall SOS countdown**, comment cleanup |
| `f0cda1b` | Router lighting overrides, **High-Contrast Mode**, Round-1/2 hardening & audit fixes |

---

## 9. Honest List of What Is NOT Done Yet (Zero Sugarcoating)

Being honest about limits is a core WalkWise rule:
1. **Not yet walk-tested on a physical Android phone:** Rider Mode, Hindi/Marathi `TextToSpeech`, accelerometer Fall SOS, Quick Settings Tile, and OEM battery killers have been compiled and statically audited, but need a real street test.
2. **`Sensor.TYPE_LIGHT` is not yet auto-uploaded from Android:** Backend API + router override work and are unit-tested (`pytest 6/6`), but `WalkWiseSafetyService.java` currently only uses `lastLux` locally to tag `" (unlit stretch)"`.
3. **No fully on-device background CameraX + ONNX yet:** Live Camera AI runs while WalkWise is open in the foreground via `/api/vision/analyze`. Moving it completely on-device inside a `location|camera` foreground service requires bundling `onnxruntime-android` AAR + quantized models (~`+14 MB` APK).
4. **No Mumbai monsoon vision mAP/F1 yet:** We verified the Quality Gate (`5/5`) and end-to-end detections, not precision/recall on thousands of wet/dark Mumbai street photos.
5. **Minor polish left:** Notification strings inside `parseWatchTargets` are English-only (TTS is multilingual); `0.0005` rounding appears in two places in `router.py`.
6. **External milestones:** 30-user Ward H/West field pilot, live GTFS/BEST & myBMC API hooks, OEM/delivery-app SDK licensing, and final Google Drive submission packaging (Card 01 Idea PDF, Card 04 Pitch Deck PDF, clean PoC ZIP).

---

## 10. Current Build & Health Numbers

- **Backend tests:** `.venv\Scripts\python.exe -m pytest backend\tests -v` → **6/6 passing** (`1.03s`)
- **Frontend build:** `npm --prefix frontend run build` (`tsc -b && vite build`) → **0 errors** (`1.90s`)
- **Android APK:** `frontend\android\app\build\outputs\apk\debug\app-debug.apk` → **`5.19 MB`** (`BUILD SUCCESSFUL in 11s`)
- **Independent Verifier Round 2:** **`VERDICT: CLEAN`** (`9/9 PASS`, zero CRITICAL/HIGH/MEDIUM issues)
- **Pilot Cost:** **₹0 / user** offline · **< ₹15,000** for a 3-month single-ward sync VPS (BMC Ward H/West & Mumbai Traffic Police)
- **Dev Ports (on this PC):** Frontend `http://localhost:5174/` (Wi-Fi `http://192.168.31.188:5174/`), Backend `http://127.0.0.1:8010/`
