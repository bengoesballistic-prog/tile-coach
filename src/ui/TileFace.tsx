import type {CSSProperties} from 'react';
import {BONUS, EAST, FLOWER, GREEN, isBonus, isRedFive, JOKER, kindOf, rankOf, RED, suitOf, WHITE} from '../engine/tiles.ts';
import type {Tile} from '../engine/types.ts';
import {GLYPHS} from './glyphs.ts';

/** Outline tiles: number and colour say the suit, and so does the mark, so colour is never needed alone. */

const WIND_LETTERS = ['E', 'S', 'W', 'N'] as const;
const WIND_GLYPHS = [GLYPHS.east, GLYPHS.south, GLYPHS.west, GLYPHS.north] as const;

export function tileColour(tile: Tile): string {
  if (isRedFive(tile)) return 'var(--tc-red)';
  const kind = kindOf(tile);
  if (kind === JOKER) return 'var(--tc-gold)';
  if (kind === FLOWER) return 'var(--tc-pink)';
  if (kind === RED) return 'var(--tc-red)';
  if (kind === GREEN) return 'var(--tc-green)';
  if (kind >= EAST) return 'var(--tc-white)';
  return ['var(--tc-red)', 'var(--tc-green)', 'var(--tc-blue)'][suitOf(kind)]!;
}

function Glyph({path, x, y, size}: {path: string; x: number; y: number; size: number}) {
  return <path d={path} fill="currentColor" transform={`translate(${x - size / 2} ${y - size / 2}) scale(${size / 100})`} />;
}

function SuitMark({suit, x, y}: {suit: number; x: number; y: number}) {
  if (suit === 0) return <Glyph path={GLYPHS.wan} x={x} y={y} size={18} />;
  if (suit === 1) {
    return (
      <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
        {[-5, 0, 5].map(step => <path key={step} d={`M${x + step} ${y - 7}v5.5M${x + step} ${y + 1.5}v5.5`} />)}
      </g>
    );
  }
  return (
    <g>
      <circle cx={x} cy={y} r="6.8" fill="none" stroke="currentColor" strokeWidth="2.4" />
      <circle cx={x} cy={y} r="2.4" fill="currentColor" />
    </g>
  );
}

function Letter({text, x, y, size = 27}: {text: string; x: number; y: number; size?: number}) {
  return <text x={x} y={y} fontSize={size} fontWeight="700" textAnchor="middle" fill="currentColor">{text}</text>;
}

/** The face without its outline. `wide` lays number and mark side by side for the pad. */
function Face({tile, wide}: {tile: Tile; wide: boolean}) {
  const kind = kindOf(tile);
  const [w, h] = wide ? [56, 44] : [36, 54];
  const [cx, cy] = [w / 2, h / 2];
  if (isBonus(tile)) {
    const index = tile - BONUS;
    return (
      <>
        <Letter text={String((index % 4) + 1)} x={wide ? 17 : cx} y={wide ? 31 : 27} />
        <g fill="none" stroke="currentColor" strokeWidth="2.2" transform={`translate(${wide ? 39 : cx} ${wide ? cy : 41})`}>
          {index < 4
            ? [0, 72, 144, 216, 288].map(turn => <circle key={turn} cx="0" cy="-4.4" r="3" transform={`rotate(${turn})`} />)
            : <path d="M-7 5C-7-4 0-8 7-7 7 1 3 7-7 5ZM-7 5 2-2" />}
        </g>
      </>
    );
  }
  if (kind === JOKER) return <><Letter text="J" x={wide ? 18 : cx} y={wide ? 32 : 28} /><Star x={wide ? 39 : cx} y={wide ? cy : 42} /></>;
  if (kind === FLOWER) {
    return (
      <g fill="none" stroke="currentColor" strokeWidth="2.6" transform={`translate(${cx} ${cy}) scale(1.7)`}>
        {[0, 72, 144, 216, 288].map(turn => <circle key={turn} cx="0" cy="-5" r="3.4" transform={`rotate(${turn})`} />)}
      </g>
    );
  }
  if (kind === WHITE) {
    return <rect x={wide ? 17 : 9} y={wide ? 9 : 13} width={wide ? 22 : 18} height={wide ? 26 : 28} rx="3" fill="none" stroke="currentColor" strokeWidth="3" />;
  }
  if (kind >= RED) return <Glyph path={kind === RED ? GLYPHS.red : GLYPHS.green} x={cx} y={cy} size={30} />;
  if (kind >= EAST) {
    return (
      <>
        <Letter text={WIND_LETTERS[kind - EAST]!} x={wide ? 16 : cx} y={wide ? 31 : 28} size={wide ? 24 : 27} />
        <Glyph path={WIND_GLYPHS[kind - EAST]!} x={wide ? 41 : cx} y={wide ? cy : 41} size={18} />
      </>
    );
  }
  return (
    <>
      <Letter text={String(rankOf(kind))} x={wide ? 17 : cx} y={wide ? 32 : 28} />
      <SuitMark suit={suitOf(kind)} x={wide ? 39 : cx} y={wide ? cy : 41} />
      {isRedFive(tile) && <circle cx={w - 7} cy="8" r="3.4" fill="currentColor" />}
    </>
  );
}

function Star({x, y}: {x: number; y: number}) {
  return <path fill="currentColor" transform={`translate(${x} ${y}) scale(0.8)`} d="M0-9 2.6-3 9-2.6 4 1.6 5.6 8 0 4.4-5.6 8-4 1.6-9-2.6-2.6-3Z" />;
}

export function TileFace({tile, wide = false, className = '', style}: {tile: Tile; wide?: boolean; className?: string; style?: CSSProperties}) {
  const [w, h] = wide ? [56, 44] : [36, 54];
  return (
    <svg className={`tc-face ${className}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{color: tileColour(tile), ...style}}>
      <rect className="tc-outline" x="1.5" y="1.5" width={w - 3} height={h - 3} rx="6" fill="none" stroke="currentColor" strokeWidth="2" />
      <Face tile={tile} wide={wide} />
    </svg>
  );
}
