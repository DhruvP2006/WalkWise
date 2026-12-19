import { registerPlugin, Capacitor } from '@capacitor/core';
import type { HazardPin, RouteCrossing } from '../types';

interface WalkWiseSafetyNative {
  startGuard(opts: { crossingsJson: string; hazardsJson: string; nightMode: boolean }): Promise<{ running: boolean }>;
  updateWatchlist(opts: { crossingsJson: string; hazardsJson: string; nightMode: boolean }): Promise<void>;
  stopGuard(): Promise<{ running: boolean }>;
  triggerSosAlert(opts: { title: string; body: string }): Promise<void>;
  setTorchBeacon(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
  consumePendingSharedPin(): Promise<{ hasPin: boolean; lat?: number; lon?: number; label?: string }>;
}

const nativePlugin = registerPlugin<WalkWiseSafetyNative>('WalkWiseSafety');

export const isAndroidNative = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export async function startNativeGuard(
  crossings: RouteCrossing[],
  hazards: HazardPin[],
  nightMode: boolean,
): Promise<boolean> {
  if (!isAndroidNative()) return false;
  const res = await nativePlugin.startGuard({
    crossingsJson: JSON.stringify(crossings),
    hazardsJson: JSON.stringify(hazards),
    nightMode,
  });
  return res.running;
}

export async function syncNativeWatchlist(
  crossings: RouteCrossing[],
  hazards: HazardPin[],
  nightMode: boolean,
): Promise<void> {
  if (!isAndroidNative()) return;
  await nativePlugin.updateWatchlist({
    crossingsJson: JSON.stringify(crossings),
    hazardsJson: JSON.stringify(hazards),
    nightMode,
  });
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
