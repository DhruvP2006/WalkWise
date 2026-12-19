import { useEffect, useState } from 'react';
import { BellRing, Bus, Eye, MapPinOff, Smartphone, SunMedium, Volume2 } from 'lucide-react';

interface GuardPanelProps {
  nightMode: boolean;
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

export function GuardPanel({ nightMode, onStartBeacon }: GuardPanelProps) {
  const [selectedId, setSelectedId] = useState<ScenarioId>('distracted');
  const [liveSensorsOn, setLiveSensorsOn] = useState(false);
  const [livePitch, setLivePitch] = useState<number | null>(null);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);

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

  const fireHapticAndVoice = () => {
    let didVibrate = false;
    if ('vibrate' in navigator) {
      didVibrate = navigator.vibrate([80, 60, 80, 60, 160]);
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const msg = new SpeechSynthesisUtterance(
        result.tone === 'danger'
          ? 'Crossing ahead. Please look up.'
          : result.tone === 'warn'
            ? 'Low GPS accuracy. Stay alert.'
            : 'WalkWise guard active.',
      );
      msg.rate = 1.05;
      window.speechSynthesis.speak(msg);
    }
    setLastFeedback(
      didVibrate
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

      {/* Primary actions */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={fireHapticAndVoice}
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

      {lastFeedback && (
        <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          {lastFeedback}
        </p>
      )}

      {/* Optional real phone pitch sensor toggle */}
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
            color: liveSensorsOn ? '#ffffff' : 'var(--ink)',
          }}
        >
          {liveSensorsOn ? 'On' : 'Off'}
        </button>
      </div>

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
