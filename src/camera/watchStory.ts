import {act, lastDiscard, openClaims, type Action, type TableState} from '../engine/table.ts';
import {FLOWER, JOKER, kindOf} from '../engine/tiles.ts';
import type {Tile} from '../engine/types.ts';
import {isNew, oddsOf, tellMine, whatOf, type Fresh, type Game, type Option} from './watchGame.ts';
import {answerOf, BLANK, fitOf, less, readsBetter, topOf, weigh, type Known, type Verdict} from './watchHand.ts';
import {agreement, lastGone, newGroups, settleSet} from './watchSets.ts';

/**
 * What happened while nobody saw it. When the row that stands there cannot be reached by one move, this looks for the
 * shortest chain of moves that leads to it, so that one missed move never costs the rest of the hand.
 */

/** Nobody throws a joker without need: what speaks against it, in logs. */
export const KEPT = 5;

/** Actions a chain may have. */
const LONGEST = 5;

interface Story {
  actions: Action[];
  /** Whether I hold a tile to throw at its end. */
  turn: boolean;
  /** What speaks for it besides my row, in logs. */
  worth: number;
}

/** My hand as the last whole pictures show it. Where the known tile is likely enough it keeps its name. */
function readings({watch, state}: Game): Tile[][] {
  const hand = state.hand.concealed;
  const found = new Map<string, Tile[]>();
  for (const look of watch.rows.slice(-4)) {
    if (look.cut || look.holes > 0) continue;
    const {placeOf} = fitOf(look, hand);
    const read: Tile[] = [];
    placeOf.forEach((j, i) => {
      const odds = look.odds[i]!;
      if (j >= 0 && odds[answerOf(hand[j]!)]! > 0.1) read.push(hand[j]!);
      else if (odds[topOf(odds)]! > 0.6) read.push(topOf(odds));
    });
    if (read.length < look.count || (state.house.rules === 'hk' && read.includes(FLOWER))) continue;
    // Blank tiles that nobody can see may still stand there, or may be gone.
    const blanks = look.blind ? less(hand, read).filter(tile => tile === BLANK) : [];
    const isHand = (tiles: readonly Tile[]) => state.house.rules === 'american' || tiles.length % 3 > 0;
    for (const target of [read, [...read, ...blanks]]) if (isHand(target)) found.set([...target].sort((a, b) => a - b).join(), target);
  }
  return [...found.values()];
}

/** Every chain of moves that leaves exactly these tiles. */
function chains(game: Game, news: readonly Fresh[], target: readonly Tile[]): Story[] {
  const riichi = game.state.house.rules === 'riichi';
  const pond = news.filter(({zone, seat, spot}) => zone === 'pond' && isNew(spot) && (!riichi || seat === 0));
  const groups = newGroups(game, true).filter(({spots}) => spots.length >= 2);
  const last = lastDiscard(game.state);
  const gone = lastGone(game);
  const stories: Story[] = [];
  const claimWorth = (tile: Tile, kinds: number[]): number => {
    // What cannot be seen can be taken without a trace.
    if (game.watch.blind && tile === BLANK) return -2;
    const laid = Math.max(0, ...groups.map(({spots}) => agreement(spots, kinds)));
    const seen = laid > 2 ? Math.min(5, laid) : -2;
    if (!last || last.claimed || last.seat === 0 || kindOf(last.tile) !== kindOf(tile)) return seen - (kinds.includes(BLANK) ? 6 : 3);
    return seen - 3 + (gone === null ? 0 : gone === 0 ? -5 : gone >= 1.5 ? 2 : 0);
  };
  const go = (state: TableState, actions: Action[], worth: number) => {
    const hand = state.hand.concealed;
    const [out, into] = [less(hand, target), less(target, hand)];
    if (out.length + into.length === 0 && state.phase !== 'claim') {
      // Single moves are weighed elsewhere, all but taking a tile that nobody saw on the table.
      if (actions.length > 1 || actions[0]?.do === 'claim') stories.push({actions, worth, turn: state.phase === 'turn'});
      return;
    }
    if (actions.length >= LONGEST) return;
    const next = (action: Action, by: number) => {
      const result = act(state, action);
      if (result.ok) go(result.state, [...actions, action], worth + by);
    };
    if (state.phase === 'turn') {
      for (const tile of new Set(out)) next({do: 'discard', tile}, (pond.some(({spot}) => oddsOf(spot, kindOf(tile)) > 0.4) ? 1.5 : -2) - (tile === JOKER ? KEPT : 0));
      return;
    }
    if (state.phase !== 'wait' && state.phase !== 'claim') return;
    for (const tile of new Set(into)) next({do: 'draw', tile}, -1.5);
    if (out.length < 2) return;
    for (const type of ['chow', 'pung', 'kong', 'quint'] as const) {
      for (const claim of openClaims(state, type)) {
        if (less(claim.with, out).length === 0) next({do: 'claim', claim}, claimWorth(claim.tile, [...claim.with, claim.tile].map(kindOf)));
      }
    }
  };
  go(game.state, [], -2);
  return stories.sort((a, b) => b.worth - a.worth).slice(0, 6);
}

export function stories(game: Game, base: Known, news: readonly Fresh[]): Option[] {
  const {watch, state} = game;
  const options: Option[] = [];
  const hand = state.hand.concealed;
  for (const target of readings(game)) {
    const changed = less(hand, target).length + less(target, hand).length;
    if (changed < 2 || changed > 7) continue;
    // One tile that became another one was more likely misread, unless its look has changed too.
    if (changed === 2 && target.length === hand.length && !readsBetter(watch.rows, hand, target)) continue;
    const newest = watch.rows[watch.rows.length - 1]!.at;
    const verdicts = [false, true].map(turn => weigh(watch.rows, base, {hand: target, turn}));
    // Nothing is told on the word of a moment: an arm in front of my row hides tiles too.
    const lasts = ({gain, looks, since}: Verdict) => gain >= 5 && looks >= 2 && newest - since >= 1900;
    if (!verdicts.some(lasts)) continue;
    for (const {actions, worth, turn} of chains(game, news, target)) {
      const verdict = verdicts[Number(turn)]!;
      if (lasts(verdict)) options.push({...verdict, early: verdict.whole === 0, looks: 9, total: verdict.gain + worth, what: actions.map(whatOf).join(', '), run: () => tellAll(game, actions, verdict.since)});
    }
  }
  return options;
}

function tellAll(game: Game, actions: readonly Action[], since: number): boolean {
  const {watch} = game;
  watch.draws = {...watch.draws, unseen: watch.draws.unseen + actions.filter(action => action.do === 'draw').length};
  for (const action of actions) {
    const thrown = watch.last?.spot ?? null;
    const taken = action.do === 'claim' && game.state.phase === 'claim' && lastDiscard(game.state)?.tile === action.claim.tile;
    if (!tellMine(game, action, since)) return false;
    if (action.do !== 'claim') continue;
    const kinds = [...action.claim.with, action.claim.tile].map(kindOf);
    const [laid] = newGroups(game, true).filter(({spots}) => spots.length >= 2).map(({spots}) => ({spots, by: agreement(spots, kinds)})).sort((a, b) => b.by - a.by);
    if (laid && laid.by > 2) settleSet(game, laid.spots, kinds, taken ? thrown : null);
    else if (taken && thrown !== null) game.remove([thrown]);
    watch.last = null;
  }
  return true;
}
