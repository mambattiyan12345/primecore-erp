"use client";

/**
 * Progressive-enhancement helpers for W3C Keyboard Lock API (`navigator.keyboard.lock`)
 * and standalone PWA detection so TallyPrime's `Ctrl+N` shortcut routes directly to
 * PrimeCore's inline Calculator instead of opening a new browser window.
 */

export interface NavigatorKeyboardLike {
  lock?: (keyCodes?: string[]) => Promise<void>;
  unlock?: () => void;
}

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt: () => Promise<void>;
}

function getKeyboardApi(): NavigatorKeyboardLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { keyboard?: NavigatorKeyboardLike };
  return nav.keyboard ?? null;
}

export function isKeyboardLockSupported(): boolean {
  const kb = getKeyboardApi();
  return Boolean(kb && typeof kb.lock === "function");
}

export function isStandalonePwaMode(): boolean {
  if (typeof window === "undefined") return false;
  const mediaMatch =
    typeof window.matchMedia === "function" &&
    (window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches);
  const iosStandalone = Boolean(
    (navigator as Navigator & { standalone?: boolean }).standalone
  );
  return mediaMatch || iosStandalone;
}

export function isFullscreenActive(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.fullscreenElement);
}

/**
 * Locks physical `KeyN` via W3C Keyboard Lock API when supported (Chromium Fullscreen).
 * Returns `true` when the browser accepted the lock so `Ctrl+N` reaches JavaScript
 * instead of spawning a new browser window.
 */
export async function acquireCtrlNKeyboardLock(): Promise<boolean> {
  const kb = getKeyboardApi();
  if (!kb || typeof kb.lock !== "function") return false;
  try {
    await kb.lock(["KeyN"]);
    return true;
  } catch {
    return false;
  }
}

export function releaseKeyboardLock(): void {
  const kb = getKeyboardApi();
  if (!kb || typeof kb.unlock !== "function") return;
  try {
    kb.unlock();
  } catch {
    // ignore unlock failures
  }
}

export async function toggleCtrlNFullscreenMode(): Promise<{
  fullscreen: boolean;
  locked: boolean;
}> {
  if (typeof document === "undefined") {
    return { fullscreen: false, locked: false };
  }
  if (document.fullscreenElement) {
    releaseKeyboardLock();
    try {
      await document.exitFullscreen();
    } catch {
      // ignore exit errors
    }
    return { fullscreen: false, locked: false };
  }
  try {
    await document.documentElement.requestFullscreen();
    const locked = await acquireCtrlNKeyboardLock();
    return { fullscreen: true, locked };
  } catch {
    return { fullscreen: false, locked: false };
  }
}
