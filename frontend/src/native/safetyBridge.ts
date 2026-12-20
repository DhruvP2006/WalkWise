import { registerPlugin, Capacitor } from '@capacitor/core';
import type { HazardPin, RouteCrossing } from '../types';

export type AlertLang = 'en' | 'hi' | 'mr';

interface WalkWiseSafetyNative {
  startGuard(opts: { crossingsJson: string; hazardsJson: string; nightMode: boolean; riderMode?: boolean; lang?: AlertLang }): Promise<{ running: boolean }>;
  updateWatchlist(opts: { crossingsJson: string; hazardsJson: string; nightMode: boolean; riderMode?: boolean; lang?: AlertLang }): Promise<void>;
  stopGuard(): Promise<{ running: boolean }>;
  triggerSosAlert(opts: { title: string; body: string }): Promise<void>;
  cancelSos(): Promise<void>;
  setTorchBeacon(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
  openBatterySettings(): Promise<void>;
  analyzeVisionFrame(opts: { imageBase64: string; conf?: number }): Promise<Record<string, unknown>>;
  consumePendingSharedPin(): Promise<{ hasPin: boolean; lat?: number; lon?: number; label?: string }>;
}

const nativePlugin = registerPlugin<WalkWiseSafetyNative>('WalkWiseSafety');

export const isAndroidNative = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export async function startNativeGuard(
  crossings: RouteCrossing[],
  hazards: HazardPin[],
  nightMode: boolean,
  riderMode = false,
  lang: AlertLang = 'en',
): Promise<boolean> {
  if (!isAndroidNative()) return false;
  const res = await nativePlugin.startGuard({
    crossingsJson: JSON.stringify(crossings),
    hazardsJson: JSON.stringify(hazards),
    nightMode,
    riderMode,
    lang,
  });
  return res.running;
}

export async function syncNativeWatchlist(
  crossings: RouteCrossing[],
  hazards: HazardPin[],
  nightMode: boolean,
  riderMode = false,
  lang: AlertLang = 'en',
): Promise<void> {
  if (!isAndroidNative()) return;
  await nativePlugin.updateWatchlist({
    crossingsJson: JSON.stringify(crossings),
    hazardsJson: JSON.stringify(hazards),
    nightMode,
    riderMode,
    lang,
  });
}

export async function cancelNativeSos(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await nativePlugin.cancelSos();
  } catch {
    return;
  }
}

export async function analyzeNativeVision<T>(file: File, conf = 0.3): Promise<T> {
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read camera frame.'));
    reader.readAsDataURL(file);
  });
  return (await nativePlugin.analyzeVisionFrame({ imageBase64: base64, conf })) as T;
}

export async function openNativeBatterySettings(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    await nativePlugin.openBatterySettings();
    return true;
  } catch {
    return false;
  }
}

export async function stopNativeGuard(): Promise<void> {
  if (!isAndroidNative()) return;
  await nativePlugin.stopGuard();
}

export async function triggerNativeAlert(title: string, body: string): Promise<boolean> {
  if (!isAndroidNative()) return false;
  await nativePlugin.triggerSosAlert({ title, body });
  return true;
}

export async function setNativeTorch(enabled: boolean): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const res = await nativePlugin.setTorchBeacon({ enabled });
    return res.enabled;
  } catch {
    return false;
  }
}

export async function consumePendingSharedPin(): Promise<{ lat: number; lon: number; label: string } | null> {
  if (!isAndroidNative()) return null;
  try {
    const res = await nativePlugin.consumePendingSharedPin();
    if (res.hasPin && typeof res.lat === 'number' && typeof res.lon === 'number') {
      return { lat: res.lat, lon: res.lon, label: res.label ?? 'Shared location' };
    }
  } catch {
    // ignore
  }
  return null;
}
