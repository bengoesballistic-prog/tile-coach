import {exposureKind, shapesFor, type CardLine} from './american.ts';
import {standing} from './ready.ts';
import {scoreWin, targetsOf} from './score.ts';
import {
  ALL_KINDS, copiesOf, countKinds, isBonus, isRedFive, isSuited, JOKER, kindOf, PLAIN_KINDS, sortTiles, tileName,
} from './tiles.ts';
import type {Hand, HouseRules, Kind, Meld, MeldType, Rel, Score, Tile, Win, Wind} from './types.ts';

/** The live hand as the wearer knows it. Every change goes through `act`. */

export interface Seen {
  seat: Rel;
  tile: Tile;
  /** Taken into a meld, so it is counted there. */
  claimed?: boolean;
}

export interface Opponent {
  melds: Meld[];
  riichi: boolean;
  /** Number of discards logged when riichi was called. */
  since?: number;
}

export type Phase = 'deal' | 'dora' | 'wait' | 'turn' | 'claim' | 'over';

export interface Result {
  /** Null when nobody won. */
  winner: Rel | null;
  by?: Win['by'];
  tile?: Tile;
  score?: Score;
  /** Who threw the winning tile. */
  from?: Rel;
}

export interface TableState {
  house: HouseRules;
  card: readonly CardLine[];
  phase: Phase;
  hand: Hand;
  drawn: Tile | null;
  /** Whose turn is logged next; 0 means my draw. */
  who: Rel;
  discards: Seen[];
  /** Index 1 right, 2 across, 3 left; index 0 is unused. */
  others: Opponent[];
  /** Correction per kind from a board scan or by hand: visible minus logged. */
  extra: number[];
  dora: Tile[];
  /** Indicators under the wall, known only once a practice hand ends. */
  ura: Tile[];
  /** Mine: 1 riichi, 2 double riichi. */
  riichi: 0 | 1 | 2;
  /** Riichi called, discard still to come. */
  declaring: boolean;
  ippatsu: boolean;
  /** I let a winning tile go by since my last discard. */
  missedWin: boolean;
  /** Tiles that may not be thrown right after a claim (Riichi). */
  forbidden: Kind[];
  /** My discards so far. */
  turns: number;
  tracksOthers: boolean;
  /** A replacement tile is due, and why. */
  replacement: 'none' | 'flower' | 'kong' | 'double';
  /** How the tile in hand was drawn. */
  drawnAfter: 'none' | 'flower' | 'kong' | 'double';
  /** Practice knows the whole wall, so it can mark first-turn and last-tile wins. */
  exact: boolean;
  lastTile: boolean;
  /** Tiles left to draw, when known. */
  wallLeft: number | null;
  result: Result | null;
}

export type ClaimType = MeldType | 'win';

export interface Claim {
  type: ClaimType;
  tile: Tile;
  /** My tiles that go with it. */
  with: Tile[];
}

export type Action =
  | {do: 'add'; tile: Tile}
  | {do: 'dora'; tile: Tile | null}
  | {do: 'draw'; tile: Tile}
  | {do: 'discard'; tile: Tile}
  | {do: 'seen'; seat: Rel; tile: Tile}
  | {do: 'claim'; claim: Claim}
  | {do: 'pass'}
  | {do: 'kong'; kind: Kind}
  | {do: 'win'}
  | {do: 'riichi'}
  | {do: 'otherRiichi'; seat: Rel}
  /** Another player takes the last discard; `jokers` is for American exposures. */
  | {do: 'called'; seat: Rel; type: Exclude<MeldType, 'ckong'>; low?: Kind; jokers?: number}
  /** Another player shows a set without taking a discard: a concealed kong, or a fourth tile on a pung. */
  | {do: 'shown'; seat: Rel; meld: Meld}
  | {do: 'swap'; seat: Rel; meld: number}
  | {do: 'fix'; from: Tile; to: Tile | null}
  /** Corrects a tile somebody else threw, by its place in `discards`; null takes it away. */
  | {do: 'mend'; at: number; tile: Tile | null}
  | {do: 'who'; seat: Rel}
  | {do: 'board'; seen: number[]}
  | {do: 'settings'; house: HouseRules}
  | {do: 'end'; result: Result};

export type Outcome = {ok: true; state: TableState} | {ok: false; message: string};

const GROUP_NAMES: MeldType[] = ['pung', 'kong', 'quint', 'sextet'];

export function newTable(house: HouseRules, card: readonly CardLine[]): TableState {
  return {
    house,
    card,
    phase: 'deal',
    hand: {concealed: [], melds: [], bonus: []},
    drawn: null,
    who: 0,
    discards: [],
    others: [0, 1, 2, 3].map(() => ({melds: [], riichi: false})),
    extra: new Array<number>(ALL_KINDS).fill(0),
    dora: [],
    ura: [],
    riichi: 0,
    declaring: false,
    ippatsu: false,
    missedWin: false,
    forbidden: [],
    turns: 0,
    tracksOthers: true,
    replacement: 'none',
    drawnAfter: 'none',
    exact: false,
    lastTile: false,
    wallLeft: null,
    result: null,
  };
}

/** Tiles to enter before play begins. */
export function dealSize(house: HouseRules): number {
  return house.seat === 0 ? 14 : 13;
}

/** The seat that discards first, seen from me. */
export function eastSeat(seat: Wind): Rel {
  return ((4 - seat) % 4) as Rel;
}

/** Copies of a whole kind in the set. */
export function copiesOfKind(kind: Kind, house: HouseRules): number {
  return copiesOf(kind, house.rules);
}

const ownTiles = (hand: Hand) => [...hand.concealed, ...hand.melds.flatMap(meld => meld.tiles)];

/** Copies on the table outside my own tiles, before corrections. */
function logged(state: TableState): Uint8Array {
  return countKinds([
    ...state.others.flatMap(other => other.melds.flatMap(meld => meld.tiles)),
    ...state.discards.filter(discard => !discard.claimed).map(discard => discard.tile),
    ...state.dora,
  ]);
}

/** Copies of each kind on the table outside my own tiles. */
export function onTable(state: TableState): Uint8Array {
  const counts = logged(state);
  for (let kind = 0; kind < ALL_KINDS; kind++) counts[kind] = Math.max(0, counts[kind]! + state.extra[kind]!);
  return counts;
}

/** Copies of each kind I cannot see: in the wall or in someone's hand. */
export function unseen(state: TableState): Uint8Array {
  const mine = countKinds(ownTiles(state.hand));
  const table = onTable(state);
  const left = new Uint8Array(ALL_KINDS);
  for (let kind = 0; kind < ALL_KINDS; kind++) {
    left[kind] = Math.max(0, copiesOfKind(kind, state.house) - mine[kind]! - table[kind]!);
  }
  return left;
}

/** Why this tile cannot come into view again, or null when it can. */
export function refusal(state: TableState, tile: Tile): string | null {
  const {house} = state;
  const name = tileName(tile, house.rules);
  const label = name[0]!.toUpperCase() + name.slice(1);
  if (copiesOf(tile, house.rules) === 0 || (isRedFive(tile) && !house.redFives)) return `${label} is not used here`;
  if (isBonus(tile)) return state.hand.bonus.includes(tile) ? `${label} is already in` : null;
  if (isRedFive(tile)) {
    const everywhere = [
      ...ownTiles(state.hand), ...state.discards.map(discard => discard.tile),
      ...state.others.flatMap(other => other.melds.flatMap(meld => meld.tiles)), ...state.dora,
    ];
    if (everywhere.includes(tile)) return `${label} is already in`;
  }
  const kind = kindOf(tile);
  if (unseen(state)[kind]! > 0) return null;
  const all = copiesOfKind(kind, house) === 8 ? 'eight' : 'four';
  return `No ${tileName(kind, house.rules)} left: all ${all} are in`;
}

const no = (message: string): Outcome => ({ok: false, message});
const yes = (state: TableState): Outcome => ({ok: true, state});

function without(tiles: readonly Tile[], remove: readonly Tile[]): Tile[] | null {
  const left = [...tiles];
  for (const tile of remove) {
    const index = left.indexOf(tile);
    if (index < 0) return null;
    left.splice(index, 1);
  }
  return left;
}

const nextSeat = (seat: Rel) => ((seat + 1) % 4) as Rel;

export function lastDiscard(state: TableState): Seen | null {
  return state.discards[state.discards.length - 1] ?? null;
}

/**
 * `certain` means that I entered this myself. A tile in my own hand then outweighs what was noted for
 * others: it is never refused because of a tile that was logged wrongly somewhere else.
 */
export function act(state: TableState, action: Action, certain = false): Outcome {
  if (certain) state = makeRoom(state, action);
  switch (action.do) {
    case 'add': return add(state, action.tile);
    case 'dora': return addDora(state, action.tile);
    case 'draw': return drawOnce(state, action.tile);
    case 'discard': return discard(state, action.tile);
    case 'seen': return see(state, action.seat, action.tile);
    case 'claim': return claimTile(state, action.claim);
    case 'pass': return state.phase === 'claim' ? yes(letPass(state)) : no('Nothing to pass on');
    case 'kong': return kong(state, action.kind);
    case 'win': return declareWin(state);
    case 'riichi': return declareRiichi(state);
    case 'otherRiichi': return otherRiichi(state, action.seat);
    case 'called': return called(state, action);
    case 'shown': return shown(state, action.seat, action.meld);
    case 'swap': return swapJoker(state, action.seat, action.meld);
    case 'fix': return fix(state, action.from, action.to);
    case 'mend': return mend(state, action.at, action.tile);
    case 'who': return chooseSeat(state, action.seat);
    case 'board': return correctBoard(state, action.seen);
    case 'settings': return changeSettings(state, action.house);
    case 'end': return yes({...state, phase: 'over', result: action.result});
  }
}

/** Corrects the notes about others when they leave no copy for a tile that is coming into my hand. */
function makeRoom(state: TableState, action: Action): TableState {
  const tile = action.do === 'add' || action.do === 'draw' ? action.tile
    : action.do === 'fix' && action.to !== null && action.to !== action.from ? action.to
      : action.do === 'claim' && !takesLast(state, action.claim) ? action.claim.tile : null;
  if (tile === null || isBonus(tile)) return state;
  const kind = kindOf(tile);
  const mine = ownTiles(state.hand);
  if (isRedFive(tile) && !mine.includes(tile)) state = onlyPlainFives(state, tile);
  if (action.do === 'fix' && kindOf(action.from) === kind) return state;
  if (unseen(state)[kind]! > 0 || countKinds(mine)[kind]! >= copiesOfKind(kind, state.house)) return state;
  return {...state, extra: state.extra.map((count, at) => (at === kind ? count - 1 : count))};
}

/** The red five is mine, so the one noted for others was a plain five. */
function onlyPlainFives(state: TableState, red: Tile): TableState {
  const plain = (tile: Tile) => (tile === red ? kindOf(red) : tile);
  return {
    ...state,
    dora: state.dora.map(plain),
    discards: state.discards.map(entry => ({...entry, tile: plain(entry.tile)})),
    others: state.others.map(other => ({...other, melds: other.melds.map(meld => ({...meld, tiles: meld.tiles.map(plain)}))})),
  };
}

/** Before my first draw or throw, a flower was dealt to me and needs no replacement. */
export function dealtFlowers(state: TableState): boolean {
  return state.phase === 'deal'
    || (state.phase !== 'over' && state.turns === 0 && state.drawn === null && state.replacement === 'none');
}

function add(state: TableState, tile: Tile): Outcome {
  if (state.phase !== 'deal' && !(isBonus(tile) && dealtFlowers(state))) return no('Your tiles are already in');
  const problem = refusal(state, tile);
  if (problem) return no(problem);
  const {hand} = state;
  if (isBonus(tile)) return yes({...state, hand: {...hand, bonus: [...hand.bonus, tile]}});
  return yes(finishDeal({...state, hand: {...hand, concealed: [...hand.concealed, tile]}}));
}

function finishDeal(state: TableState): TableState {
  if (state.phase !== 'deal' || state.hand.concealed.length < dealSize(state.house)) return state;
  return state.house.rules === 'riichi' ? {...state, phase: 'dora'} : begin(state);
}

function begin(state: TableState): TableState {
  if (state.hand.concealed.length > 13) return {...state, phase: 'turn', who: 0};
  return {...state, phase: 'wait', who: state.tracksOthers ? eastSeat(state.house.seat) : 0};
}

function addDora(state: TableState, tile: Tile | null): Outcome {
  if (tile === null) return state.phase === 'dora' ? yes(begin(state)) : no('No dora to skip');
  if (state.house.rules !== 'riichi') return no('Dora is only for Riichi');
  const problem = refusal(state, tile);
  if (problem) return no(problem);
  const next = {...state, dora: [...state.dora, tile]};
  return yes(state.phase === 'dora' ? begin(next) : next);
}

const draws = new WeakMap<TableState, Map<Tile, Outcome>>();

/** The same draw gives the same table, so what the coach thought about it in advance still counts. */
function drawOnce(state: TableState, tile: Tile): Outcome {
  const known = draws.get(state) ?? new Map<Tile, Outcome>();
  draws.set(state, known);
  const outcome = known.get(tile) ?? draw(state, tile);
  known.set(tile, outcome);
  return outcome;
}

function draw(state: TableState, tile: Tile): Outcome {
  if (state.phase === 'turn') return no('Discard first');
  if (state.phase === 'claim') state = letPass(state);
  if (state.phase !== 'wait') return no('Enter your tiles first');
  const problem = refusal(state, tile);
  if (problem) return no(problem);
  const {hand} = state;
  if (isBonus(tile)) {
    return yes({...state, who: 0, hand: {...hand, bonus: [...hand.bonus, tile]}, replacement: 'flower'});
  }
  return yes({
    ...state, who: 0, phase: 'turn', drawn: tile, hand: {...hand, concealed: [...hand.concealed, tile]},
    drawnAfter: state.replacement, replacement: 'none', forbidden: [],
  });
}

function discard(state: TableState, tile: Tile): Outcome {
  if (state.phase !== 'turn') return no(state.phase === 'deal' ? 'Enter your tiles first' : 'Draw a tile first');
  const {rules} = state.house;
  const concealed = without(state.hand.concealed, [tile]);
  if (!concealed) return no(`You do not hold ${tileName(tile, rules)}`);
  if (state.riichi && tile !== state.drawn) return no('After riichi, discard what you draw');
  if (state.forbidden.includes(kindOf(tile))) return no('Not right after that claim');
  const hand = {...state.hand, concealed};
  let {riichi, ippatsu} = state;
  if (state.declaring) {
    if (!isReady(state, hand)) return no('That would not leave you ready');
    riichi = state.turns === 0 && state.hand.melds.length === 0 && noClaims(state) ? 2 : 1;
    ippatsu = true;
  } else if (state.riichi) {
    ippatsu = false;
  }
  return yes({
    ...state, phase: 'wait', who: state.tracksOthers ? 1 : 0, hand, drawn: null, drawnAfter: 'none',
    discards: [...state.discards, {seat: 0, tile}], turns: state.turns + 1, forbidden: [],
    riichi, ippatsu, declaring: false, missedWin: state.riichi ? state.missedWin : false,
  });
}

const noClaims = (state: TableState) => state.discards.every(entry => !entry.claimed);

function see(state: TableState, seat: Rel, tile: Tile): Outcome {
  if (state.phase === 'turn') return no('Discard first');
  if (state.phase === 'claim') state = letPass(state);
  if (state.phase !== 'wait') return no('Enter your tiles first');
  if (seat === 0) return no('Choose who threw it');
  if (isBonus(tile)) return no('Flowers are never thrown');
  const problem = refusal(state, tile);
  if (problem) return no(problem);
  const next: TableState = {
    // When others go on, my replacement tile has come and gone, whether it was entered or not.
    ...state, discards: [...state.discards, {seat, tile}], who: nextSeat(seat), tracksOthers: true, replacement: 'none',
  };
  if (claimOptions(state, seat, tile).length > 0) return yes({...next, phase: 'claim'});
  return yes({...next, missedWin: state.missedWin || completes(state, tile)});
}

/** Riichi: a tile that finishes the shape counts as missed even when it gives no yaku. */
const completes = (state: TableState, tile: Tile) => state.house.rules === 'riichi' && winningKinds(state).includes(kindOf(tile));

function letPass(state: TableState): TableState {
  const last = lastDiscard(state)!;
  const couldWin = completes(state, last.tile);
  return {...state, phase: 'wait', who: nextSeat(last.seat), missedWin: state.missedWin || couldWin};
}

/** The circumstances of a win right now. */
export function winNow(state: TableState, tile: Tile, by: Win['by']): Win {
  const {house, exact} = state;
  const firstTurn = exact && state.turns === 0 && state.hand.melds.length === 0 && noClaims(state);
  const afterKong = state.drawnAfter === 'kong' || state.drawnAfter === 'double'
    || (house.rules === 'hk' && state.drawnAfter === 'flower');
  const dealer = house.seat === 0;
  const hk = house.rules === 'hk';
  return {
    tile,
    by,
    afterKong: by === 'self' && afterKong,
    doubleKong: by === 'self' && state.drawnAfter === 'double',
    lastTile: state.lastTile,
    riichi: state.riichi,
    ippatsu: state.ippatsu,
    dora: state.dora,
    ura: state.ura,
    heavenly: firstTurn && dealer && by === 'self' && state.discards.length === 0,
    earthly: firstTurn && !dealer && (hk ? by === 'discard' && state.discards.length === 1 : by === 'self'),
  };
}

/** Everything I may do with a tile somebody throws. */
export function claimOptions(state: TableState, seat: Rel, tile: Tile, includeMissed = false): Claim[] {
  const {house, hand, card} = state;
  const kind = kindOf(tile);
  const options: Claim[] = [];
  const furiten = house.rules === 'riichi' && !includeMissed && isFuriten(state);
  if (!furiten && scoreWin(house, card, hand, winNow(state, tile, 'discard'))?.ok) options.push({type: 'win', tile, with: []});
  if (state.riichi || kind >= JOKER || state.lastTile) return options;
  return [...options, ...groupClaims(state, tile), ...(seat === 3 ? chowClaims(state, tile) : [])];
}

/** My copies of a kind, red five first so that it ends up in the meld. */
function copiesHeld(state: TableState, kind: Kind): Tile[] {
  return state.hand.concealed.filter(tile => kindOf(tile) === kind).sort((a, b) => b - a);
}

function groupClaims(state: TableState, tile: Tile): Claim[] {
  const kind = kindOf(tile);
  const held = copiesHeld(state, kind);
  if (state.house.rules !== 'american') {
    if (kind >= PLAIN_KINDS) return [];
    const claims: Claim[] = [];
    if (held.length >= 3) claims.push({type: 'kong', tile, with: held.slice(0, 3)});
    if (held.length >= 2) claims.push({type: 'pung', tile, with: held.slice(0, 2)});
    return claims;
  }
  const jokers = state.hand.concealed.filter(own => own === JOKER);
  if (held.length + jokers.length < 2) return [];
  const sizes = new Set<number>();
  for (const {target} of shapesFor(targetsOf(state.card), state.hand.melds)) {
    if (target.line.concealed) continue;
    for (const group of target.groups) if (group.kind === kind && group.size >= 3) sizes.add(group.size);
  }
  const claims: Claim[] = [];
  for (const size of [...sizes].sort((a, b) => a - b)) {
    const natural = held.slice(0, size - 1);
    const fill = jokers.slice(0, size - 1 - natural.length);
    if (natural.length + fill.length < size - 1) continue;
    const claim: Claim = {type: GROUP_NAMES[size - 3]!, tile, with: [...natural, ...fill]};
    const melds = [...state.hand.melds, meldFrom(claim, 1)];
    if (shapesFor(targetsOf(state.card), melds).length > 0) claims.push(claim);
  }
  return claims;
}

function chowClaims(state: TableState, tile: Tile): Claim[] {
  const kind = kindOf(tile);
  if (state.house.rules === 'american' || !isSuited(kind)) return [];
  const claims: Claim[] = [];
  for (const [a, b] of [[-2, -1], [-1, 1], [1, 2]] as const) {
    const low = Math.min(kind, kind + a);
    if (low < 0 || Math.floor(low / 9) !== Math.floor(kind / 9) || (low % 9) > 6) continue;
    const first = copiesHeld(state, kind + a)[0];
    const second = copiesHeld(state, kind + b)[0];
    if (first === undefined || second === undefined) continue;
    const claim: Claim = {type: 'chow', tile, with: [first, second]};
    const rest = without(state.hand.concealed, claim.with)!;
    if (state.house.rules === 'riichi' && rest.every(own => swapCalls(claim).includes(kindOf(own)))) continue;
    claims.push(claim);
  }
  return claims;
}

/** Claims I can enter without having logged the discard: every tile that would complete such a set. */
export function openClaims(state: TableState, type: ClaimType): Claim[] {
  if ((state.phase !== 'wait' && state.phase !== 'claim') || state.riichi || state.replacement !== 'none') return [];
  const mine = countKinds(ownTiles(state.hand));
  const left = unseen(state);
  const last = freeDiscard(state);
  const likely: Claim[] = [];
  const unlikely: Claim[] = [];
  for (let kind = 0; kind < ALL_KINDS; kind++) {
    if (kind === JOKER || mine[kind] === copiesOfKind(kind, state.house)) continue;
    const isLast = last !== null && kindOf(last.tile) === kind;
    const tile = isLast ? last.tile : kind;
    const made = type === 'chow' ? chowClaims(state, tile) : groupClaims(state, tile);
    // By the notes about others no copy is left, but the notes may be wrong.
    (isLast || left[kind]! > 0 ? likely : unlikely).push(...made.filter(claim => claim.type === type));
  }
  return [...likely, ...unlikely];
}

/** The tile somebody else threw last, while it can still be taken: not once I have drawn. */
function freeDiscard(state: TableState): Seen | null {
  if (state.replacement !== 'none') return null;
  const last = lastDiscard(state);
  return last && !last.claimed && last.seat !== 0 ? last : null;
}

const takesLast = (state: TableState, claim: Claim) => freeDiscard(state)?.tile === claim.tile;

function meldFrom(claim: Claim, from: Rel): Meld {
  return {type: claim.type as MeldType, tiles: sortTiles([...claim.with, claim.tile]), from};
}

function claimTile(state: TableState, claim: Claim): Outcome {
  if (state.phase !== 'claim' && state.phase !== 'wait') return no('Nothing to take now');
  const last = lastDiscard(state);
  const isLast = takesLast(state, claim);
  if (!isLast) {
    const problem = refusal(state, claim.tile);
    if (problem) return no(problem);
  }
  const from: Rel = claim.type === 'chow' ? 3 : isLast ? last!.seat : state.who || 3;
  if (claim.type === 'win') {
    const score = scoreWin(state.house, state.card, state.hand, winNow(state, claim.tile, 'discard'));
    if (!score?.ok) return no(score?.problem ?? 'That does not finish your hand');
    return yes({...state, phase: 'over', result: {winner: 0, by: 'discard', tile: claim.tile, score, from}});
  }
  const concealed = without(state.hand.concealed, claim.with);
  if (!concealed) return no('You do not hold those tiles');
  const isKong = claim.type === 'kong' && state.house.rules !== 'american';
  return yes({
    ...state,
    phase: isKong ? 'wait' : 'turn',
    who: 0,
    drawn: null,
    drawnAfter: 'none',
    replacement: isKong ? 'kong' : 'none',
    hand: {...state.hand, concealed, melds: [...state.hand.melds, meldFrom(claim, from)]},
    discards: isLast ? markClaimed(state.discards) : state.discards,
    forbidden: state.house.rules === 'riichi' ? swapCalls(claim) : [],
    ippatsu: false,
    missedWin: false,
  });
}

const markClaimed = (discards: Seen[]) =>
  discards.map((entry, index) => (index === discards.length - 1 ? {...entry, claimed: true} : entry));

/** Riichi: the claimed tile, or the other end of the run, may not be thrown at once. */
function swapCalls(claim: Claim): Kind[] {
  const kind = kindOf(claim.tile);
  if (claim.type !== 'chow') return [kind];
  const [low, high] = claim.with.map(kindOf).sort((a, b) => a - b) as [Kind, Kind];
  if (kind < low && kind % 9 < 6) return [kind, kind + 3];
  if (kind > high && kind % 9 > 2) return [kind, kind - 3];
  return [kind];
}

/** Kongs I may declare on my turn. */
export function kongOptions(state: TableState): Kind[] {
  if (state.phase !== 'turn' || state.house.rules === 'american' || state.lastTile || state.declaring) return [];
  const counts = countKinds(state.hand.concealed);
  const kinds: Kind[] = [];
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    const concealed = counts[kind] === 4;
    const added = counts[kind]! > 0 && state.hand.melds.some(meld => meld.type === 'pung' && kindOf(meld.tiles[0]!) === kind);
    if (state.riichi ? concealed && state.drawn !== null && kindOf(state.drawn) === kind && keepsWaits(state, kind) : concealed || added) {
      kinds.push(kind);
    }
  }
  return state.drawn === null && state.hand.melds.length > 0 ? [] : kinds;
}

/** After riichi a concealed kong is allowed only if the winning tiles stay the same. */
function keepsWaits(state: TableState, kind: Kind): boolean {
  const before = {...state.hand, concealed: without(state.hand.concealed, [state.drawn!])!};
  const after: Hand = {
    ...state.hand,
    concealed: state.hand.concealed.filter(tile => kindOf(tile) !== kind),
    melds: [...state.hand.melds, {type: 'ckong', tiles: [kind, kind, kind, kind]}],
  };
  return winningKinds(state, before).join() === winningKinds(state, after).join();
}

function kong(state: TableState, kind: Kind): Outcome {
  if (!kongOptions(state).includes(kind)) return no('No kong with that tile now');
  const mine = state.hand.concealed.filter(tile => kindOf(tile) === kind);
  const concealed = state.hand.concealed.filter(tile => kindOf(tile) !== kind);
  const melds = mine.length === 4
    ? [...state.hand.melds, {type: 'ckong' as const, tiles: sortTiles(mine)}]
    : state.hand.melds.map(meld => meld.type === 'pung' && kindOf(meld.tiles[0]!) === kind
      ? {...meld, type: 'kong' as const, tiles: sortTiles([...meld.tiles, ...mine])}
      : meld);
  return yes({
    ...state, phase: 'wait', who: 0, drawn: null, ippatsu: false, hand: {...state.hand, concealed, melds},
    replacement: state.drawnAfter === 'kong' || state.drawnAfter === 'double' ? 'double' : 'kong',
  });
}

/** My finished hand on my own turn, or null. */
export function selfDrawnWin(state: TableState): {score: Score; tile: Tile} | null {
  if (state.phase !== 'turn' || (state.drawn === null && (state.hand.melds.length > 0 || state.turns > 0))) return null;
  // East's opening 14 tiles have no last tile, so the best one counts.
  const last = state.drawn !== null ? [state.drawn] : [...new Set(state.hand.concealed)];
  let best: {score: Score; tile: Tile} | null = null;
  for (const tile of last) {
    const hand = {...state.hand, concealed: without(state.hand.concealed, [tile])!};
    const score = scoreWin(state.house, state.card, hand, winNow(state, tile, 'self'));
    if (score && (!best || score.points > best.score.points)) best = {score, tile};
  }
  return best;
}

function declareWin(state: TableState): Outcome {
  const win = selfDrawnWin(state);
  if (!win) return no('Your hand is not complete');
  if (!win.score.ok) return no(win.score.problem!);
  return yes({...state, phase: 'over', result: {winner: 0, by: 'self', tile: win.tile, score: win.score}});
}

const isClosed = (hand: Hand) => hand.melds.every(meld => meld.type === 'ckong');

/** Winning kinds of a 13-tile hand, whatever they would score. */
export function winningKinds(state: TableState, hand: Hand = state.hand): Kind[] {
  return standing(state.house.rules, state.card, hand).waits;
}

function isReady(state: TableState, hand: Hand): boolean {
  return winningKinds(state, hand).length > 0;
}

/** Riichi: one of my winning tiles is among my own discards, or I let one pass. */
export function isFuriten(state: TableState): boolean {
  if (state.house.rules !== 'riichi') return false;
  if (state.missedWin) return true;
  const mine = new Set(state.discards.filter(entry => entry.seat === 0).map(entry => kindOf(entry.tile)));
  return winningKinds(state).some(kind => mine.has(kind));
}

export function canRiichi(state: TableState): boolean {
  if (state.house.rules !== 'riichi' || state.phase !== 'turn' || state.riichi || !isClosed(state.hand)) return false;
  return [...new Set(state.hand.concealed)].some(tile =>
    isReady(state, {...state.hand, concealed: without(state.hand.concealed, [tile])!}));
}

function declareRiichi(state: TableState): Outcome {
  if (state.declaring) return yes({...state, declaring: false});
  return canRiichi(state) ? yes({...state, declaring: true}) : no('Riichi needs a closed, ready hand');
}

function otherRiichi(state: TableState, seat: Rel): Outcome {
  if (state.house.rules !== 'riichi' || seat === 0) return no('Riichi is only for Riichi rules');
  // The call comes with a discard, which may already be logged.
  const last = lastDiscard(state);
  const since = state.discards.length - (last?.seat === seat ? 1 : 0);
  return yes({
    ...state,
    others: state.others.map((other, index) => (index === seat ? {...other, riichi: !other.riichi, since} : other)),
  });
}

function called(state: TableState, action: Extract<Action, {do: 'called'}>): Outcome {
  if (state.phase === 'claim') state = letPass(state);
  const last = lastDiscard(state);
  if (state.replacement !== 'none') return no('Draw your replacement tile');
  if (state.phase !== 'wait' || !last || last.claimed) return no('Log the thrown tile first');
  const {seat, type, jokers = 0} = action;
  if (seat === 0 || seat === last.seat) return no('Choose another player');
  const kind = kindOf(last.tile);
  let tiles: Tile[];
  if (type === 'chow') {
    const low = action.low ?? kind;
    if (seat !== nextSeat(last.seat)) return no('Only the next player may chow');
    if (!isSuited(kind) || low > kind || low < kind - 2 || low % 9 > 6 || Math.floor(low / 9) !== Math.floor(kind / 9)) {
      return no('That is not a run');
    }
    tiles = [low, low + 1, low + 2].filter(own => own !== kind);
  } else {
    const more = GROUP_NAMES.indexOf(type) + 2;
    if (jokers > more || (jokers > 0 && state.house.rules !== 'american')) return no('Too many jokers');
    tiles = [...new Array<Tile>(more - jokers).fill(kind), ...new Array<Tile>(jokers).fill(JOKER)];
  }
  if (!enoughLeft(state, tiles)) return no('Not enough of those tiles are left');
  const meld: Meld = {type, tiles: sortTiles([...tiles, last.tile]), from: last.seat};
  return yes({
    ...state, discards: markClaimed(state.discards), who: seat, ippatsu: false,
    others: state.others.map((other, index) => (index === seat ? {...other, melds: [...other.melds, meld]} : other)),
  });
}

function enoughLeft(state: TableState, tiles: Tile[]): boolean {
  const left = unseen(state);
  return countKinds(tiles).every((count, kind) => count <= left[kind]!);
}

/** A concealed kong, or a fourth tile added to a pung on the table. */
function shown(state: TableState, seat: Rel, meld: Meld): Outcome {
  if (state.phase === 'claim') state = letPass(state);
  if (seat === 0) return no('Choose another player');
  if (state.phase === 'deal' || state.phase === 'dora') return no('Enter your tiles first');
  const kind = kindOf(meld.tiles[0]!);
  const melds = state.others[seat]!.melds;
  const base = state.house.rules === 'american' ? -1 : melds.findIndex(own => own.type === 'pung' && meld.type === 'kong' && kindOf(own.tiles[0]!) === kind);
  const extra = base < 0 ? meld.tiles : meld.tiles.slice(3);
  if (!enoughLeft(state, extra)) return no('Not enough of those tiles are left');
  const next = base < 0 ? [...melds, meld] : melds.map((own, index) => (index === base ? meld : own));
  return yes({
    ...state, ippatsu: false,
    // Whoever shows a kong draws again and throws next.
    who: state.phase === 'wait' && state.replacement === 'none' ? seat : state.who,
    others: state.others.map((other, index) => (index === seat ? {...other, melds: next} : other)),
  });
}

/** Exposures where a natural tile of mine can take the place of a joker. */
export function swapOptions(state: TableState): {seat: Rel; meld: number; tile: Tile}[] {
  if (state.house.rules !== 'american' || state.phase !== 'turn') return [];
  return state.others.flatMap((other, seat) =>
    (seat === 0 ? state.hand.melds : other.melds).flatMap((meld, index) => {
      const kind = exposureKind(meld);
      return meld.tiles.includes(JOKER) && state.hand.concealed.includes(kind) && kind !== JOKER
        ? [{seat: seat as Rel, meld: index, tile: kind}]
        : [];
    }));
}

function swapJoker(state: TableState, seat: Rel, index: number): Outcome {
  const option = swapOptions(state).find(own => own.seat === seat && own.meld === index);
  if (!option) return no('No joker to swap there');
  const concealed = [...without(state.hand.concealed, [option.tile])!, JOKER];
  return yes(freeJoker({
    ...state, drawn: state.drawn === option.tile || state.drawn === null ? JOKER : state.drawn, hand: {...state.hand, concealed},
  }, seat, index, option.tile));
}

/** Puts a natural tile in place of a joker in an exposure, on whoever's table this is. */
export function freeJoker(state: TableState, seat: Rel, index: number, tile: Tile): TableState {
  const trade = (melds: Meld[]) => melds.map((meld, i) =>
    (i === index ? {...meld, tiles: sortTiles([...without(meld.tiles, [JOKER])!, tile])} : meld));
  return seat === 0
    ? {...state, hand: {...state.hand, melds: trade(state.hand.melds)}}
    : {...state, others: state.others.map((other, i) => (i === seat ? {...other, melds: trade(other.melds)} : other))};
}

function fix(state: TableState, from: Tile, to: Tile | null): Outcome {
  const inBonus = isBonus(from);
  const place = inBonus ? state.hand.bonus : state.hand.concealed;
  const left = without(place, [from]);
  if (!left) return no(`You do not hold ${tileName(from, state.house.rules)}`);
  const removed: TableState = {
    ...state, hand: inBonus ? {...state.hand, bonus: left} : {...state.hand, concealed: left},
  };
  if (to === null) {
    return state.phase === 'deal' || inBonus ? yes(removed) : no('Pick the right tile instead');
  }
  if (isBonus(to) !== inBonus) return no('Pick another tile');
  const problem = refusal(removed, to);
  if (problem) return no(problem);
  const hand = inBonus
    ? {...removed.hand, bonus: [...left, to]}
    : {...removed.hand, concealed: [...left, to]};
  return yes({...removed, hand, drawn: state.drawn === from ? to : state.drawn});
}

function mend(state: TableState, at: number, tile: Tile | null): Outcome {
  const entry = state.discards[at];
  if (!entry || entry.seat === 0 || entry.claimed) return no('That tile cannot be changed');
  const others = state.discards.filter((_, index) => index !== at);
  // The question about a tile that was not thrown goes away; the right one may ask its own.
  const isLast = at === others.length && (state.phase === 'claim' || (state.phase === 'wait' && state.replacement === 'none'));
  const before: TableState = {
    ...state, discards: others, ...(isLast ? {phase: 'wait' as const, who: entry.seat} : {}),
  };
  if (tile === null) return yes(before);
  if (isBonus(tile)) return no('Flowers are never thrown');
  if (isLast) return see(before, entry.seat, tile);
  const problem = refusal(before, tile);
  if (problem) return no(problem);
  return yes({...state, discards: state.discards.map((own, index) => (index === at ? {...own, tile} : own))});
}

function chooseSeat(state: TableState, seat: Rel): Outcome {
  if (state.phase !== 'wait') return no('Not now');
  if (state.replacement !== 'none' && seat !== 0) return no('Draw your replacement tile');
  const loggedSinceMine = lastDiscard(state) !== null && lastDiscard(state)!.seat !== 0;
  const tracksOthers = seat !== 0 ? true : state.who !== 0 && !loggedSinceMine ? false : state.tracksOthers;
  return yes({...state, who: seat, tracksOthers});
}

function correctBoard(state: TableState, seen: number[]): Outcome {
  const mine = countKinds(ownTiles(state.hand));
  const known = logged(state);
  const extra = state.extra.map((_, kind) => {
    const most = copiesOfKind(kind, state.house) - mine[kind]!;
    return Math.max(0, Math.min(most, seen[kind] ?? 0)) - known[kind]!;
  });
  return yes({...state, extra});
}

function changeSettings(state: TableState, house: HouseRules): Outcome {
  const started = state.hand.concealed.length + state.hand.bonus.length > 0;
  if (started && house.rules !== state.house.rules) return no('Other rules need a new hand');
  const next = finishDeal({...state, house});
  const begun = state.discards.length > 0 || state.turns > 0 || state.hand.melds.length > 0;
  if (house.seat === state.house.seat || begun) return yes(next);
  // East needs a 14th tile, and another seat means that somebody else throws first.
  if (state.phase === 'dora' && state.hand.concealed.length < dealSize(house)) return yes({...next, phase: 'deal'});
  const moves = state.phase === 'wait' && state.tracksOthers && state.replacement === 'none';
  return yes(moves ? {...next, who: eastSeat(house.seat)} : next);
}

/** Rough number of draws I still have, for judging speed against value. */
export function drawsLeft(state: TableState): number {
  if (state.wallLeft !== null) return Math.max(1, Math.ceil(state.wallLeft / 4));
  const wall = {hk: 84, riichi: 70, american: 99}[state.house.rules];
  return Math.max(1, Math.round(wall / 4) - state.turns);
}
