import {Button, ButtonRail, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import type {KeyboardEvent} from 'react';
import {windName} from '../engine/tiles.ts';
import type {Wind} from '../engine/types.ts';
import {forgetHand, startCamera} from './camera.ts';
import {back, open} from './nav.ts';
import {Choice, Line, Screen, useStartFocus} from './parts.tsx';
import {changeSettings, isPlaying, needsNewHand, startHand, tableNow, usesCamera, useData, type Settings} from './store.ts';

interface Row {
  id: string;
  name: string;
  value: string;
  /** Swipe left or right. */
  turn: (step: 1 | -1) => void;
  /** Pinch, when it does something other than start. */
  press?: () => void;
}

const cycle = <T,>(list: readonly T[], value: T, step: number): T =>
  list[(Math.max(0, list.indexOf(value)) + step + list.length) % list.length]!;

const RULES = {hk: 'Hong Kong', riichi: 'Riichi', american: 'American'} as const;
const HELP = {full: 'Full: best move', hint: 'Hint: a nudge', check: 'Check: after I discard'} as const;
/** Where tiles come from is one choice for the wearer, though it is two settings. */
const MODES = {camera: 'Camera reads tiles', hand: 'I enter tiles', practice: 'Practice'} as const;
type PlayMode = keyof typeof MODES;
const playMode = ({mode, tiles}: Settings): PlayMode => (mode === 'practice' ? 'practice' : tiles);
const fromPlayMode = (mode: PlayMode): Partial<Settings> => (mode === 'practice' ? {mode} : {mode: 'live', tiles: mode});
const WINDS: Wind[] = [0, 1, 2, 3];

/** Setup, and the same screen as Settings while a hand is on. */
export function Setup({midHand}: {midHand: boolean}) {
  const data = useData();
  const {settings, card} = data;
  const playing = isPlaying(data);
  const set = (change: Partial<Settings>) => changeSettings(change);
  const keysOf = <T extends string>(names: Record<T, string>) => Object.keys(names) as T[];

  const rows: Row[] = [
    {id: 'rules', name: 'Rules', value: RULES[settings.rules], turn: step => set({rules: cycle(keysOf(RULES), settings.rules, step)})},
    {id: 'help', name: 'Help', value: HELP[settings.help], turn: step => set({help: cycle(keysOf(HELP), settings.help, step)})},
    {id: 'seat', name: 'My seat', value: windName(settings.seat), turn: step => set({seat: cycle(WINDS, settings.seat, step)})},
  ];
  if (settings.rules !== 'american') {
    rows.push({id: 'round', name: 'Round wind', value: windName(settings.round), turn: step => set({round: cycle(WINDS, settings.round, step)})});
  }
  rows.push({id: 'mode', name: 'Play', value: MODES[playMode(settings)], turn: step => set(fromPlayMode(cycle(keysOf(MODES), playMode(settings), step)))});
  if (settings.rules === 'hk') {
    rows.push({id: 'min', name: 'Minimum', value: `${settings.minFaan} faan`, turn: step => set({minFaan: cycle([0, 1, 2, 3, 4, 5], settings.minFaan, step)})});
  } else if (settings.rules === 'riichi') {
    rows.push({id: 'red', name: 'Red fives', value: settings.redFives ? 'On' : 'Off', turn: () => set({redFives: !settings.redFives})});
  } else {
    rows.push({
      id: 'card', name: 'My card', value: card.lines.length === 0 ? 'Add your hands' : `${card.lines.length} hands · ${card.year}`,
      turn: () => undefined, press: () => open({name: 'card'}),
    });
  }

  // The pinch that begins play is also the one that starts the camera; the line below the rows says so.
  const camera = usesCamera(data);
  const newRules = needsNewHand(data);
  const begin = (fresh: boolean) => {
    if (fresh || !playing || newRules) {
      startHand();
      forgetHand();
    }
    if (camera) startCamera();
    if (midHand) back();
    else open({name: 'table'});
  };
  const start = () => begin(false);
  const fresh = () => begin(true);
  const what = playing && !newRules ? 'go back' : 'start';
  // In practice the seats are taken, so other winds wait for the next hand.
  const practised = settings.mode === 'practice' && playing && !newRules ? tableNow(data)!.house : null;
  const later = practised !== null && (practised.seat !== settings.seat || practised.round !== settings.round || practised.redFives !== settings.redFives);
  useStartFocus('row-rules', 'setup');

  const onKey = (row: Row) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    row.turn(event.key === 'ArrowRight' ? 1 : -1);
  };

  return (
    <Screen name={midHand ? 'settings' : 'setup'} title={midHand ? 'Settings' : 'Tile Coach'}>
      <div className="tc-rows">
        {rows.map(row => (
          <Choice
            key={row.id} k={`row-${row.id}`} className="tc-row" onPick={row.press ?? start} onKeyDown={onKey(row)}
            label={`${row.name}: ${row.value}. ${row.press ? 'Pinch to open' : 'Swipe left or right to change, pinch to start'}`}>
            <TextView as="span" textStyle={TextStyle.LABEL} className="tc-row-name">{row.name}</TextView>
            <TextView as="span" textStyle={TextStyle.LABEL_EMPHASIZED} className="tc-row-value">
              {!row.press && <span className="tc-arrow" aria-hidden="true">‹</span>}{row.value}{!row.press && <span className="tc-arrow" aria-hidden="true">›</span>}
            </TextView>
          </Choice>
        ))}
      </div>
      <div className="tc-foot">
        {newRules && <Line tone="warn" size="small">Pinch: new hand. Swipe back: keep yours.</Line>}
        {later && <Line tone="warn" size="small">This counts from the next hand.</Line>}
        <Line tone="quiet" size="small">{camera ? `Pinch to ${what} and turn on the camera.` : `Swipe to change. Pinch to ${what}.`}</Line>
        {camera && !newRules && <Line tone="quiet" size="small">It reads tiles. No picture is kept or sent.</Line>}
        {playing && (
          <ButtonRail>
            <Button title="New hand" alwaysShowText data-key="new-hand" onClick={fresh} />
          </ButtonRail>
        )}
      </div>
    </Screen>
  );
}
