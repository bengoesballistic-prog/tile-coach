import type {Advice, Swap} from '../engine/coach.ts';
import {canRiichi, kongOptions, lastDiscard, openClaims, swapOptions, type Action, type ClaimType, type TableState} from '../engine/table.ts';
import {isBonus, kindOf, rankOf, shortName, suitOf} from '../engine/tiles.ts';
import type {Kind, Rel, Tile} from '../engine/types.ts';
import {back, open} from './nav.ts';
import type {HandTile} from './parts.tsx';
import {advise, startHand, type Help} from './store.ts';

/** What the pad and the buttons do right now. */

/** The pad starts on the middle tile, so every tile is a few swipes away. */
export const CENTRE = 'pad-13';

export type Mode =
  | {name: 'play'}
  | {name: 'fix'; tile: Tile | null}
  | {name: 'dora'}
  | {name: 'open'; type: ClaimType}
  /** Somebody took the last discard; American rules ask who first, because the ways to do it are many. */
  | {name: 'called'; seat: Rel | null}
  /** Another player shows a kong of their own: who, then which tile. */
  | {name: 'theirKong'; seat: Rel | null}
  /** Changes a tile somebody threw, by its place among the discards. */
  | {name: 'mend'; at: number}
  | {name: 'riichi'}
  /** The camera is on, but I want to enter something myself. */
  | {name: 'byHand'};

/** What the camera means for the buttons: not used, wanted but off, or on. */
export type CameraUse = 'none' | 'off' | 'on';

export const PLAY: Mode = {name: 'play'};

/** Lowest tiles of the runs this tile can be in. */
export const runsWith = (kind: Kind): Kind[] => (suitOf(kind) > 2 ? [] : [kind - 2, kind - 1, kind].filter(
  low => low >= 0 && suitOf(low) === suitOf(kind) && rankOf(low) <= 7));

/** A concealed kong of another player, or the fourth tile on a pung they show. */
export function theirKong(table: TableState, seat: Rel, tile: Tile): Action {
  const kind = kindOf(tile);
  const pung = table.others[seat]!.melds.find(meld => meld.type === 'pung' && kindOf(meld.tiles[0]!) === kind);
  const tiles = [kind, kind, kind, kind];
  return {do: 'shown', seat, meld: pung ? {...pung, type: 'kong', tiles} : {type: 'ckong', tiles}};
}

const swapKey = ({seat, meld}: Swap) => `swap-${seat}-${meld}`;

export interface Command {
  key: string;
  title: string;
  run: () => void;
}

/** The control that should have focus when a phase begins. */
export function startKey(
  table: TableState, mode: Mode, help: Help, advice: Advice | null, drawnKey: string | null, tiles: HandTile[], take: boolean, camera: CameraUse,
): string {
  const lastTile = tiles[tiles.length - 1]?.key ?? CENTRE;
  if (mode.name === 'fix') return mode.tile === null ? lastTile : CENTRE;
  if (mode.name === 'mend' || (mode.name === 'theirKong' && mode.seat !== null)) return CENTRE;
  if (mode.name === 'open' || mode.name === 'called' || mode.name === 'riichi' || mode.name === 'theirKong') return 'pick-0';
  const entering = table.phase === 'dora' || table.phase === 'wait' || table.phase === 'deal';
  if (entering && mode.name === 'play' && camera === 'off') return 'camera-on';
  // Nothing needs pressing while the camera follows, so a stray pinch should only open the pad.
  if (entering && mode.name === 'play' && camera === 'on') return 'by-hand';
  if (mode.name === 'dora' || table.phase === 'dora' || table.phase === 'wait') return CENTRE;
  if (table.phase === 'deal') return 'pad-0';
  if (table.phase === 'claim') return take ? 'claim-best' : 'pass';
  if (table.phase === 'over') return 'next';
  if (advice?.win?.score.ok) return 'win';
  if (help === 'full' && advice?.swap) return swapKey(advice.swap);
  return help === 'full' && advice?.best ? 'suggested' : drawnKey ?? lastTile;
}

/** Only what is legal now. */
export function commandsFor(props: {
  table: TableState; mode: Mode; practice: boolean; camera: CameraUse; act: (action: Action) => boolean; setMode: (mode: Mode) => void;
  onUndo: () => void; onCamera: (on: boolean) => void; onByHand: () => void;
}): Command[] {
  const {table, mode, camera, onCamera, onByHand} = props;
  const rest = gameCommands(props);
  if (mode.name !== 'play' || camera === 'none') return rest;
  const {phase} = table;
  if (camera === 'off') {
    const start: Command = {key: 'camera-on', title: 'Start camera', run: () => onCamera(true)};
    if (phase === 'over') return [...rest, start];
    // On my turn what I may declare comes first.
    const at = phase === 'turn' ? rest.findIndex(({key}) => key === 'undo') : 0;
    return [...rest.slice(0, at), start, ...rest.slice(at)];
  }
  const stop: Command = {key: 'camera-off', title: 'Stop camera', run: () => onCamera(false)};
  if (phase === 'deal' || phase === 'dora' || phase === 'wait') {
    // The camera enters what is thrown and taken, so those buttons wait behind "By hand".
    const own = rest.filter(({key}) => !['pung', 'chow', 'kong', 'quint', 'called', 'their-kong'].includes(key));
    return [{key: 'by-hand', title: 'By hand', run: onByHand}, stop, ...own];
  }
  const undoAt = rest.findIndex(({key}) => key === 'fix' || key === 'undo');
  return [...rest.slice(0, undoAt + 2), stop, ...rest.slice(undoAt + 2)];
}

function gameCommands({table, mode, practice, camera, act, setMode, onUndo}: {
  table: TableState; mode: Mode; practice: boolean; camera: CameraUse; act: (action: Action) => boolean; setMode: (mode: Mode) => void; onUndo: () => void;
}): Command[] {
  const {phase, house} = table;
  const undoCommand: Command = {key: 'undo', title: 'Undo', run: onUndo};
  // Leaving this screen stops the camera, so coming back starts at its button.
  const returnTo = camera === 'none' ? undefined : 'camera-on';
  const settings: Command = {key: 'settings', title: 'Settings', run: () => open({name: 'settings'}, returnTo)};
  const fix: Command = {key: 'fix', title: 'Fix', run: () => setMode({name: 'fix', tile: null})};
  const say: Command = {key: 'say', title: 'Say it', run: () => open({name: 'say'}, returnTo)};
  if (mode.name === 'fix') {
    const {tile} = mode;
    return [
      ...(tile !== null && (phase === 'deal' || isBonus(tile)) ? [{key: 'remove', title: 'Remove', run: () => act({do: 'fix', from: tile, to: null})}] : []),
      {key: 'cancel', title: 'Cancel', run: () => setMode(PLAY)},
    ];
  }
  if (mode.name === 'mend') {
    return [{key: 'remove', title: 'Remove', run: () => act({do: 'mend', at: mode.at, tile: null})}, {key: 'cancel', title: 'Cancel', run: () => setMode(PLAY)}];
  }
  if (mode.name === 'byHand') {
    return [{key: 'cancel', title: 'Back to camera', run: () => setMode(PLAY)}, undoCommand, ...(phase === 'deal' ? [] : claimCommands(table, setMode))];
  }
  if (mode.name !== 'play') return [{key: 'cancel', title: 'Cancel', run: () => setMode(PLAY)}];
  if (phase === 'deal') return [undoCommand, say, settings];
  if (phase === 'dora') return [{key: 'skip', title: 'Skip dora', run: () => act({do: 'dora', tile: null})}, undoCommand];
  if (phase === 'over') {
    return [
      {key: 'next', title: 'Next hand', run: () => { startHand(); }},
      ...(practice ? [{key: 'review', title: 'Review', run: () => open({name: 'review'})}] : [undoCommand]),
      {key: 'setup', title: 'Change winds', run: () => open({name: 'settings'})},
    ];
  }
  if (phase === 'claim') return practice ? [settings] : [undoCommand, settings];
  if (phase === 'turn') {
    const {win: complete, swap: wanted} = advise(table);
    const win = complete?.score.ok;
    const swaps = swapOptions(table);
    // The one the coach wants is always within reach.
    const offered = wanted ? [wanted, ...swaps.filter(swap => swapKey(swap) !== swapKey(wanted))] : swaps;
    return [
      ...(win ? [{key: 'win', title: 'I win!', run: () => act({do: 'win'})}] : []),
      ...(table.declaring || canRiichi(table) ? [{key: 'riichi', title: table.declaring ? 'No riichi' : 'Riichi', run: () => act({do: 'riichi'})}] : []),
      ...kongOptions(table).map(kind => ({key: `kong-${kind}`, title: `Kong ${shortName(kind, house.rules)}`, run: () => act({do: 'kong', kind})})),
      ...offered.slice(0, 2).map(swap => ({
        key: swapKey(swap), title: `Joker for ${shortName(swap.tile, house.rules)}`, run: () => act({do: 'swap', seat: swap.seat, meld: swap.meld}),
      })),
      ...(practice ? [settings] : [undoCommand, fix, say, settings]),
    ];
  }
  if (practice) return [settings, {key: 'leave', title: 'Stop', run: () => back()}];
  return [
    undoCommand,
    fix,
    ...claimCommands(table, setMode),
    ...(house.rules === 'riichi' ? [
      {key: 'their-riichi', title: 'Their riichi', run: () => setMode({name: 'riichi'})},
      {key: 'dora', title: 'Dora', run: () => setMode({name: 'dora'})},
    ] : []),
    say,
    settings,
    {key: 'end', title: 'Hand over', run: () => act({do: 'end', result: {winner: null}})},
  ];
}

/** Sets taken by me or by somebody else. */
function claimCommands(table: TableState, setMode: (mode: Mode) => void): Command[] {
  if (table.phase !== 'wait') return [];
  const last = lastDiscard(table);
  const claims: [ClaimType, string][] = table.house.rules === 'american'
    ? [['pung', 'Pung'], ['kong', 'Kong'], ['quint', 'Quint']] : [['pung', 'Pung'], ['chow', 'Chow'], ['kong', 'Kong']];
  return [
    ...claims.filter(([type]) => openClaims(table, type).length > 0)
      .map(([type, title]) => ({key: type, title, run: () => setMode({name: 'open', type})})),
    ...(last && !last.claimed && table.replacement === 'none' ? [{key: 'called', title: 'They took it', run: () => setMode({name: 'called', seat: null})}] : []),
    ...(table.house.rules === 'american' ? [] : [{key: 'their-kong', title: 'Their kong', run: () => setMode({name: 'theirKong', seat: null})}]),
  ];
}
