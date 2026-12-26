import {useSyncExternalStore} from 'react';
import type {CardLine} from '../engine/american.ts';
import {adviseClaim, advise, feedback, type Feedback} from '../engine/coach.ts';
import {newPractice, play, step, withMinimum, type Practice} from '../engine/practice.ts';
import {act, newTable, type Action, type TableState} from '../engine/table.ts';
import type {HouseRules, RuleSet, Wind} from '../engine/types.ts';

/** Everything the app remembers, saved on this device after every change. */

export type Help = 'full' | 'hint' | 'check';

export interface Settings {
  rules: RuleSet;
  help: Help;
  seat: Wind;
  round: Wind;
  mode: 'live' | 'practice';
  /** How my tiles get in at a real table. The camera is the default; by hand always works too. */
  tiles: 'camera' | 'hand';
  minFaan: number;
  redFives: boolean;
}

export interface Card {
  year: number;
  lines: CardLine[];
}

export interface Data {
  settings: Settings;
  card: Card;
  live: {now: TableState; past: TableState[]} | null;
  practice: Practice | null;
  /** Why the last action was refused. */
  message: string;
  /** What the coach said about my last discard. */
  note: Feedback | null;
}

const KEY = 'tile-coach.v1';
const UNDO_STEPS = 40;

const FIRST: Data = {
  settings: {rules: 'hk', help: 'full', seat: 0, round: 0, mode: 'live', tiles: 'camera', minFaan: 3, redFives: true},
  card: {year: new Date().getFullYear(), lines: []},
  live: null,
  practice: null,
  message: '',
  note: null,
};

/** Practice needs hands to play for, so an empty card borrows the made-up samples. */
export const playableCard = (card: Card) => (card.lines.length > 0 ? card.lines : SAMPLE_LINES);

/** Invented practice hands. They come from no printed card and use number families such cards do not use. */
export const SAMPLE_LINES: CardLine[] = [
  {id: 's1', text: 'FF 111a 4444a 77b DDDb', slide: false, concealed: false, value: 25},
  {id: 's2', text: '222a 55a 8888b 000 EE', slide: false, concealed: false, value: 25},
  {id: 's3', text: '1111a 66b 888c RRR GG', slide: false, concealed: false, value: 30},
  {id: 's4', text: 'FF 22a 555a 8888a DDDa', slide: true, concealed: false, value: 30},
  {id: 's5', text: '222a 55a 7777a DDDb EE', slide: false, concealed: false, value: 35},
  {id: 's6', text: 'SSS 333a 8888b NN FF', slide: false, concealed: false, value: 25},
  {id: 's7', text: '111a 444b 777c WWW FF', slide: false, concealed: false, value: 30},
  {id: 's8', text: '147a 258b 168c NN EE 0', slide: false, concealed: true, value: 60},
];

function load(): Data {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Data> | null;
    if (!saved) return FIRST;
    const data: Data = {...FIRST, ...saved, settings: {...FIRST.settings, ...saved.settings}, message: ''};
    // The card is saved once; every table shares it.
    const withCard = (card: readonly CardLine[]) => (table: TableState): TableState => ({...table, card});
    if (data.live) data.live = {now: withCard(data.card.lines)(data.live.now), past: data.live.past.map(withCard(data.card.lines))};
    if (data.practice) {
      const own = withCard(playableCard(data.card));
      data.practice = {
        ...data.practice, table: own(data.practice.table), bots: data.practice.bots.map(own),
        decisions: data.practice.decisions.map(entry => ({...entry, table: own(entry.table)})),
      };
    }
    return data;
  } catch {
    return FIRST;
  }
}

let saving = 0;
/** Saves once the screen has been drawn, so that a suggestion never waits for storage. */
function saveSoon() {
  window.clearTimeout(saving);
  saving = window.setTimeout(save, 250);
}

function save() {
  window.clearTimeout(saving);
  try {
    const leaveOutCard = function leaveOut(this: unknown, key: string, value: unknown) {
      return key === 'card' && Array.isArray(value) ? undefined : value;
    };
    localStorage.setItem(KEY, JSON.stringify(data, leaveOutCard));
  } catch {
    // Storage full or blocked: the app keeps working without remembering.
  }
}

let data = load();
// The glasses may close the page at any moment.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
}
const listeners = new Set<() => void>();

export function update(change: (now: Data) => Partial<Data>): void {
  data = {...data, ...change(data)};
  saveSoon();
  listeners.forEach(listener => listener());
}

export const current = () => data;

export function useData(): Data {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, current);
}

export const houseOf = ({rules, seat, round, minFaan, redFives}: Settings): HouseRules => ({rules, seat, round, minFaan, redFives});

/** The table on screen: the live hand or my side of the practice table. */
export function tableNow(from: Data = data): TableState | null {
  return from.settings.mode === 'practice' ? from.practice?.table ?? null : from.live?.now ?? null;
}

export function isPlaying(from: Data = data): boolean {
  const table = tableNow(from);
  return table !== null && table.phase !== 'over' && (table.phase !== 'deal' || table.hand.concealed.length > 0);
}

/** The rules on the settings row are not those of the hand in progress: play begins with a new hand. */
export function needsNewHand(from: Data = data): boolean {
  return isPlaying(from) && tableNow(from)!.house.rules !== from.settings.rules;
}

/** Back from the settings without starting a new hand: the hand in progress keeps its rules. */
export function keepRules(): void {
  if (needsNewHand()) changeSettings({rules: tableNow()!.house.rules});
}

export function startHand(): void {
  update(({settings, card, live}) => {
    const house = houseOf(settings);
    return settings.mode === 'practice'
      ? {practice: newPractice(house, playableCard(card), Math.floor(Math.random() * 2 ** 31)), message: '', note: null}
      // Undo brings the last hand back, in case the pinch was a slip.
      : {live: {now: newTable(house, card.lines), past: live && live.now.hand.concealed.length > 0 ? [live.now] : []}, message: '', note: null};
  });
}

/** Says why something was not done. */
export function refuse(message: string): false {
  update(() => ({message}));
  return false;
}

/** What was refused is old news once the wearer moves on. */
export function clearMessage(): void {
  if (data.message) update(() => ({message: ''}));
}

/** Does what the wearer entered. */
export function perform(action: Action): boolean {
  const table = tableNow();
  if (!table) return false;
  const note = action.do === 'discard' && table.phase === 'turn' ? feedback(table, advise(table), action.tile) : null;
  if (data.settings.mode === 'practice') {
    try {
      const practice = play(data.practice!, action);
      update(() => ({practice, message: '', ...(note ? {note} : {})}));
      return true;
    } catch (error) {
      return refuse(error instanceof Error ? error.message : 'Not now');
    }
  }
  const result = act(table, action, true);
  if (!result.ok) return refuse(result.message);
  update(({live}) => ({
    // Moving the marker along the seats is no step of the game.
    live: {now: result.state, past: action.do === 'who' ? live!.past : [...live!.past, live!.now].slice(-UNDO_STEPS)}, message: '',
    note: note ?? (action.do === 'draw' ? null : data.note),
  }));
  return true;
}

/** Does what the camera saw. All of it is one step for Undo, and what the engine refuses is left out. */
export function follow(actions: readonly Action[]): void {
  const before = data.live?.now;
  if (!before || data.settings.mode !== 'live') return;
  let table = before;
  let note = data.note;
  for (const action of actions) {
    if (action.do === 'discard' && table.phase === 'turn') note = feedback(table, advise(table), action.tile);
    if (action.do === 'draw') note = null;
    const result = act(table, action);
    if (result.ok) table = result.state;
  }
  if (table === before) return;
  update(({live}) => ({live: {now: table, past: [...live!.past, before].slice(-UNDO_STEPS)}, message: '', note}));
}

export const usesCamera = (from: Data = data): boolean => from.settings.mode === 'live' && from.settings.tiles === 'camera';

export function undo(): void {
  update(({live, settings}) => {
    const before = live?.past[live.past.length - 1];
    if (!before) return {message: 'Nothing to undo'};
    // The hand before this one may have had other winds or rules.
    return {live: {now: before, past: live!.past.slice(0, -1)}, settings: {...settings, ...before.house}, message: '', note: null};
  });
}

/** Lets the computer players go on. */
export function advancePractice(): void {
  update(({practice}) => (practice ? {practice: step(practice)} : {}));
}

/**
 * Changes a setting. Winds and minimum also apply to the hand in progress, in practice only the minimum.
 * Other rules need a new hand, so the old one stays until the wearer starts it.
 */
export function changeSettings(change: Partial<Settings>): void {
  update(({settings, live, practice}) => {
    const next = {...settings, ...change};
    if (next.mode === 'practice') {
      return {settings: next, practice: practice && practice.table.house.rules === next.rules ? withMinimum(practice, next.minFaan) : practice};
    }
    const under = (table: TableState): TableState => {
      const result = act(table, {do: 'settings', house: houseOf(next)});
      return result.ok ? result.state : table;
    };
    return {settings: next, live: live && {now: under(live.now), past: live.past.map(under)}};
  });
}

export function changeCard(change: (card: Card) => Card): void {
  update(({card, live}) => {
    const next = change(card);
    return {card: next, live: live && {now: {...live.now, card: next.lines}, past: live.past.map(past => ({...past, card: next.lines}))}};
  });
}

export {advise, adviseClaim};
