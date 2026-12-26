import {InteractableBase} from '@wearables-ui-toolkit/mrbd';
import {useRef, type KeyboardEvent} from 'react';
import {BONUS, EAST, FLOWER, GREEN, JOKER, RED, RED_FIVE, tileName, WHITE} from '../engine/tiles.ts';
import type {HouseRules, RuleSet, Tile} from '../engine/types.ts';
import {focusKey} from './parts.tsx';
import {TileFace} from './TileFace.tsx';

/** Left and right pick a tile, up and down change the suit, pinch adds it. */

const range = (from: number) => Array.from({length: 9}, (_, index) => from + index);
const HONORS = [EAST, EAST + 1, EAST + 2, EAST + 3, RED, GREEN, WHITE];

export function padRows(house: HouseRules): Tile[][] {
  const rows = [range(0), range(9), range(18), HONORS];
  if (house.rules === 'hk') rows.push(Array.from({length: 8}, (_, index) => BONUS + index));
  if (house.rules === 'american') rows.push([FLOWER, JOKER]);
  if (house.rules === 'riichi' && house.redFives) rows.push([RED_FIVE, RED_FIVE + 1, RED_FIVE + 2]);
  return rows;
}

export function TilePad({house, left, onPick}: {
  house: HouseRules;
  /** Copies of this tile not yet accounted for. */
  left: (tile: Tile) => number;
  onPick: (tile: Tile) => void;
}) {
  const rows = padRows(house);
  const rules: RuleSet = house.rules;
  /** Column to return to after passing through a shorter row. */
  const column = useRef(4);

  const move = (event: KeyboardEvent<HTMLElement>, row: number, col: number) => {
    const to = (r: number, c: number) => {
      event.preventDefault();
      focusKey(`pad-${rows[r]![c]}`);
    };
    const width = rows[row]!.length;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const next = (col + (event.key === 'ArrowRight' ? 1 : width - 1)) % width;
      column.current = next;
      to(row, next);
    } else if (event.key === 'ArrowDown' && row < rows.length - 1) {
      to(row + 1, Math.min(column.current, rows[row + 1]!.length - 1));
    } else if (event.key === 'ArrowUp' && row > 0) {
      to(row - 1, Math.min(column.current, rows[row - 1]!.length - 1));
    }
  };

  return (
    <div className="tc-pad" role="group" aria-label="Tiles">
      {rows.map((row, r) => (
        <div key={r} className="tc-pad-row">
          {row.map((tile, c) => {
            const copies = left(tile);
            return (
              <InteractableBase
                key={tile} as="button" type="button" data-key={`pad-${tile}`}
                className={`tc-key${copies === 0 ? ' tc-gone' : ''}`}
                aria-label={`${tileName(tile, rules)}, ${copies} left`}
                onClick={() => onPick(tile)} onKeyDown={(event: KeyboardEvent<HTMLElement>) => move(event, r, c)}>
                <TileFace tile={tile} wide />
              </InteractableBase>
            );
          })}
        </div>
      ))}
    </div>
  );
}
