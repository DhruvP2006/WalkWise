import { useEffect, useRef, useState } from 'react';
import { BellRing, Bus, Camera, Eye, MapPinOff, Smartphone, Square, SunMedium, Video, Volume2 } from 'lucide-react';
import { analyzeVisionFrame, getApiBase, setApiBase, type VisionAnalysisResponse } from '../api';
import {
  cancelNativeSos,
  isAndroidNative,
  openNativeBatterySettings,
  startNativeGuard,
  stopNativeGuard,
  syncNativeWatchlist,
  triggerNativeAlert,
  type AlertLang,
} from '../native/safetyBridge';
import type { HazardPin, RouteCrossing } from '../types';

interface GuardPanelProps {
  nightMode: boolean;
  crossings: RouteCrossing[];
  hazards: HazardPin[];
  bgGuardRunning: boolean;
  onBgGuardChange: (running: boolean) => void;
  onStartBeacon: () => void;
}

type ScenarioId = 'pocket' | 'distracted' | 'transit' | 'dark_crossing' | 'flyover_drift';

interface Scenario {
  id: ScenarioId;
  label: string;
  speedMs: number;
  steps10s: number;
  screenOn: boolean;
  pitchDeg: number;
  gpsAccuracyM: number;
  distCrossingM: number;
  litYes: boolean;
}

const SCENARIOS: Scenario[] = [
  {
    id: 'pocket',
    label: 'Walking (pocket)',
    speedMs: 1.25,
    steps10s: 16,
    screenOn: false,
    pitchDeg: 8,
    gpsAccuracyM: 6,
    distCrossingM: 60,
    litYes: true,
  },
  {
    id: 'distracted',
    label: 'Looking at phone near crossing',
    speedMs: 1.2,
    steps10s: 15,
    screenOn: true,
    pitchDeg: 48,
    gpsAccuracyM: 7,
    distCrossingM: 22,
    litYes: true,
  },
  {
    id: 'dark_crossing',
    label: 'Unlit crossing ahead',
    speedMs: 1.15,
    steps10s: 14,
    screenOn: true,
    pitchDeg: 42,
    gpsAccuracyM: 9,
    distCrossingM: 18,
    litYes: false,
  },
  {
    id: 'transit',
    label: 'Inside BEST bus / auto',
    speedMs: 7.4,
    steps10s: 0,
    screenOn: true,
    pitchDeg: 45,
    gpsAccuracyM: 8,
    distCrossingM: 14,
    litYes: true,
  },
  {
    id: 'flyover_drift',
    label: 'Flyover GPS drift',
    speedMs: 1.2,
    steps10s: 15,
    screenOn: true,
    pitchDeg: 40,
    gpsAccuracyM: 26,
    distCrossingM: 20,
    litYes: true,
  },
];

function evaluateGuard(s: Scenario, nightMode: boolean) {
  const triggerRadiusM = Math.min(45, Math.round(25 + 1.5 * s.gpsAccuracyM));
  const isWalking = s.speedMs >= 0.5 && s.speedMs <= 2.5 && s.steps10s >= 4;
  const isLowGps = s.gpsAccuracyM > 20;
  const isDistracted = isWalking && s.screenOn && s.pitchDeg >= 25 && s.pitchDeg <= 70;
  const inZone = s.distCrossingM <= triggerRadiusM;
  const unlitCrossing = inZone && (!s.litYes || nightMode);

  if (!isWalking) {
    return {
      state: 'IN TRANSIT — SILENT',
      tone: 'muted' as const,
      summary: 'Speed or step filter detected a vehicle. Alerts stay silent to avoid false alarms.',
      triggerRadiusM,
      recommendBeacon: false,
    };
  }
  if (isLowGps) {
    return {
      state: 'LOW GPS PRECISION',
      tone: 'warn' as const,
      summary: `GPS error is ±${s.gpsAccuracyM} m (flyover/building drift). Watch traffic directly instead of trusting pin distance.`,
      triggerRadiusM,
      recommendBeacon: false,
    };
  }
  if (isDistracted && inZone) {
    return {
      state: unlitCrossing ? 'UNLIT CROSSING — LOOK UP' : 'CROSSING AHEAD — LOOK UP',
      tone: 'danger' as const,
      summary: `Heads-up pre-cue fired at ${s.distCrossingM} m before the curb (SOS vibration + spoken prompt).`,
      triggerRadiusM,
      recommendBeacon: unlitCrossing,
    };
  }
  return {
    state: 'MONITORING QUIETLY',
    tone: 'ok' as const,
    summary: `Walking calmly. Next crossing is ${s.distCrossingM} m away (alert armed at ${triggerRadiusM} m).`,
    triggerRadiusM,
    recommendBeacon: false,
  };
}

export function GuardPanel({
  nightMode,
  crossings,
  hazards,
  bgGuardRunning,
  onBgGuardChange,
  onStartBeacon,
}: GuardPanelProps) {
  const [selectedId, setSelectedId] = useState<ScenarioId>('distracted');
  const [liveSensorsOn, setLiveSensorsOn] = useState(false);
  const [riderMode, setRiderMode] = useState<boolean>(() => localStorage.getItem('ww_rider') === '1');
  const [alertLang, setAlertLang] = useState<AlertLang>(() => {
    const saved = localStorage.getItem('ww_lang');
    return saved === 'hi' || saved === 'mr' ? saved : 'en';
  });
  const [highContrast, setHighContrast] = useState<boolean>(() => localStorage.getItem('ww_hc') === '1');
  const [fallCountdown, setFallCountdown] = useState<number | null>(null);
  const [serverUrl, setServerUrl] = useState<string>(() => getApiBase());
  const [livePitch, setLivePitch] = useState<number | null>(null);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [visionResult, setVisionResult] = useState<VisionAnalysisResponse | null>(null);
  const [visionBusy, setVisionBusy] = useState(false);
  const [visionErr, setVisionErr] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [liveCamOn, setLiveCamOn] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const liveActiveRef = useRef(false);
  const lastAlertTsRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const paintOverlay = (
    source: HTMLImageElement | HTMLVideoElement,
    w: number,
    h: number,
    data: VisionAnalysisResponse,
  ) => {
    const canvas = canvasRef.current;
    if (!canvas || w === 0 || h === 0) return;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(source, 0, 0, w, h);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.8)';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = Math.max(2, w / 300);
    ctx.strokeRect(w * 0.2, h * 0.5, w * 0.6, h * 0.5);
    ctx.setLineDash([]);
    for (const d of data.detections) {
      const [x1, y1, x2, y2] = d.bbox;
      ctx.strokeStyle = d.in_path_corridor ? '#dc2626' : '#1d4ed8';
      ctx.lineWidth = Math.max(2, w / 220);
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      const tag = `${d.label} ${Math.round(d.confidence * 100)}%`;
      const fs = Math.max(12, Math.round(w / 42));
      ctx.font = `700 ${fs}px sans-serif`;
      const tw = ctx.measureText(tag).width + 10;
      ctx.fillStyle = d.in_path_corridor ? '#dc2626' : '#1d4ed8';
      ctx.fillRect(x1, Math.max(0, y1 - fs - 6), tw, fs + 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(tag, x1 + 5, Math.max(fs, y1 - 5));
    }
  };

  const drawDetections = (url: string, data: VisionAnalysisResponse) => {
    const img = new Image();
    img.onload = () => paintOverlay(img, img.naturalWidth, img.naturalHeight, data);
    img.src = url;
  };

  const stopLiveCamera = () => {
    liveActiveRef.current = false;
    setLiveCamOn(false);
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    return () => stopLiveCamera();
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    localStorage.setItem('ww_rider', riderMode ? '1' : '0');
    localStorage.setItem('ww_lang', alertLang);
    if (bgGuardRunning) {
      void syncNativeWatchlist(crossings, hazards, nightMode, riderMode, alertLang);
    }
  }, [riderMode, alertLang, bgGuardRunning, crossings, hazards, nightMode]);

  useEffect(() => {
    localStorage.setItem('ww_hc', highContrast ? '1' : '0');
    document.documentElement.dataset.highContrast = highContrast ? 'true' : 'false';
  }, [highContrast]);

  useEffect(() => {
    if (fallCountdown === null || fallCountdown <= 0) return;
    const t = window.setTimeout(() => setFallCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(t);
  }, [fallCountdown]);

  useEffect(() => {
    if (!liveCamOn && previewUrl && visionResult) {
      drawDetections(previewUrl, visionResult);
    }
  }, [liveCamOn, previewUrl, visionResult]);

  const speakLocale = alertLang === 'hi' ? 'hi-IN' : alertLang === 'mr' ? 'mr-IN' : 'en-IN';

  const announceVisionAlert = (text: string) => {
    const now = Date.now();
    if (now - lastAlertTsRef.current < 4500) return;
    lastAlertTsRef.current = now;
    if ('vibrate' in navigator) navigator.vibrate([80, 60, 80, 60, 160]);
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const msg = new SpeechSynthesisUtterance(text);
      msg.lang = speakLocale;
      msg.rate = 1.05;
      window.speechSynthesis.speak(msg);
    }
  };

  const toggleLiveCamera = async () => {
    if (liveCamOn) {
      stopLiveCamera();
      return;
    }
    setVisionErr(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setVisionErr('Live camera requires HTTPS or localhost on a camera-equipped device.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      liveActiveRef.current = true;
      setLiveCamOn(true);
      const vid = videoRef.current;
      if (vid) {
        vid.srcObject = stream;
        await vid.play();
      }
      const scratch = document.createElement('canvas');
      const loop = async () => {
        if (!liveActiveRef.current || !videoRef.current) return;
        const v = videoRef.current;
        if (v.videoWidth > 0 && v.videoHeight > 0) {
          scratch.width = v.videoWidth;
          scratch.height = v.videoHeight;
          const sctx = scratch.getContext('2d');
          if (sctx) {
            sctx.drawImage(v, 0, 0, scratch.width, scratch.height);
            const blob = await new Promise<Blob | null>((resolve) =>
              scratch.toBlob((b) => resolve(b), 'image/jpeg', 0.72),
            );
            if (blob && liveActiveRef.current) {
              try {
                const file = new File([blob], 'frame.jpg', { type: 'image/jpeg' });
                const data = await analyzeVisionFrame(file);
                if (liveActiveRef.current) {
                  setVisionResult(data);
                  paintOverlay(v, v.videoWidth, v.videoHeight, data);
                  if (data.threat_level === 'danger' || data.threat_level === 'degraded') {
                    announceVisionAlert(data.advisory);
                  }
                }
              } catch (err) {
                setVisionErr(err instanceof Error ? err.message : 'Vision frame failed.');
              }
            }
          }
        }
        if (liveActiveRef.current) {
          loopTimerRef.current = window.setTimeout(() => void loop(), 550);
        }
      };
      void loop();
    } catch (err) {
      stopLiveCamera();
      setVisionErr(err instanceof Error ? err.message : 'Camera permission denied.');
    }
  };

  const handleVisionFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setVisionBusy(true);
    setVisionErr(null);
    try {
      const data = await analyzeVisionFrame(file);
      setVisionResult(data);
    } catch (err) {
      setVisionErr(err instanceof Error ? err.message : 'Vision check failed.');
    } finally {
      setVisionBusy(false);
    }
  };

  const scenario = SCENARIOS.find((s) => s.id === selectedId) ?? SCENARIOS[0];
  const effectiveScenario: Scenario =
    liveSensorsOn && livePitch !== null ? { ...scenario, pitchDeg: livePitch } : scenario;
  const result = evaluateGuard(effectiveScenario, nightMode);

  useEffect(() => {
    if (!liveSensorsOn) {
      setLivePitch(null);
      return;
    }
    const handleOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.beta === 'number') {
        setLivePitch(Math.round(Math.max(0, Math.min(90, ev.beta))));
      }
    };
    window.addEventListener('deviceorientation', handleOrientation);
    return () => window.removeEventListener('deviceorientation', handleOrientation);
  }, [liveSensorsOn]);

  const toggleBackgroundGuard = async () => {
    if (bgGuardRunning) {
      await stopNativeGuard();
      onBgGuardChange(false);
      setLastFeedback('Background guard stopped.');
      return;
    }
    if (isAndroidNative()) {
      try {
        const started = await startNativeGuard(crossings, hazards, nightMode, riderMode, alertLang);
        onBgGuardChange(started);
        setLastFeedback(
          started
            ? riderMode
              ? 'Rider Audio Guard armed — audio-only alerts for potholes, drains & crossings.'
              : crossings.length > 0
                ? `Background guard armed (${crossings.length} crossings, ${hazards.length} hazards).`
                : 'Ambient guard armed — watching nearby crossings & hazards (no route needed).'
            : 'Could not start background guard.',
        );
      } catch (err) {
        onBgGuardChange(false);
        setLastFeedback(err instanceof Error ? err.message : 'Location permission required.');
      }
    } else {
      onBgGuardChange(true);
      setLastFeedback(
        `Simulated guard armed (${crossings.length} crossings, ${hazards.length} hazards). Install the Android APK for background alerts over Google Maps.`,
      );
    }
  };

  const fireHapticAndVoice = async () => {
    const copy = {
      en: {
        danger: ['Crossing ahead — look up', 'Watch traffic before stepping off the curb.'],
        warn: ['Low GPS accuracy', 'Stay alert near flyovers and high-rises.'],
        ok: ['WalkWise guard active', 'Background crossing monitor ready.'],
      },
      hi: {
        danger: ['आगे क्रॉसिंग है — ऊपर देखें', 'सड़क पार करने से पहले दोनों तरफ ट्रैफिक जांचें।'],
        warn: ['कम जीपीएस सटीकता', 'फ्लाईओवर और ऊँची इमारतों के पास सावधान रहें।'],
        ok: ['वॉकवाइज़ गार्ड सक्रिय है', 'बैकग्राउंड क्रॉसिंग मॉनिटर तैयार है।'],
      },
      mr: {
        danger: ['पुढे क्रॉसिंग आहे — वर पहा', 'रस्ता ओलांडण्यापूर्वी दोन्ही बाजूला वाहतूक तपासा.'],
        warn: ['कमी जीपीएस अचूकता', 'फ्लायओव्हर आणि उंच इमारतींजवळ सावध रहा.'],
        ok: ['वॉकवाईज गार्ड सुरू आहे', 'बॅकग्राउंड क्रॉसिंग मॉनिटर तयार आहे.'],
      },
    } as const;
    const toneKey = result.tone === 'danger' ? 'danger' : result.tone === 'warn' ? 'warn' : 'ok';
    const [title, body] = copy[alertLang][toneKey];
    const nativeFired = await triggerNativeAlert(title, body);
    let didVibrate = nativeFired;
    if (!nativeFired && 'vibrate' in navigator) {
      didVibrate = navigator.vibrate([80, 60, 80, 60, 160]);
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const msg = new SpeechSynthesisUtterance(`${title}. ${body}`);
      msg.lang = speakLocale;
      msg.rate = 1.05;
      window.speechSynthesis.speak(msg);
    }
    setLastFeedback(
      nativeFired
        ? 'Native Android SOS alert and notification triggered.'
        : didVibrate
          ? 'SOS vibration pattern and voice cue triggered.'
          : 'Voice cue triggered (vibration needs a supported phone).',
    );
  };

  const toneColors = {
    ok: { bg: 'var(--safest-bg)', fg: 'var(--safest)' },
    muted: { bg: 'var(--fastest-bg)', fg: 'var(--fastest)' },
    warn: { bg: 'var(--warn-bg)', fg: 'var(--warn)' },
    danger: { bg: 'var(--danger-bg)', fg: 'var(--danger)' },
  }[result.tone];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">Crossing Guard</h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
          Detects distracted walking near crossings and alerts you before stepping off the curb.
        </p>
      </div>

      {/* Live state readout */}
      <section
        aria-live="polite"
        className="rounded-xl p-4"
        style={{ background: toneColors.bg, border: `1px solid var(--border)` }}
      >
        <div className="flex items-center gap-2">
          <span
            className="h-2 w-2 rounded-full ww-live-dot"
            style={{ background: toneColors.fg }}
            aria-hidden="true"
          />
          <span className="text-xs font-bold tracking-wider uppercase" style={{ color: toneColors.fg }}>
            {result.state}
          </span>
        </div>
        <p className="mt-2 text-base font-medium leading-snug" style={{ color: 'var(--ink)' }}>
          {result.summary}
        </p>
        <dl className="mt-4 grid grid-cols-3 gap-2 border-t pt-3 text-xs tabular-nums" style={{ borderColor: 'var(--border)' }}>
          <div>
            <dt style={{ color: 'var(--ink-muted)' }}>Speed</dt>
            <dd className="mt-0.5 text-sm font-semibold">{(effectiveScenario.speedMs * 3.6).toFixed(1)} km/h</dd>
          </div>
          <div>
            <dt style={{ color: 'var(--ink-muted)' }}>Phone tilt</dt>
            <dd className="mt-0.5 text-sm font-semibold">{effectiveScenario.pitchDeg}°</dd>
          </div>
          <div>
            <dt style={{ color: 'var(--ink-muted)' }}>Alert radius</dt>
            <dd className="mt-0.5 text-sm font-semibold">{result.triggerRadiusM} m</dd>
          </div>
        </dl>
      </section>

      <div
        className="flex items-center justify-between rounded-xl px-3.5 py-3"
        style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)' }}
      >
        <div className="pr-3">
          <p className="text-sm font-semibold">
            {crossings.length > 0 ? 'Background Guard' : 'Ambient Guard (No Route Needed)'}
          </p>
          <p className="text-xs tabular-nums" style={{ color: 'var(--ink-muted)' }}>
            {crossings.length > 0
              ? `Watches ${crossings.length} crossings & ${hazards.length} hazards over any app.`
              : 'Runs over Google Maps, WhatsApp & lock screen using offline crossings & hazards.'}
          </p>
        </div>
        <button
          type="button"
          aria-pressed={bgGuardRunning}
          onClick={() => void toggleBackgroundGuard()}
          className="ww-transition rounded-full px-4 py-1.5 text-xs font-bold"
          style={{
            background: bgGuardRunning ? 'var(--safest)' : 'var(--ink)',
            color: bgGuardRunning ? (nightMode || highContrast ? '#000000' : '#ffffff') : 'var(--bg)',
          }}
        >
          {bgGuardRunning ? 'Active' : 'Start'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => void fireHapticAndVoice()}
          className="ww-transition ww-press flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
          style={{ background: 'var(--ink)', color: 'var(--bg)' }}
        >
          <Volume2 className="h-4 w-4" aria-hidden="true" />
          Test Alert Cue
        </button>

        <button
          type="button"
          onClick={onStartBeacon}
          className="ww-transition ww-press flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
          style={{
            background: result.recommendBeacon ? '#f59e0b' : 'var(--surface)',
            color: result.recommendBeacon ? '#141517' : 'var(--ink)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <SunMedium className="h-4 w-4" aria-hidden="true" />
          Visibility Beacon
        </button>
      </div>

      <div
        className="space-y-3 rounded-xl px-3.5 py-3"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">Two-Wheeler Rider Mode</p>
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              Audio-only alerts at 10–80 km/h (60 m warning radius).
            </p>
          </div>
          <button
            type="button"
            aria-pressed={riderMode}
            onClick={() => setRiderMode((v) => !v)}
            className="ww-transition rounded-full px-3.5 py-1.5 text-xs font-bold"
            style={{
              background: riderMode ? 'var(--balanced)' : 'var(--surface-muted)',
              color: riderMode ? (nightMode || highContrast ? '#000000' : '#ffffff') : 'var(--ink)',
            }}
          >
            {riderMode ? 'On' : 'Off'}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold" style={{ color: 'var(--ink-secondary)' }}>
            Offline voice cues
          </p>
          <div className="flex gap-1.5" role="group" aria-label="Voice alert language">
            {(
              [
                ['en', 'EN'],
                ['hi', 'हिन्दी'],
                ['mr', 'मराठी'],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                aria-pressed={alertLang === code}
                onClick={() => setAlertLang(code)}
                className="ww-transition rounded-lg px-2.5 py-1 text-xs font-semibold"
                style={{
                  background: alertLang === code ? 'var(--ink)' : 'var(--surface-muted)',
                  color: alertLang === code ? 'var(--bg)' : 'var(--ink)',
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">High-Contrast / Low-Vision</p>
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              Maximum contrast borders &amp; text for visibility.
            </p>
          </div>
          <button
            type="button"
            aria-pressed={highContrast}
            onClick={() => setHighContrast((v) => !v)}
            className="ww-transition rounded-full px-3.5 py-1.5 text-xs font-bold"
            style={{
              background: highContrast ? '#fde047' : 'var(--surface-muted)',
              color: highContrast ? '#000000' : 'var(--ink)',
            }}
          >
            {highContrast ? 'On' : 'Off'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => setFallCountdown(15)}
            className="ww-transition rounded-lg px-3 py-1.5 text-xs font-semibold"
            style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
          >
            Simulate Fall SOS
          </button>
          {isAndroidNative() && (
            <button
              type="button"
              onClick={() => void openNativeBatterySettings()}
              className="ww-transition rounded-lg px-3 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
            >
              Prevent Battery Kill
            </button>
          )}
        </div>

        {fallCountdown !== null && (
          <div
            role="alert"
            className="space-y-2 rounded-xl p-3"
            style={{ background: '#7f1d1d', color: '#ffffff' }}
          >
            <p className="text-sm font-bold">
              {fallCountdown > 0
                ? `Possible fall detected — SOS in ${fallCountdown}s`
                : 'Ready to call emergency services (112)'}
            </p>
            <div className="flex gap-2">
              <a
                href="tel:112"
                className="flex-1 rounded-lg bg-white py-2 text-center text-xs font-bold text-red-900"
              >
                Call 112
              </a>
              <button
                type="button"
                onClick={() => {
                  setFallCountdown(null);
                  void cancelNativeSos();
                }}
                className="flex-1 rounded-lg border border-red-200 py-2 text-xs font-bold text-white"
              >
                I&apos;m okay (Cancel)
              </button>
            </div>
          </div>
        )}
      </div>

      {lastFeedback && (
        <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          {lastFeedback}
        </p>
      )}

      <div
        className="flex items-center justify-between rounded-xl px-3.5 py-3"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        <div className="pr-3">
          <p className="text-sm font-medium">Use live phone tilt</p>
          <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            Reads tilt on-device; never uploaded.
          </p>
        </div>
        <button
          type="button"
          aria-pressed={liveSensorsOn}
          onClick={() => setLiveSensorsOn((v) => !v)}
          className="ww-transition rounded-full px-3.5 py-1.5 text-xs font-semibold"
          style={{
            background: liveSensorsOn ? 'var(--safest)' : 'var(--surface-muted)',
            color: liveSensorsOn ? (nightMode || highContrast ? '#000000' : '#ffffff') : 'var(--ink)',
          }}
        >
          {liveSensorsOn ? 'On' : 'Off'}
        </button>
      </div>

      <section
        className="space-y-3 rounded-xl p-3.5"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Forward Vision Check</h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
              Dual ONNX detector: vehicles, animals, potholes, open manholes &amp; waste piles (dark/rain gated).
            </p>
          </div>
        </div>
        {(isAndroidNative() || serverUrl || visionErr) && (
          <div className="space-y-1">
            <label htmlFor="ww-vision-url" className="block text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
              Vision Server URL (same Wi-Fi)
            </label>
            <input
              id="ww-vision-url"
              type="url"
              value={serverUrl}
              onChange={(e) => {
                setServerUrl(e.target.value);
                setApiBase(e.target.value);
                setVisionErr(null);
              }}
              placeholder="http://192.168.1.20:8010"
              className="w-full rounded-lg px-2.5 py-1.5 text-xs"
              style={{
                background: 'var(--surface-muted)',
                color: 'var(--ink)',
                border: '1px solid var(--border)',
              }}
            />
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleVisionFile}
          className="sr-only"
          aria-label="Upload street photo for hazard check"
        />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void toggleLiveCamera()}
            className="ww-transition ww-press flex items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold"
            style={{
              background: liveCamOn ? '#b91c1c' : 'var(--ink)',
              color: liveCamOn ? '#ffffff' : 'var(--bg)',
            }}
          >
            {liveCamOn ? <Square className="h-4 w-4" aria-hidden="true" /> : <Video className="h-4 w-4" aria-hidden="true" />}
            {liveCamOn ? 'Stop Watch' : 'Live Camera'}
          </button>
          <button
            type="button"
            disabled={visionBusy || liveCamOn}
            onClick={() => fileInputRef.current?.click()}
            className="ww-transition ww-press flex items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold"
            style={{
              background: 'var(--surface-muted)',
              color: 'var(--ink)',
              border: '1px solid var(--border-strong)',
              opacity: liveCamOn ? 0.5 : 1,
            }}
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            {visionBusy ? 'Analyzing...' : 'Check Photo'}
          </button>
        </div>
        <video ref={videoRef} playsInline muted className="hidden" />
        {visionErr && <p className="text-xs font-medium" style={{ color: 'var(--danger)' }}>{visionErr}</p>}
        {visionResult && (
          <div className="space-y-2">
            <canvas
              ref={canvasRef}
              className="w-full rounded-lg border"
              style={{ borderColor: 'var(--border)' }}
              aria-label="Forward vision detections overlay"
            />
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span
                className="rounded px-2 py-0.5 font-bold uppercase"
                style={{
                  background:
                    visionResult.threat_level === 'danger'
                      ? 'var(--danger-bg)'
                      : visionResult.threat_level === 'degraded' || visionResult.threat_level === 'caution'
                        ? 'var(--warn-bg)'
                        : 'var(--safest-bg)',
                  color:
                    visionResult.threat_level === 'danger'
                      ? 'var(--danger)'
                      : visionResult.threat_level === 'degraded' || visionResult.threat_level === 'caution'
                        ? 'var(--warn)'
                        : 'var(--safest)',
                }}
              >
                {visionResult.threat_level}
              </span>
              <span style={{ color: 'var(--ink-muted)' }}>
                {visionResult.detections.length} objs · {visionResult.latency_ms} ms
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              {visionResult.advisory}
            </p>
            <p className="text-[11px] tabular-nums" style={{ color: 'var(--ink-muted)' }}>
              Luma {visionResult.quality.mean_luma} · Glare {Math.round(visionResult.quality.glare_ratio * 100)}% · Blur var {visionResult.quality.blur_variance}
            </p>
          </div>
        )}
      </section>

      {/* Scenario simulator for easy testing */}
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
          Try a walking scenario
        </h3>
        <div className="space-y-2">
          {SCENARIOS.map((s) => {
            const active = s.id === selectedId;
            const Icon =
              s.id === 'transit'
                ? Bus
                : s.id === 'flyover_drift'
                  ? MapPinOff
                  : s.id === 'pocket'
                    ? Eye
                    : s.id === 'dark_crossing'
                      ? BellRing
                      : Smartphone;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(s.id)}
                className="ww-transition ww-press flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left text-sm font-medium"
                style={{
                  background: active ? 'var(--surface-muted)' : 'var(--surface)',
                  border: `1px solid ${active ? 'var(--ink)' : 'var(--border)'}`,
                  color: 'var(--ink)',
                }}
              >
                <Icon className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-secondary)' }} aria-hidden="true" />
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
