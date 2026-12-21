"use client";

import { useEffect, useRef } from "react";

interface EscapeEntry {
  id: number;
  priority: number;
  handler: () => void;
}

const stack: EscapeEntry[] = [];
let nextId = 1;
let listenerAttached = false;

function handleGlobalKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || stack.length === 0) {
    return;
  }

  // Pick the highest-priority entry; break ties by LIFO (most recently pushed)
  let topIndex = stack.length - 1;
  for (let i = stack.length - 2; i >= 0; i -= 1) {
    if (stack[i].priority > stack[topIndex].priority) {
      topIndex = i;
    }
  }

  const target = stack[topIndex];
  if (!target) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  target.handler();
}

function syncListener() {
  if (typeof window === "undefined") return;
  if (stack.length > 0 && !listenerAttached) {
    window.addEventListener("keydown", handleGlobalKeyDown, true);
    listenerAttached = true;
  } else if (stack.length === 0 && listenerAttached) {
    window.removeEventListener("keydown", handleGlobalKeyDown, true);
    listenerAttached = false;
  }
}

/**
 * Registers a dismiss callback onto the global LIFO Escape stack.
 * Higher `priority` overlays (e.g. z-50 modals = 50, nested Alt+C = 60) always
 * dismiss before lower `priority` overlays (e.g. z-40 drawers = 40).
 * Returns an idempotent unregister cleanup function.
 */
export function pushEscapeHandler(handler: () => void, priority = 50): () => void {
  const id = nextId++;
  stack.push({ id, priority, handler });
  syncListener();

  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const idx = stack.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      stack.splice(idx, 1);
    }
    syncListener();
  };
}

/**
 * Returns current number of active Escape handlers (useful for diagnostics/tests).
 */
export function getEscapeStackDepth(): number {
  return stack.length;
}

/**
 * React hook that keeps a modal, drawer, or command palette registered on the
 * global LIFO Escape stack while `active` is true.
 */
export function useEscapeStack(active: boolean, onDismiss: () => void, priority = 50): void {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!active) return;
    return pushEscapeHandler(() => dismissRef.current(), priority);
  }, [active, priority]);
}
