import {useEffect} from 'react';
import {advise} from '../engine/coach.ts';
import {act, type TableState} from '../engine/table.ts';

/** Kinds I can draw: 27 suit tiles and 7 honours. */
const KINDS = 34;

/**
 * Just before I draw, looks at every tile that may come, one per idle moment. The coach remembers the
 * parts it worked out, so the suggestion is ready when the tile is entered. Stops when the table changes.
 */
export function useThinkAhead(active: boolean, table: TableState): void {
  useEffect(() => {
    // Safari has no idle callbacks; there the coach simply thinks when asked.
    if (!active || typeof requestIdleCallback === 'undefined') return undefined;
    let kind = 0;
    let handle = 0;
    const next = () => {
      const drawn = act(table, {do: 'draw', tile: kind});
      if (drawn.ok) advise(drawn.state);
      kind += 1;
      if (kind < KINDS && !document.hidden) handle = requestIdleCallback(next);
    };
    handle = requestIdleCallback(next);
    return () => cancelIdleCallback(handle);
  }, [active, table]);
}
