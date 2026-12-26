import {TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import {useEffect, useState} from 'react';
import {dealSize, type TableState} from '../engine/table.ts';
import {FLOWER, tileName} from '../engine/tiles.ts';
import {useCamera, type CameraNow} from './camera.ts';
import type {CameraView} from './cameraParts.ts';
import {Line} from './parts.tsx';
import {TileFace} from './TileFace.tsx';

/** What the wearer sees while the camera does the entering. */

export const HINTS: Record<NonNullable<CameraView['hint']>, string> = {
  'look-at-hand': 'Look at your own tiles',
  closer: 'Lean in a little',
  'hold-still': 'Hold still for a moment',
  light: 'More light, please',
};

/** Why the camera is not on, and that play goes on without it. */
export const REASONS: Record<Exclude<CameraNow['status'], 'live'>, [string, string]> = {
  idle: ['Camera is off', 'Pinch Start camera, or enter tiles by hand'],
  requesting: ['Allow the camera', 'It reads your tiles and the table'],
  unavailable: ['No camera here', 'On the glasses it needs Developer Mode'],
  denied: ['Camera not allowed', 'Enter tiles by hand, or try again'],
  busy: ['Camera is in use', 'End the other recording or call first'],
  failed: ['Camera did not start', 'Enter tiles by hand, or try again'],
  unable: ['Cannot read pictures here', 'Enter tiles by hand instead'],
  crashed: ['Reading tiles has stopped', 'Pinch Start camera, or enter tiles by hand'],
};

const TROUBLES: Record<NonNullable<CameraNow['trouble']>, string> = {
  loading: 'The tile reader did not load. Trying again.',
  'no-picture': 'No picture comes. Stop and start it.',
};

/** Shown all the time while the camera is on, and crossed out when it went off in mid-hand. */
export const CameraMark = ({on}: {on: boolean}) => (
  <svg viewBox="0 0 40 28" className="tc-mark" role="img" aria-label={on ? 'Camera on' : 'Camera off'}>
    <path
      d="M4 5h22a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Zm25 7 9-6v16l-9-6" fill="none" stroke={on ? 'var(--tc-white)' : 'var(--tc-amber)'}
      strokeWidth="2.4" strokeLinejoin="round" />
    {on ? <circle cx="15" cy="14" r="5" fill="var(--tc-red)" /> : <path d="M5 26 27 2" stroke="var(--tc-amber)" strokeWidth="3" strokeLinecap="round" />}
  </svg>
);

export function ReadingInfo({camera, table}: {camera: CameraNow; table: TableState}) {
  const size = dealSize(table.house);
  if (camera.trouble) return <><Line size="big">Cannot read yet</Line><Line tone="warn">{TROUBLES[camera.trouble]}</Line></>;
  if (!camera.view) return <><Line size="big">Look at your tiles</Line><Line tone="quiet">Getting ready to read…</Line></>;
  return <><Line size="big">Look at your tiles</Line><Line tone="quiet">{Math.min(size, camera.view.ready - flowersToReplace(camera.view, table))} of {size} read</Line></>;
}

/** Hong Kong hands begin once every flower has been replaced. The camera calls them all by one name. */
const flowersToReplace = (view: CameraView, table: TableState) => table.house.rules === 'hk' ? view.row.filter(({tile}) => tile === FLOWER).length : 0;

/** My tiles as they are being read. A tile that is not clear yet is a dashed question mark. */
export function ReadingRow({view, table}: {view: CameraView | null; table: TableState}) {
  const row = view?.row ?? [];
  return (
    <div className="tc-hand" role="group" aria-label="My tiles so far">
      {row.map(({tile}, index) => (
        <span key={index} className="tc-tile" role="img" aria-label={tile === null ? 'not clear yet' : tileName(tile, table.house.rules)}>
          {tile === null ? <UnclearFace /> : <TileFace tile={tile} />}
        </span>
      ))}
    </div>
  );
}

const UnclearFace = () => (
  <svg viewBox="0 0 40 56" className="tc-face" aria-hidden="true">
    <rect x="2" y="2" width="36" height="52" rx="6" fill="none" stroke="var(--tc-amber)" strokeWidth="2" strokeDasharray="5 4" />
    <text x="20" y="37" textAnchor="middle" fontSize="28" fontWeight="600" fill="var(--tc-amber)">?</text>
  </svg>
);

/** Where the faces are in the picture, so that the wearer knows what the camera has in view. */
export function CameraMap({camera}: {camera: CameraNow}) {
  return (
    <svg viewBox={`-1 -1 102 ${camera.tall + 2}`} className="tc-map" role="img" aria-label={`${camera.faces.length} tiles in view`}>
      <rect width="100" height={camera.tall} rx="4" fill="none" stroke="var(--uit-color-border-primary)" />
      {camera.faces.map((face, index) => (
        <polygon key={index} points={face.corners} fill="none" stroke={face.mine ? 'var(--tc-gold)' : 'var(--tc-white)'} strokeWidth="1" />
      ))}
    </svg>
  );
}

/** Milliseconds after which tiles that are still missing will hardly be read any more. */
const LONG = 10_000;
/** So close to the side of the picture, in shares of a hundred, my row may go on outside. */
const EDGE = 4;

export function Reading({camera, table}: {camera: CameraNow; table: TableState}) {
  const hint = camera.view?.hint;
  const size = dealSize(table.house);
  const short = camera.view !== null && camera.view.ready < size;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!short) return;
    const clock = window.setTimeout(() => setLate(true), LONG);
    return () => { window.clearTimeout(clock); setLate(false); };
  }, [short]);
  // The seat of the last hand is easily forgotten, and then the app would wait for a tile that never comes.
  const oneShort = table.house.seat === 0 && camera.view?.ready === size - 1;
  const flowers = camera.view ? flowersToReplace(camera.view, table) : 0;
  const cut = short && camera.faces.some(({mine, left, right}) => mine && (left < EDGE || right > 100 - EDGE));
  const note = flowers > 0 ? `Put the ${flowers === 1 ? 'flower' : 'flowers'} aside and draw again.`
    : oneShort ? `East starts with ${size} tiles. Not East? Change it in Settings.`
      : cut ? 'Your row leaves the picture. Lean back a little.'
        : late ? 'Tiles missing? Pinch By hand and add them, those of open sets too.' : null;
  return (
    <div className="tc-reading">
      <CameraMap camera={camera} />
      <div className="tc-reading-text">
        {hint ? <Line size="big" tone="gold">{HINTS[hint]}</Line> : null}
        {note ? <Line tone="gold">{note}</Line> : <Line tone="quiet">Play begins by itself once all {size} are read.</Line>}
      </div>
    </div>
  );
}

/** One line under the table while others play. */
export function Following({view}: {view: CameraView | null}) {
  const {trouble} = useCamera();
  return (
    <TextView as="p" textStyle={TextStyle.LABEL} className="tc-line tc-following">
      {trouble ? TROUBLES[trouble] : !view ? 'Getting ready to read…' : view.hint ? HINTS[view.hint] : `${view.onTable} ${view.onTable === 1 ? 'tile' : 'tiles'} seen on the table`}
    </TextView>
  );
}
