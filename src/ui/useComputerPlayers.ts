import {useEffect} from 'react';
import type {TableState} from '../engine/table.ts';
import {advancePractice} from './store.ts';

/** Moves per minute of the computer players: slow enough to follow, quick enough to practise. */
const MOVES_PER_MINUTE = 92;

/** Lets the computer players go on by themselves, but only while the table is on screen. */
export function useComputerPlayers(active: boolean, table: TableState): void {
  useEffect(() => {
    if (!active) return undefined;
    const every = 60_000 / MOVES_PER_MINUTE;
    let clock = 0;
    const stop = () => window.clearInterval(clock);
    const sync = () => {
      stop();
      if (!document.hidden) clock = window.setInterval(advancePractice, every);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [active, table]);
}
