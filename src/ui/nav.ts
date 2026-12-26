import {preserveFocusedInteractableDuringNavigation} from '@wearables-ui-toolkit/mrbd';
import {useSyncExternalStore} from 'react';

/** Every screen is a browser history entry, because Back on the glasses is history.back(). */

export type Screen =
  | {name: 'setup'}
  | {name: 'table'}
  | {name: 'say'}
  | {name: 'settings'}
  | {name: 'card'}
  | {name: 'line'; id: string | null}
  | {name: 'review'};

interface Entry {
  screen: Screen;
  depth: number;
}

const FIRST: Entry = {screen: {name: 'setup'}, depth: 0};
const read = (state: unknown): Entry => {
  const entry = (state as {tileCoach?: Entry} | null)?.tileCoach;
  return entry && typeof entry.depth === 'number' ? entry : FIRST;
};

let now = FIRST;
const listeners = new Set<() => void>();
/** The control that opened each deeper screen, so Back can return to it. */
const openers: string[] = [];

// A fresh launch always starts at setup, which offers the hand in progress.
if (typeof window !== 'undefined') {
  history.replaceState(null, '');
  window.addEventListener('popstate', event => {
    preserveFocusedInteractableDuringNavigation();
    now = read(event.state);
    listeners.forEach(listener => listener());
  });
}

/** `returnTo` names the control to focus on coming back, when it is not the one that opened the screen. */
export function open(screen: Screen, returnTo?: string): void {
  openers[now.depth] = returnTo ?? document.activeElement?.getAttribute('data-key') ?? '';
  preserveFocusedInteractableDuringNavigation();
  now = {screen, depth: now.depth + 1};
  history.pushState({tileCoach: now}, '');
  listeners.forEach(listener => listener());
}

/** Leaves this screen. Without `toOpener` the screen below chooses its own focus, because things have moved on. */
export function back(toOpener = true): void {
  if (!toOpener && now.depth > 0) openers[now.depth - 1] = '';
  history.back();
}

/** The control to focus when this screen appears, if we came back to it. */
export function returnTarget(): string | null {
  const key = openers[now.depth] ?? '';
  openers.length = Math.min(openers.length, now.depth);
  return key || null;
}

export function useScreen(): Entry {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => now);
}
