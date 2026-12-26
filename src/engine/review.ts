import {advise, feedback} from './coach.ts';
import type {Decision} from './practice.ts';
import type {TableState} from './table.ts';
import type {Tile} from './types.ts';

export interface Lesson {
  /** The table just before the discard. */
  table: TableState;
  thrown: Tile;
  better: Tile;
  why: string;
  cost: number;
  /** 1 for my first discard. */
  turn: number;
}

/** My costliest discards, worst first. Good discards are never listed. */
export function worstDiscards(decisions: readonly Decision[], most: number): Lesson[] {
  return decisions
    .flatMap(({table, thrown}): Lesson[] => {
      const advice = advise(table);
      const note = feedback(table, advice, thrown);
      const better = advice.win?.score.ok ? advice.win.tile : advice.best?.tile;
      if (note.good || better === undefined) return [];
      return [{table, thrown, better, why: note.why, cost: note.cost, turn: table.turns + 1}];
    })
    .sort((a, b) => b.cost - a.cost || a.turn - b.turn)
    .slice(0, most);
}
