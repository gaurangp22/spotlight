import { createContext, useContext } from 'react';
import { Keyboard, Platform } from 'react-native';

export type Measurable = { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void };
export type Scroller = Measurable & {
  scrollTo?: (options: { y: number; animated?: boolean }) => void;
  scrollToOffset?: (options: { offset: number; animated?: boolean }) => void;
};

/** Lets a focused field ask the screen around it to scroll it into view above the keyboard. */
export const RevealContext = createContext<(field: Measurable | null) => void>(() => {});
export const useReveal = () => useContext(RevealContext);

export type RevealController = {
  reveal: (field: Measurable | null) => void;
  cancel: () => void;
};

/**
 * Builds a cancellable reveal controller for a screen. Cancels any prior listener/timer when switching
 * fields or unmounting, avoids double-scrolling when keyboardWillShow/DidShow fires, and handles
 * already-open keyboards immediately via `Keyboard.isVisible()`.
 */
export function createRevealController(scroller: () => Scroller | null, offset: () => number, margin = 32): RevealController {
  let activeSub: { remove: () => void } | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let version = 0;

  const cancel = () => {
    version++;
    if (activeSub) { activeSub.remove(); activeSub = null; }
    if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  };

  const reveal = (field: Measurable | null) => {
    cancel();
    if (!field || Platform.OS === 'web') return;
    const token = version;
    const run = () => {
      if (token !== version) return;
      const view = scroller();
      if (!view || typeof view.measureInWindow !== 'function') return;
      field.measureInWindow((_fx, fy, _fw, fh) => {
        if (token !== version) return;
        view.measureInWindow((_sx, sy, _sw, sh) => {
          if (token !== version || sh <= 0) return;
          const top = sy + margin, bottom = sy + sh - margin;
          let nextY: number | null = null;
          if (fy + fh > bottom) nextY = offset() + (fy + fh - bottom);
          else if (fy < top) nextY = Math.max(0, offset() - (top - fy));
          if (nextY === null) return;
          if (typeof view.scrollTo === 'function') view.scrollTo({ y: nextY, animated: true });
          else if (typeof view.scrollToOffset === 'function') view.scrollToOffset({ offset: nextY, animated: true });
        });
      });
    };

    // If the keyboard is already visible (moving between fields), reveal once shortly after focus settles.
    if (typeof Keyboard.isVisible === 'function' && Keyboard.isVisible()) {
      settleTimer = setTimeout(() => { settleTimer = null; run(); }, 60);
      return;
    }

    const eventName = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    activeSub = Keyboard.addListener(eventName, () => {
      if (token !== version) return;
      if (activeSub) { activeSub.remove(); activeSub = null; }
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      settleTimer = setTimeout(() => { settleTimer = null; run(); }, Platform.OS === 'ios' ? 280 : 60);
    });
    // Fallback in case the keyboard was already open or a third-party IME delays/omits the event.
    fallbackTimer = setTimeout(() => {
      if (token !== version) return;
      if (activeSub) { activeSub.remove(); activeSub = null; }
      fallbackTimer = null;
      run();
    }, Platform.OS === 'ios' ? 500 : 800);
  };

  return { reveal, cancel };
}

/** Backwards-compatible wrapper for callers expecting a bare reveal callback. */
export function makeReveal(scroller: () => Scroller | null, offset: () => number, margin = 32) {
  return createRevealController(scroller, offset, margin).reveal;
}
