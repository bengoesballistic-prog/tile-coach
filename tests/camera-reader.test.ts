import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {createReader, isPlain, openKernels, openNetwork, shared, type Peek, type ReaderFiles} from '../src/camera/reader.ts';
import {ANSWERS, LOOK, type Glance, type Sighting} from '../src/camera/types.ts';
import {changed, kernelFile, newPace} from '../src/camera/worker.ts';

/** Answers worked out in Python by tools/reader/known.py. */
const known = JSON.parse(readFileSync(new URL('./known/reader.json', import.meta.url), 'utf8')) as {
  layers: {file: string; height: number; width: number; input: string; output: string};
  finder: string;
  namer: string;
  /** A picture that is shrunk for the finder and one that is enlarged. */
  pictures: Drawn[];
};

interface Drawn {
  width: number;
  height: number;
  spots: number[][];
  /** For every tile: x y w h angle skew score standing, then the odds, then the look. */
  tiles: string[];
}

const bytes = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));
const file = (text: string) => bytes(text).buffer;
const floats = (text: string) => new Float32Array(file(text));
const wasm = (name: string) => Uint8Array.from(readFileSync(new URL(`../public/reader/${name}`, import.meta.url))).buffer;
const files = (name: string): ReaderFiles => ({wasm: wasm(name), finder: file(known.finder), namer: file(known.namer)});

/** The picture known.py draws. */
function picture({width, height, spots}: Drawn): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
    const spot = spots.filter(([sx, sy, size]) => x >= sx! && x < sx! + size! && y >= sy! && y < sy! + size!).at(-1);
    rgba[(y * width + x) * 4 + c] = spot ? spot[3 + c]! : 40 + ((x * 7 + y * 13 + c * 29) ^ (x * y >> 4)) % 90;
  }
  return rgba;
}

const largest = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a, (value, index) => Math.abs(value - b[index]!)).reduce((x, y) => Math.max(x, y), 0);

describe.each(['reader.wasm', 'reader-relaxed.wasm'])('%s', name => {
  it('agrees with Python on every kind of layer', async () => {
    const {file: network, height, width, input, output} = known.layers;
    const room = await openKernels(wasm(name));
    const {row, input: at, answers, run} = openNetwork(room, file(network), 'known').fit(height, width, 1);
    const [colours, wanted] = [bytes(input), floats(output)];
    const memory = new Float32Array(room.kernels.memory.buffer);
    for (let c = 0; c < 3; c++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) memory[at / 4 + y * row + x * 3 + c] = colours[(c * height + y) * width + x]! / 64 - 2;
    run(1);
    const answer = answers['']!;
    const got = [];
    for (let c = 0; c < answer.count; c++) for (let y = 0; y < answer.height; y++) for (let x = 0; x < answer.width; x++) got.push(memory[answer.at / 4 + y * answer.row + x * answer.channels + c]!);
    expect(got.length).toBe(wanted.length);
    expect(largest(got, wanted)).toBeLessThan(1e-5 * (Math.max(...wanted) - Math.min(...wanted)));
  });

  it('finds, cuts and names tiles as Python does', async () => {
    const reader = await createReader(files(name));
    for (const drawn of known.pictures) {
      const {width, height} = drawn;
      const glance = reader.read(picture(drawn), width, height, 5);
      expect(glance).toMatchObject({at: 5, width, height});
      const wanted = drawn.tiles.map(floats);
      expect(wanted.length).toBeGreaterThan(1);
      expect(wanted.length).toBeLessThanOrEqual(drawn.spots.length);
      expect(glance.sightings.length).toBe(wanted.length);
      for (const tile of wanted) {
        const [x, y, w, h, angle, skew, score, standing] = tile;
        const seen = glance.sightings.find(sighting => Math.hypot(sighting.x - x!, sighting.y - y!) < 1)!;
        expect(largest([seen.x, seen.y, seen.w, seen.h], [x!, y!, w!, h!])).toBeLessThan(0.05);
        expect(largest([seen.angle, seen.skew, seen.score, seen.standing], [angle!, skew!, score!, standing!])).toBeLessThan(0.005);
        expect(largest(seen.odds, tile.subarray(8, 8 + ANSWERS))).toBeLessThan(0.02);
        expect(largest(seen.look, tile.subarray(8 + ANSWERS, 8 + ANSWERS + LOOK))).toBeLessThan(0.01);
      }
    }
  });
});

describe('a white dragon without a frame', () => {
  /** A face of 32 x 44 with a bar of ink down the middle, on a tile that lies half in the shade. */
  const face = (ink: number, shade: number) => {
    const [row, cut] = [100, new Float32Array(100 * 44)];
    for (let y = 0; y < 44; y++) for (let x = 0; x < 32; x++) for (let c = 0; c < 3; c++) {
      cut[y * row + x * 3 + c] = x >= 16 - ink / 2 && x < 16 + ink / 2 && y > 8 && y < 36 ? 0.4 : y > 22 ? shade : 1;
    }
    return isPlain(cut, row);
  };

  it('is an empty face, even when the light falls unevenly', () => {
    expect(face(0, 1)).toBe(true);
    expect(face(0, 0.85)).toBe(true);
  });

  it('is not a face with a thin stroke on it', () => {
    expect(face(2, 1)).toBe(false);
    expect(face(8, 1)).toBe(false);
  });
});

describe('reader', () => {
  it('reads pictures of changing sizes, one after the other', async () => {
    const reader = await createReader(files('reader.wasm'));
    const drawn = known.pictures[0]!;
    const {width, height} = drawn;
    const first = reader.read(picture(drawn), width, height, 0);
    expect(reader.read(new Uint8ClampedArray(640 * 480 * 4), 480, 640, 1).sightings).toEqual([]);
    expect(reader.read(new Uint8ClampedArray(4 * 8 * 8), 8, 8, 2)).toMatchObject({width: 8, height: 8, sightings: []});
    expect({...reader.read(picture(drawn), width, height, 0)}).toEqual(first);
  });

  it('tells light from dark and crisp from smeared', async () => {
    const reader = await createReader(files('reader.wasm'));
    const [width, height] = [320, 240];
    const draw = (value: (x: number, y: number) => number) => {
      const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.fill(value(x, y), (y * width + x) * 4, (y * width + x) * 4 + 3);
      return rgba;
    };
    const board = (x: number, y: number) => (Math.floor(x / 23) + Math.floor(y / 29)) % 2 ? 220 : 40;
    // A step of the head while the picture was taken: every place shows a stretch of the board.
    const moved = (length: number) => (x: number, y: number) => Array.from({length}, (_, i) => board(x + i, y)).reduce((a, b) => a + b, 0) / length;
    const peek = (picture: Uint8ClampedArray) => {
      reader.room(width, height).set(picture);
      return reader.peek();
    };
    const [crisp, slightly, smeared] = [1, 3, 12].map(length => peek(draw(moved(length))).sharp);
    expect(crisp).toBe(1);
    expect(slightly).toBeGreaterThan(0.9);
    expect(smeared).toBeLessThan(0.1);
    expect(peek(draw(() => 51)).light).toBeCloseTo(0.2, 2);
    expect(peek(draw(() => 255))).toMatchObject({light: 1, across: 40});
  });

  it('says what is wrong with a broken file', async () => {
    const good = files('reader.wasm');
    const cut = (from: ArrayBuffer, share: number) => from.slice(0, Math.round(from.byteLength * share));
    await expect(createReader({...good, finder: new ArrayBuffer(500)})).rejects.toThrow('finder.tcn: not a Tile Coach network');
    await expect(createReader({...good, finder: cut(good.finder, 0.9)})).rejects.toThrow('finder.tcn: the file is cut off');
    await expect(createReader({...good, namer: cut(good.namer, 0.01)})).rejects.toThrow('namer.tcn');
    await expect(createReader({...good, namer: good.finder})).rejects.toThrow('namer.tcn: the header has no number "temperature"');
    const text = new TextDecoder('latin1').decode(good.finder);
    const altered = (from: string, to: string) => Uint8Array.from(text.replace(from, to), letter => letter.charCodeAt(0)).buffer;
    await expect(createReader({...good, finder: altered('"op":"up"', '"op":"oh"')})).rejects.toThrow('unknown kind "oh"');
    await expect(createReader({...good, finder: altered('"k":3', '"k":4')})).rejects.toThrow('a filter the reader does not know');
    await expect(createReader({...good, finder: altered('"in":8', '"in":9')})).rejects.toThrow('does not fit the layer above it');
  });
});

describe('shared', () => {
  const face = (change: Partial<Sighting>): Sighting => ({x: 100, y: 100, w: 30, h: 40, angle: 0, skew: 0, score: 1, standing: 0, odds: new Float32Array(ANSWERS), look: new Float32Array(LOOK), ...change});

  it('measures what two faces have in common', () => {
    expect(shared(face({}), face({}))).toBeCloseTo(1);
    expect(shared(face({}), face({x: 115}))).toBeCloseTo(0.5);
    expect(shared(face({}), face({x: 131}))).toBe(0);
    expect(shared(face({}), face({x: 115, y: 120}))).toBeCloseTo(0.25);
    expect(shared(face({}), face({angle: Math.PI}))).toBeCloseTo(1);
    expect(shared(face({}), face({angle: Math.PI / 2}))).toBeCloseTo(0.75);
    expect(shared(face({}), face({w: 10, h: 10, angle: 0.7, skew: 0.2}))).toBeCloseTo(1);
    const [one, other] = [face({angle: 0.4, skew: 0.3}), face({x: 110, y: 90, angle: -0.8, skew: -0.2, w: 26})];
    expect(shared(one, other)).toBeCloseTo(shared(other, one), 5);
  });
});

describe('worker', () => {
  const [across, down] = [90, 160];
  /** What `peek` says of a green table with rows of ivory tiles, 36 x 44 pixels and 4 apart, moved by a few pixels. */
  function peek({tiles = 12, shift = 0, light = 1, sharp = 0.8, noise = 0}): Peek {
    const small = new Uint8Array(across * down);
    const [wide, high] = [40, 48];
    const inside = (from: number, period: number) => Array.from({length: 8}, (_, i) => (from + i) % period < period - 4 ? 1 : 0).reduce((a: number, b) => a + b, 0) / 8;
    for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
      const [px, py] = [x * 8 + shift, y * 8 + shift - 480];
      const [column, row] = [Math.floor(px / wide), Math.floor(py / high)];
      const covered = py >= 0 && column < 15 && row * 15 + column < tiles ? inside(px, wide) * inside(py, high) : 0;
      small[y * across + x] = Math.min(255, (70 + 150 * covered + (x * 7 + y * 3) % 5 * noise) * light);
    }
    return {small, across, light: small.reduce((a, b) => a + b, 0) / small.length / 255, sharp};
  }
  const glance = (at: number, answers: number[]): Glance => ({
    at, width: 720, height: 1280, sharp: 1, light: 1,
    sightings: answers.map(answer => ({x: 0, y: 0, w: 1, h: 1, angle: 0, skew: 0, score: 1, standing: 0, odds: new Float32Array(ANSWERS).fill(0.001).fill(0.9, answer, answer + 1), look: new Float32Array(LOOK)})),
  });

  it('sees a new tile, but not a head that is not quite still or a lamp', () => {
    const before = peek({});
    expect(changed(before, peek({}))).toBe(false);
    expect(changed(before, peek({shift: 5, noise: 1}))).toBe(false);
    expect(changed(before, peek({light: 0.8}))).toBe(false);
    expect(changed(before, peek({tiles: 13}))).toBe(true);
    expect(changed(before, peek({tiles: 11}))).toBe(true);
    expect(changed(before, {...peek({}), across: 45})).toBe(true);
  });

  it('reads what is new, at most twice a second, rests as long as it works, and still reads every 1.5 seconds on slow glasses', () => {
    const pace = newPace();
    expect(pace.worth(peek({}), 0)).toBe(true);
    pace.done(glance(0, [1, 2]), 100);
    expect(pace.rest).toBe(400);
    expect(pace.worth(peek({tiles: 13}), 500)).toBe(true);
    pace.done(glance(500, [1, 2, 3]), 700);
    expect(pace.rest).toBe(700);
    pace.done(glance(2000, [1, 2]), 1100);
    expect(pace.rest).toBe(400);
  });

  it('leaves a still view alone for a while', () => {
    const pace = newPace();
    pace.worth(peek({}), 0);
    pace.done(glance(0, [1]), 100);
    expect(pace.worth(peek({}), 500)).toBe(false);
    expect(pace.rest).toBeLessThan(400);
    expect(pace.worth(peek({}), 1500)).toBe(false);
    expect(pace.worth(peek({}), 2100)).toBe(true);
  });

  it('waits for a crisp picture, but not for ever', () => {
    const pace = newPace();
    pace.worth(peek({}), 0);
    pace.done(glance(0, [1]), 100);
    expect(pace.worth(peek({tiles: 13, sharp: 0.2}), 500)).toBe(false);
    expect(pace.rest).toBeLessThan(150);
    expect(pace.worth(peek({tiles: 13, sharp: 0.7}), 600)).toBe(true);
    pace.done(glance(600, [1]), 100);
    expect(pace.worth(peek({tiles: 14, sharp: 0.02}), 1500)).toBe(false);
    expect(pace.worth(peek({tiles: 14, sharp: 0.02}), 2200)).toBe(true);
  });

  it('slows down while the same tiles are seen again and again', () => {
    const pace = newPace();
    for (let at = 0; at <= 14_000; at += 500) pace.done(glance(at, [4, 5]), 100);
    expect(pace.rest).toBe(900);
    pace.done(glance(14_500, [4, 5, 6]), 100);
    expect(pace.rest).toBe(400);
  });

  it('picks kernels this engine can run', async () => {
    expect(['reader.wasm', 'reader-relaxed.wasm']).toContain(kernelFile());
    expect(WebAssembly.validate(wasm(kernelFile()))).toBe(true);
    expect(WebAssembly.validate(wasm('reader-relaxed.wasm'))).toBe(kernelFile() === 'reader-relaxed.wasm');
  });
});
