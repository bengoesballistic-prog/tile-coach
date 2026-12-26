import {StrictMode, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createReader, type Reader} from '../../../src/camera/reader.ts';
import {sortSightings} from '../../../src/camera/rows.ts';
import {NOT_A_TILE, type Sighting} from '../../../src/camera/types.ts';
import {tileName} from '../../../src/engine/tiles.ts';
import {TileFace} from '../../../src/ui/TileFace.tsx';

/** Reads one photo exactly as the glasses would and draws what was found. The photo stays in this browser. */

interface Named {
  sighting: Sighting;
  tile: number;
  p: number;
}

interface Reading {
  url: string;
  width: number;
  height: number;
  mine: Named[];
  table: Named[];
  ms: number;
}

/** The glasses see 720 x 1280, so a photo is brought to about that size first. */
const LONG = 1280;

const best = (sighting: Sighting): Named => {
  let tile = 0;
  sighting.odds.forEach((p, index) => { if (index !== NOT_A_TILE && p > sighting.odds[tile]!) tile = index; });
  return {sighting, tile, p: sighting.odds[tile]!};
};

let loading: Promise<Reader> | null = null;
function reader(): Promise<Reader> {
  const get = async (name: string) => {
    const answer = await fetch(new URL(`../app/reader/${name}`, document.baseURI));
    if (!answer.ok) throw new Error(`Could not load ${name}`);
    return answer.arrayBuffer();
  };
  loading ??= Promise.all([get('reader.wasm'), get('finder.tcn'), get('namer.tcn')]).then(([wasm, finder, namer]) => createReader({wasm, finder, namer}));
  return loading;
}

async function read(file: File): Promise<Reading> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, LONG / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const pen = canvas.getContext('2d', {willReadFrequently: true})!;
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const {data, width, height} = pen.getImageData(0, 0, canvas.width, canvas.height);
  const eyes = await reader();
  const from = performance.now();
  const glance = eyes.read(data, width, height, from);
  const ms = performance.now() - from;
  const {mine, table} = sortSightings(glance);
  return {url: canvas.toDataURL('image/jpeg', 0.85), width, height, mine: mine.map(best), table: table.map(best), ms};
}

function outline({x, y, w, h, angle, skew}: Sighting): string {
  const [ax, ay] = [Math.cos(angle - skew / 2) * w / 2, Math.sin(angle - skew / 2) * w / 2];
  const [bx, by] = [-Math.sin(angle + skew / 2) * h / 2, Math.cos(angle + skew / 2) * h / 2];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => `${x + u! * ax + v! * bx},${y + u! * ay + v! * by}`).join(' ');
}

const Tiles = ({title, tiles}: {title: string; tiles: Named[]}) => (
  <section className="found">
    <p>{title}: {tiles.length}</p>
    <div className="tiles">
      {tiles.map(({tile, p}, index) => <span key={index} className={p < 0.8 ? 'doubt' : ''} role="img" aria-label={tileName(tile, 'riichi')}><TileFace tile={tile} /></span>)}
    </div>
  </section>
);

function Page() {
  const [reading, setReading] = useState<Reading | null>(null);
  const [message, setMessage] = useState('');
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setMessage('Reading…');
    try {
      setReading(await read(file));
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'This photo could not be read');
    }
  };
  return (
    <main>
      <h1>Check a photo of your tiles</h1>
      <p>Take a photo from where your eyes would be: your own tiles standing in a row, thrown tiles on the table. It stays in this browser.</p>
      <label className="pick">Take or choose a photo<input type="file" accept="image/*" onChange={event => void pick(event.target.files?.[0])} /></label>
      {message && <p role="status">{message}</p>}
      {reading && (
        <>
          <div className="picture">
            <img src={reading.url} alt="Your photo" />
            <svg viewBox={`0 0 ${reading.width} ${reading.height}`} aria-hidden="true">
              {[...reading.mine, ...reading.table].map(({sighting, p}, index) => (
                <polygon key={index} points={outline(sighting)} fill="none" strokeWidth={reading.width / 320} stroke={index < reading.mine.length ? '#ffd84d' : p < 0.8 ? '#ffb340' : '#ffffff'} />
              ))}
            </svg>
          </div>
          <Tiles title="My hand" tiles={reading.mine} />
          <Tiles title="On the table" tiles={reading.table} />
          <p>Faded tiles are guesses. Read in {Math.round(reading.ms)} ms.</p>
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Page /></StrictMode>);
