import {InteractableBase, TextColor, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import type {KeyboardEvent, ReactNode} from 'react';
import {memo, useLayoutEffect, useRef} from 'react';
import {sortTiles, tileName} from '../engine/tiles.ts';
import type {Kind, Meld, RuleSet, Tile} from '../engine/types.ts';
import {moveFocus} from './moveFocus.ts';
import {returnTarget} from './nav.ts';
import {TileFace} from './TileFace.tsx';

/** A whole screen. Swipes move between its controls. */
export function Screen({name, title, children, onSwipe, ...data}: {
  name: string; title?: string; children: ReactNode; onSwipe?: () => void; 'data-phase'?: string; 'data-drawn'?: string;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key.startsWith('Arrow')) onSwipe?.();
    moveFocus(event);
  };
  return (
    <main className="tc-screen" data-screen={name} onKeyDown={onKeyDown} {...data}>
      {title !== undefined && <TextView as="h1" textStyle={TextStyle.BODY2_EMPHASIZED} className="tc-title">{title}</TextView>}
      {children}
    </main>
  );
}

const byKey = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`);

/**
 * Puts focus on one control when a screen or phase appears, or back on the one that was left. Parts of
 * the table are drawn a moment later, so it tries again when `drawn` changes, but only until it worked.
 * `complete` says that nothing more will come: then any control is better than none.
 */
export function useStartFocus(key: string, phase: string, drawn?: unknown, complete = true): void {
  const returning = useRef<string | null | undefined>(undefined);
  const settled = useRef<string | null>(null);
  useLayoutEffect(() => {
    // The control that had focus may be gone.
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (settled.current === phase && !(lost && complete)) return undefined;
    if (returning.current === undefined) returning.current = returnTarget();
    const target = returning.current ?? key;
    const element = byKey(target) ?? byKey(key) ?? (complete ? document.querySelector<HTMLElement>('.tc-screen [data-key]') : null);
    if (!element) return undefined;
    element.focus({preventScroll: true});
    settled.current = phase;
    returning.current = null;
    // The toolkit may pick its own first control right after mount.
    const later = requestAnimationFrame(() => {
      if (element.isConnected && document.activeElement !== element) element.focus({preventScroll: true});
    });
    return () => cancelAnimationFrame(later);
    // Only a new phase moves the focus; `key` may change while the wearer looks around.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, drawn, complete]);
}

export const focusKey = (key: string) => byKey(key)?.focus({preventScroll: true});

export type Tone = 'plain' | 'quiet' | 'good' | 'warn' | 'gold' | 'risky';

/** The toolkit sets text colour itself, so ours goes on the element. */
export const ink = (tone: Tone) => {
  const colour = {plain: undefined, quiet: undefined, good: 'var(--tc-green)', warn: 'var(--tc-amber)', gold: 'var(--tc-gold)', risky: 'var(--tc-red)'}[tone];
  return colour ? {style: {color: colour}} : {};
};

export function Line({children, tone = 'plain', size = 'normal'}: {children: ReactNode; tone?: Tone; size?: 'normal' | 'big' | 'small'}) {
  const style = size === 'big' ? TextStyle.BODY2_EMPHASIZED : size === 'small' ? TextStyle.META2 : TextStyle.LABEL;
  return (
    <TextView as="p" textStyle={style} className="tc-line" {...ink(tone)} {...(tone === 'quiet' ? {textColor: TextColor.SECONDARY} : {})}>
      {children}
    </TextView>
  );
}

/** Small tiles with a count: what helps, or what wins. */
export function Counts({items, most = 8}: {items: {kind: Kind; left: number}[]; most?: number}) {
  const shown = items.slice(0, most);
  return (
    <div className="tc-counts">
      {shown.map(({kind, left}) => (
        <span key={kind} className="tc-count">
          <TileFace tile={kind} />
          <TextView as="span" textStyle={TextStyle.META2_EMPHASIZED}>×{left}</TextView>
        </span>
      ))}
      {items.length > shown.length && <TextView as="span" textStyle={TextStyle.META2}>+{items.length - shown.length} more</TextView>}
    </div>
  );
}

/** A set on the table in little space: pungs and kongs as one tile with a count. */
export function MeldBox({meld, rules}: {meld: Meld; rules: RuleSet}) {
  const label = `${meld.type === 'ckong' ? 'concealed kong' : meld.type}, ${tileName(meld.tiles[0]!, rules)}`;
  const same = meld.type !== 'chow';
  const natural = meld.tiles.find(tile => tile !== 35) ?? 35;
  const jokers = meld.tiles.filter(tile => tile === 35).length;
  return (
    <span className="tc-meld" role="img" aria-label={label}>
      {same ? <TileFace tile={natural} /> : meld.tiles.map((tile, index) => <TileFace key={index} tile={tile} />)}
      {same && <TextView as="span" textStyle={TextStyle.META2_EMPHASIZED}>×{meld.tiles.length}{jokers > 0 ? 'J' : ''}</TextView>}
    </span>
  );
}

export interface HandTile {
  tile: Tile;
  key: string;
}

/** My tiles in order. A tile keeps its key when others come and go, so only what changed is drawn again. */
export function inOrder(concealed: readonly Tile[]): HandTile[] {
  const copies = new Map<Tile, number>();
  return sortTiles(concealed).map(tile => {
    const copy = copies.get(tile) ?? 0;
    copies.set(tile, copy + 1);
    return {tile, key: `h-${tile}-${copy}`};
  });
}

const TileButton = memo(function TileButton({tile, name, className, k, onPick, onLook}: {
  tile: Tile; name: string; className: string; k: string; onPick: (tile: Tile) => void; onLook?: ((tile: Tile) => void) | undefined;
}) {
  return (
    <InteractableBase
      as="button" type="button" className={className} aria-label={name} data-key={k} data-tile={tile}
      onClick={() => onPick(tile)} onFocus={() => onLook?.(tile)}>
      <TileFace tile={tile} />
    </InteractableBase>
  );
});

/** My concealed tiles in one row, then my sets. */
export const HandRow = memo(function HandRow({tiles, melds, rules, lifted, marked, drawnKey, onPick, onLook, label}: {
  tiles: HandTile[];
  melds: Meld[];
  rules: RuleSet;
  /** The suggestion: raised and glowing. */
  lifted?: Tile | null;
  /** Review: the tile that was thrown. */
  marked?: Tile | null;
  drawnKey?: string | null;
  onPick?: (tile: Tile) => void;
  onLook?: (tile: Tile) => void;
  label: string;
}) {
  let liftedDone = false;
  let markedDone = false;
  return (
    <div className="tc-hand" role="group" aria-label={label}>
      {tiles.map(({tile, key}, index) => {
        const before = tiles[index - 1];
        const gap = before !== undefined && Math.floor(Math.min(before.tile, 30) / 9) !== Math.floor(Math.min(tile, 30) / 9) && tile < 36 && before.tile < 36;
        const isLifted = lifted === tile && !liftedDone;
        if (isLifted) liftedDone = true;
        const isMarked = marked === tile && !markedDone;
        if (isMarked) markedDone = true;
        const className = `tc-tile${gap ? ' tc-gap' : ''}${isLifted ? ' tc-lifted' : ''}${isMarked ? ' tc-marked' : ''}${drawnKey === key ? ' tc-drawn' : ''}`;
        const name = `${tileName(tile, rules)}${isLifted ? ', suggested' : ''}`;
        if (!onPick) return <span key={key} className={className} role="img" aria-label={name}><TileFace tile={tile} /></span>;
        return <TileButton key={key} k={isLifted ? 'suggested' : key} tile={tile} name={name} className={className} onPick={onPick} onLook={onLook} />;
      })}
      {melds.map((meld, index) => <MeldBox key={index} meld={meld} rules={rules} />)}
    </div>
  );
});

/** One control in a row of choices. Plain outline, glowing when focused. */
export function Choice({k, label, children, onPick, className = '', selected, onFocus, onKeyDown}: {
  k: string; label: string; children: ReactNode; onPick: () => void; className?: string; selected?: boolean;
  onFocus?: () => void; onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  return (
    <InteractableBase
      as="button" type="button" data-key={k} aria-label={label} className={`tc-choice ${className}${selected ? ' tc-selected' : ''}`}
      {...(selected === undefined ? {} : {'aria-pressed': selected})}
      onClick={onPick} {...(onFocus ? {onFocus} : {})} {...(onKeyDown ? {onKeyDown} : {})}>
      {children}
    </InteractableBase>
  );
}
