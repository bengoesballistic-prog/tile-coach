import {ANSWERS, LOOK, NOT_A_TILE, WHITE_SEEN, type Glance, type Sighting} from './types.ts';

/**
 * Turns one camera picture into named tiles. No DOM and no clock, so it runs in a worker and in Node alike.
 *
 * The arithmetic is done by tools/reader/reader.c. This file lays out the kernels' memory, turns the networks' files into steps
 * for them, and decides what the numbers mean. All sizes that belong to a network come from its file.
 */

export interface ReaderFiles {
  wasm: ArrayBuffer;
  finder: ArrayBuffer;
  namer: ArrayBuffer;
}

export interface Reader {
  read(rgba: Uint8ClampedArray, width: number, height: number, at: number): Glance;
  /** Room for the pixels of the next picture, four bytes each: whoever writes them here saves a copy. Ask anew for every picture. */
  room(width: number, height: number): Uint8Array;
  /** A look at the picture in the room that costs next to nothing, to decide whether it is worth reading. */
  peek(): Peek;
  /** Reads the picture in the room. */
  readRoom(at: number): Glance;
  /** What the parts of the last reading took, by the clock that was handed in. */
  spent: Spent;
}

export interface Peek {
  light: number;
  sharp: number;
  /** Brightness of cells of 8 x 8 pixels, 0..255, line by line. */
  small: Uint8Array;
  across: number;
}

export interface Spent {
  look: number;
  shrink: number;
  find: number;
  cut: number;
  name: number;
}

// --- the kernels and their memory ------------------------------------------------------------------------------------

export interface Kernels {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  run(steps: number, count: number, pictures: number): void;
  pack(weights: number, scales: number, outputs: number, inputs: number, stored: number, size: number, to: number): void;
  packWinograd(weights: number, scales: number, outputs: number, inputs: number, stored: number, to: number): void;
  packEach(weights: number, scales: number, channels: number, taps: number, together: number, to: number): void;
  shrink(rgba: number, w: number, h: number, to: number, row: number, width: number, height: number, wide: number, tall: number, scale: number, shift: number): void;
  cut(rgba: number, w: number, h: number, x: number, y: number, ax: number, ay: number, bx: number, by: number, fine: number, bright: number, floor: number, tint: number, clip: number, mid: number, scale: number): void;
  paste(to: number, row: number, flip: number): void;
  small(rgba: number, w: number, h: number, to: number): void;
  crisp(rgba: number, w: number, h: number, least: number): number;
}

/** The kernels with everything above their own tables free to hand out. */
export interface Room {
  kernels: Kernels;
  take(bytes: number): number;
  /** Forgets everything taken since `top` was read. */
  top: number;
}

const PAGE = 65536;
const FLOAT = 4;
const upTo = (n: number, step: number) => Math.ceil(n / step) * step;

const isKernels = (exports: object): exports is Kernels => 'cut' in exports && '__heap_base' in exports;

export async function openKernels(wasm: ArrayBuffer): Promise<Room> {
  const {instance: {exports: kernels}} = await WebAssembly.instantiate(wasm, {});
  if (!isKernels(kernels)) throw new Error('This is not the reader.');
  const room: Room = {
    kernels,
    top: Number(kernels.__heap_base.value),
    take(bytes) {
      const at = upTo(room.top, 64);
      room.top = at + bytes;
      // The kernels fetch a little ahead, so some space must follow the last thing.
      const missing = room.top + 256 - kernels.memory.buffer.byteLength;
      if (missing > 0) kernels.memory.grow(Math.ceil(missing / PAGE));
      return at;
    },
  };
  return room;
}

// Growing the memory detaches old views, so views are made where they are used.
const floatsAt = ({kernels}: Room, at: number, count: number) => new Float32Array(kernels.memory.buffer, at, count);
const bytesAt = ({kernels}: Room, at: number, count: number) => new Uint8Array(kernels.memory.buffer, at, count);

// --- a network ---------------------------------------------------------------------------------------------------------

const OPS = ['conv', 'dw', 'pw', 'keep', 'up', 'head', 'pool', 'dense'] as const;

interface Layer {
  op: typeof OPS[number];
  in: number;
  out: number;
  k: number;
  stride: number;
  add: boolean;
  name: string;
  /** Where weights, scales and biases start in the kernels' memory. */
  w: number;
  s: number;
  b: number;
}

type Header = Record<string, unknown>;

/** A picture inside the kernels' memory. Rows are counted in floats and have EDGE empty places at both ends. */
interface Picture {
  height: number;
  width: number;
  channels: number;
  row: number;
  bytes: number;
  /** The steps between which it is needed. */
  first: number;
  last: number;
  at: number;
}

/** The numbers of one place are `channels` apart, those of one line `row`. */
export interface Answer {
  at: number;
  height: number;
  width: number;
  channels: number;
  row: number;
  /** Numbers per place that mean something. */
  count: number;
}

/** A network with room for pictures of one size. */
export interface Fitted {
  /** Where the first number of the first picture goes. A picture is height x row floats; three per place. */
  input: number;
  row: number;
  height: number;
  width: number;
  answers: Record<string, Answer>;
  run(pictures: number): void;
}

export interface Network {
  header: Header;
  /** Pictures must be a multiple of this wide and high. */
  multiple: number;
  fit(height: number, width: number, pictures: number): Fitted;
}

/** As in reader.c. */
const EDGE = 2;
const LARGEST = 5;
const WIDEST = 256;
const STEP = 16;
const CONV = 0;
const WINOGRAD = 1;
const DW = 2;
const UP = 3;
const POOL = 4;

function wrong(file: string, why: string): never {
  throw new Error(`${file}: ${why}`);
}

export function numberIn(header: Header, key: string, file: string, otherwise?: number): number {
  const value = header[key] ?? otherwise;
  return typeof value === 'number' && Number.isFinite(value) ? value : wrong(file, `the header has no number "${key}"`);
}

function parse(room: Room, file: ArrayBuffer, name: string): {header: Header; layers: Layer[]; end: number} {
  if (file.byteLength < 16 || new TextDecoder().decode(new Uint8Array(file, 0, 4)) !== 'TCN1') wrong(name, 'not a Tile Coach network');
  const size = new DataView(file).getUint32(4, true);
  if (8 + size > file.byteLength) wrong(name, 'the file is cut off');
  let header: Header;
  try {
    header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, size))) as Header;
  } catch {
    return wrong(name, 'the header cannot be read');
  }
  if (typeof header !== 'object' || header === null || !Array.isArray(header.layers) || header.layers.length === 0) return wrong(name, 'the header lists no layers');
  const body = file.byteLength - 8 - size;
  const start = room.take(body);
  bytesAt(room, start, body).set(new Uint8Array(file, 8 + size));

  let channels = 3;
  let pooled = 0;
  const layers = (header.layers as Header[]).map((row, index): Layer => {
    const where = `${name}, layer ${index}`;
    const op = OPS.find(known => known === row.op) ?? wrong(where, `unknown kind "${String(row.op)}"`);
    const whole = (key: string, otherwise?: number) => {
      const value = numberIn(row, key, where, otherwise);
      return Number.isInteger(value) && value >= 0 ? value : wrong(where, `"${key}" must be a whole number`);
    };
    const layer: Layer = {op, in: whole('in'), out: whole('out'), k: whole('k', 1), stride: whole('stride', 1), add: Boolean(row.add), name: String(row.name ?? ''), w: 0, s: 0, b: 0};
    if (op === 'dense' && pooled === 0) wrong(where, 'dense needs a pool above it');
    if (layer.in !== (op === 'dense' ? pooled : channels)) wrong(where, 'does not fit the layer above it');
    if (layer.out < 1 || layer.out > WIDEST || (op === 'dw' || op === 'pool' || op === 'keep') && layer.out !== layer.in) wrong(where, 'has an impossible number of outputs');
    if (layer.k % 2 === 0 || layer.k > LARGEST || layer.stride < 1 || layer.stride > 2) wrong(where, 'has a filter the reader does not know');
    if (op === 'keep') return layer;
    if (op !== 'dense') channels = layer.out;
    if (op === 'pool') pooled = layer.out;
    const each = op === 'conv' ? layer.in * layer.k * layer.k : op === 'dw' ? layer.k * layer.k : op === 'pool' ? 1 : layer.in;
    const inside = (key: string, bytes: number) => {
      const at = whole(key);
      return at + bytes <= body ? start + at : wrong(name, 'the file is cut off');
    };
    return {...layer, w: inside('w', layer.out * each), s: inside('s', layer.out * FLOAT), b: inside('b', layer.out * FLOAT)};
  });
  return {header, layers, end: start + body};
}

/** Channels lie in fours; only the colours that go in lie in threes. */
const stored = (channels: number) => channels === 3 ? 3 : upTo(channels, 4);

interface Step {
  op: number;
  layer: Layer;
  packed: Packed | null;
  size: number;
  relu: boolean;
  from: Picture;
  other: Picture | null;
  to: Picture;
}

/** A layer's weights in the order the kernels like. */
interface Packed {
  op: number;
  weights: number;
  bias: number;
}

/** Gives every picture the lowest place that is free for as long as it is needed. Returns the bytes needed for all. */
function place(pictures: Picture[]): number {
  let end = 0;
  pictures.forEach((picture, index) => {
    const others = pictures.slice(0, index).filter(({first, last}) => last >= picture.first && first <= picture.last).sort((a, b) => a.at - b.at);
    for (const {at, bytes} of others) {
      if (at - picture.at >= picture.bytes) break;
      picture.at = Math.max(picture.at, at + bytes);
    }
    end = Math.max(end, picture.at + picture.bytes);
  });
  return end;
}

export function openNetwork(room: Room, file: ArrayBuffer, name: string): Network {
  const {kernels} = room;
  const {header, layers, end} = parse(room, file, name);
  const empty = (floats: number) => {
    const at = room.take(floats * FLOAT);
    floatsAt(room, at, floats).fill(0);
    return at;
  };
  const packed = new Map<Layer, Packed>();
  for (const layer of layers) {
    const {op, k, w, s} = layer;
    if (op === 'keep') continue;
    const [inputs, outputs] = [stored(layer.in), upTo(layer.out, 8)];
    const bias = empty(outputs);
    bytesAt(room, bias, layer.out * FLOAT).set(bytesAt(room, layer.b, layer.out * FLOAT));
    if (op === 'pool') {
      packed.set(layer, {op: POOL, weights: 0, bias}); // its weights belong to places, so they wait for the picture's size
    } else if (op === 'dw') {
      packed.set(layer, {op: DW, weights: empty(outputs * k * k), bias});
      kernels.packEach(w, s, layer.out, k * k, 4, packed.get(layer)!.weights);
    } else if (op === 'conv' && k === 3 && layer.stride === 1 && inputs % 4 === 0) {
      packed.set(layer, {op: WINOGRAD, weights: empty(36 * outputs * inputs), bias});
      kernels.packWinograd(w, s, layer.out, layer.in, inputs, packed.get(layer)!.weights);
    } else {
      packed.set(layer, {op: CONV, weights: empty(outputs * inputs * k * k), bias});
      kernels.pack(w, s, layer.out, layer.in, inputs, k, packed.get(layer)!.weights);
    }
  }
  let [scale, multiple] = [1, 1];
  for (const {op, stride} of layers) {
    scale = op === 'up' ? scale / 2 : scale * stride;
    multiple = Math.max(multiple, scale);
  }

  function fit(height: number, width: number, most: number): Fitted {
    const pictures: Picture[] = [];
    const steps: Step[] = [];
    const answers: [string, Picture, number][] = [];
    const picture = (high: number, across: number, channels: number, count = most): Picture => {
      const row = (upTo(across, 4) + 2 * EDGE) * channels;
      const made = {height: high, width: across, channels, row, bytes: upTo((count * high * row + 16) * FLOAT, 64), first: steps.length, last: steps.length, at: 0};
      pictures.push(made);
      return made;
    };
    const input = picture(height, width, 3);
    let [now, kept, entry, pooled] = [input, input, input, input];
    const step = (layer: Layer, op: number, from: Picture, to: Picture, size: number, relu: boolean, other: Picture | null = null) => {
      from.last = steps.length;
      if (other) other.last = steps.length;
      steps.push({op, layer, packed: packed.get(layer) ?? null, size, relu, from, other, to});
      now = to;
    };
    for (const layer of layers) {
      const {op, k, stride, out} = layer;
      const channels = upTo(out, 4);
      if (op === 'keep') {
        kept = now;
        continue;
      }
      if (op === 'conv' || op === 'dw') {
        entry = now;
        step(layer, packed.get(layer)!.op, now, picture(Math.ceil(now.height / stride), Math.ceil(now.width / stride), channels), k, true);
      } else if (op === 'pw') {
        if (layer.add && (entry.height !== now.height || entry.width !== now.width || entry.channels !== channels)) wrong(name, 'adds pictures of different sizes');
        step(layer, CONV, now, picture(now.height, now.width, channels), 1, true, layer.add ? entry : null);
      } else if (op === 'head') {
        step(layer, CONV, now, picture(now.height, now.width, channels), 1, false);
      } else if (op === 'up') {
        if (kept.height !== 2 * now.height || kept.width !== 2 * now.width || kept.channels !== channels) wrong(name, 'adds pictures of different sizes');
        step(layer, CONV, now, picture(now.height, now.width, channels), 1, false);
        step(layer, UP, now, picture(kept.height, kept.width, channels), 1, true, kept);
      } else if (op === 'pool') {
        if (layer.w + out * now.height * now.width > end) wrong(name, 'the file is cut off');
        step(layer, POOL, now, picture(1, most, channels, 1), 1, false);
        pooled = now;
      } else {
        step(layer, CONV, pooled, picture(1, most, channels, 1), 1, false);
      }
      if (layer.name) answers.push([layer.name, now, out]);
    }
    if (answers.length === 0) answers.push(['', now, layers.at(-1)!.out]);
    for (const [, wanted] of answers) wanted.last = steps.length;

    const base = room.take(place(pictures));
    const start = ({at, channels}: Picture) => base + at + EDGE * channels * FLOAT;
    const table = room.take(steps.length * STEP * FLOAT);
    steps.forEach(({op, layer, packed: ready, size, relu, from, other, to}, index) => {
      let weights = ready?.weights ?? 0;
      const area = op === POOL ? from : to;
      if (op === POOL) {
        weights = empty(from.height * from.width * to.channels);
        kernels.packEach(layer.w, layer.s, layer.out, from.height * from.width, to.channels, weights);
      }
      new Int32Array(kernels.memory.buffer, table + index * STEP * FLOAT, STEP).set([
        op, start(from), other ? start(other) : 0, start(to), weights, ready?.bias ?? 0, from.height, from.channels, from.row,
        area.height, area.width, to.channels, to.row, size, op === UP ? 1 : size === 1 && op === CONV ? 1 : layer.stride, relu ? 1 : 0,
      ]);
    });
    // After the pool a whole batch is one picture, a single line with a place for every tile.
    const single = steps.findIndex(({op}) => op === POOL) + 1 || steps.length;
    return {
      input: start(input), row: input.row, height, width,
      answers: Object.fromEntries(answers.map(([key, wanted, count]) => [key, {at: start(wanted), height: wanted.height, width: wanted.width, channels: wanted.channels, row: wanted.row, count}])),
      run(count) {
        kernels.run(table, single, count);
        if (single === steps.length) return;
        const all = new Int32Array(kernels.memory.buffer, table, steps.length * STEP);
        for (let index = single; index < steps.length; index++) all[index * STEP + 10] = count;
        kernels.run(table + single * STEP * FLOAT, steps.length - single, 1);
      },
    };
  }
  return {header, multiple, fit};
}

// --- finding -------------------------------------------------------------------------------------------------------------

/** A face as the finder sees it. */
interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  skew: number;
  score: number;
  standing: number;
  /** How sure it is which end is the top, 0..1. */
  up: number;
}

/** The finder laid out for one size of the picture. */
interface View {
  /** The part of the usual size. */
  share: number;
  narrow: number;
  low: number;
  finding: Fitted;
}

interface FinderSizes {
  /** Pictures are shrunk until their long side is at most this. */
  long: number;
  /** Below this score a mark is ignored. */
  find: number;
  stride: number;
  tileWidth: number;
  tileHeight: number;
}

const SCORE = 0;
const [ACROSS, DOWN, WIDTH, HEIGHT, COS2, SIN2, SKEW, COS, SIN, STANDING] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const OUTPUTS = 11;
const chance = (score: number) => 1 / (1 + Math.exp(-score));

/** Neighbouring cells mark the same tile. What they say is averaged, and the surer ones count more. */
function gather(numbers: Float32Array, {height, width, channels, row}: Answer, {find, stride, tileWidth, tileHeight}: FinderSizes): Spot[] {
  const least = Math.log(find / (2 - find)); // half the chance of `find`
  const cells: number[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (numbers[y * row + x * channels]! > least) cells.push(y * row + x * channels);
  cells.sort((a, b) => numbers[b]! - numbers[a]! || a - b);
  const homes: {x: number; y: number; cos: number; sin: number; reachU: number; reachV: number; score: number; weight: number; sum: Float64Array}[] = [];
  for (const cell of cells) {
    const says = (index: number) => numbers[cell + index]!;
    const score = chance(says(SCORE));
    const x = ((cell % row) / channels + 0.5 + says(ACROSS)) * stride;
    const y = (Math.floor(cell / row) + 0.5 + says(DOWN)) * stride;
    let home = homes.find(({x: hx, y: hy, cos, sin, reachU, reachV}) =>
      Math.abs((x - hx) * cos + (y - hy) * sin) < reachU && Math.abs((y - hy) * cos - (x - hx) * sin) < reachV);
    if (!home) {
      if (score < find) continue;
      const angle = Math.atan2(says(SIN2), says(COS2)) / 2;
      home = {
        x, y, cos: Math.cos(angle), sin: Math.sin(angle), score, weight: 0, sum: new Float64Array(OUTPUTS),
        reachU: 0.32 * tileWidth * Math.exp(says(WIDTH)) + 2, reachV: 0.32 * tileHeight * Math.exp(says(HEIGHT)) + 2,
      };
      homes.push(home);
    } else if (score <= 0.5 * home.score) {
      continue;
    }
    home.weight += score;
    home.sum[ACROSS]! += x * score;
    home.sum[DOWN]! += y * score;
    for (let index = WIDTH; index < OUTPUTS; index++) home.sum[index]! += says(index) * score;
  }
  return homes.map(({sum, weight, score}) => {
    const mean = (index: number) => sum[index]! / weight;
    const angle = Math.atan2(mean(SIN2), mean(COS2)) / 2;
    const up = Math.cos(angle) * mean(COS) + Math.sin(angle) * mean(SIN);
    return {
      x: mean(ACROSS), y: mean(DOWN), w: tileWidth * Math.exp(mean(WIDTH)), h: tileHeight * Math.exp(mean(HEIGHT)),
      angle: up >= 0 ? angle : turned(angle), skew: mean(SKEW), score, standing: chance(mean(STANDING)), up: Math.min(1, Math.abs(up)),
    };
  });
}

/** The same tile upside down. */
const turned = (angle: number) => angle > 0 ? angle - Math.PI : angle + Math.PI;

// --- naming --------------------------------------------------------------------------------------------------------------

/** The cut-out's size, as in reader.c. */
const CUT_WIDTH = 32;
const CUT_HEIGHT = 44;
/** Tiles named together: enough to use every weight often, few enough to stay in the processor's own memory. */
const BATCH = 8;
/** Unless the namer is this sure, the tile is named upside down as well. The finder is wrong too often about which end is up. */
const CLEAR_NAME = 0.9;
/** How much the finder's opinion counts then. */
const LEAN = 0.2;
/** A mark is a tile when finder and namer together say so; `worth` ranks and judges it. */
const WORTH = 0.45;
/**
 * A white dragon without a frame is an empty face. Its cut-out alone looks like nothing at all, but the finder sees what is
 * around it: when it is this sure of a face standing there, and next to no place in the middle is dark, that is one.
 * It does not hold for tiles on the table: seen from far away and flat, others lose their print as well.
 */
const PLAIN = 0.4;
const DARK = 0.8;
const NEXT_TO_NONE = 0.08;
const SURELY = 0.92;

interface NamerSizes {
  temperature: number;
  bright: number;
  floor: number;
  tint: number;
  clip: number;
  mid: number;
  scale: number;
}

type Point = [number, number];

/** Half the upper edge and half the left edge, as steps in the picture. */
function halves({w, h, angle, skew}: Spot | Sighting): [Point, Point] {
  const [top, side] = [angle - skew / 2, angle + skew / 2];
  return [[Math.cos(top) * w / 2, Math.sin(top) * w / 2], [-Math.sin(side) * h / 2, Math.cos(side) * h / 2]];
}

/** The part of the smaller face that both have in common, 0..1. */
export function shared(one: Sighting, other: Sighting): number {
  if (Math.hypot(one.x - other.x, one.y - other.y) > (one.w + one.h + other.w + other.h) / 2) return 0;
  const [[ax, ay], [bx, by]] = halves(one);
  const [[cx, cy], [dx, dy]] = halves(other);
  const area = ax * by - ay * bx;
  // The other face in coordinates in which this one is the square from -1 to 1; there it is trimmed side by side.
  let shape = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Point[]).map(([u, v]): Point => {
    const [x, y] = [other.x - one.x + u * cx + v * dx, other.y - one.y + u * cy + v * dy];
    return [(x * by - y * bx) / area, (y * ax - x * ay) / area];
  });
  for (const axis of [0, 1] as const) for (const side of [-1, 1]) {
    shape = shape.flatMap((p, index) => {
      const q = shape[(index + 1) % shape.length]!;
      const [a, b] = [1 - side * p[axis], 1 - side * q[axis]];
      const cross: Point[] = a < 0 === b < 0 ? [] : [[p[0] + (q[0] - p[0]) * a / (a - b), p[1] + (q[1] - p[1]) * a / (a - b)]];
      return a < 0 ? cross : [p, ...cross];
    });
  }
  const twice = shape.reduce((sum, [x, y], index) => { const [u, v] = shape[(index + 1) % shape.length]!; return sum + x * v - y * u; }, 0);
  return Math.abs(twice) / 8 * Math.abs(area) * 4 / Math.min(Math.abs(area) * 4, Math.abs(cx * dy - cy * dx) * 4);
}

/** Chances of all answers; they add up to 1. */
function oddsOf(numbers: Float32Array, temperature: number): Float32Array {
  const top = Math.max(...numbers);
  const odds = numbers.map(value => Math.exp((value - top) / temperature));
  const sum = odds.reduce((a, b) => a + b, 0);
  return odds.map(value => value / sum);
}

/** Is there nothing printed on the face? `cut` holds a line of the cut-out every `row` numbers, red, green, blue, white being 1. */
export function isPlain(cut: Float32Array, row: number, {scale, mid} = {scale: 1, mid: 0}): boolean {
  const [left, top] = [6, 7];
  let dark = 0;
  for (let y = top; y < CUT_HEIGHT - top; y++) for (let x = left; x < CUT_WIDTH - left; x++) {
    const at = y * row + x * 3;
    if (Math.min(cut[at]!, cut[at + 1]!, cut[at + 2]!) * scale + mid < DARK) dark++;
  }
  return dark < NEXT_TO_NONE * (CUT_WIDTH - 2 * left) * (CUT_HEIGHT - 2 * top);
}

const worth = ({score, odds}: Sighting) => score * Math.sqrt(1 - odds[NOT_A_TILE]!);

const best = (odds: Float32Array) => odds.reduce((top, value, index) => index === NOT_A_TILE ? top : Math.max(top, value), 0);

// --- the reader ----------------------------------------------------------------------------------------------------------

/**
 * What the kernel `crisp` says of a camera that stands still. At 0.45 of it, about 5 pixels of movement, one tile in five that
 * could be read is lost or named wrong; below that it gets worse quickly.
 */
const CRISP = 0.62;
/** A step in brightness of at least this much, out of 255, is an edge; less in a picture darker than DIM. */
const CLEAR_EDGE = 48;
const DIM = 0.3;
const SMALLEST = 32;
/** Small pictures are enlarged for the finder by up to this much: it knows tiles best at the size they have in large ones. */
const MOST_ENLARGED = 1.5;
/** Wider than this, in the picture the finder gets, it marks parts of the pattern: such pictures are looked at again, smaller. */
const TOO_LARGE = 70;
const SECOND_LOOK = 0.4;
const LARGEST_SIDE = 4096;

export async function createReader(files: ReaderFiles, clock: () => number = () => 0): Promise<Reader> {
  const room = await openKernels(files.wasm);
  const {kernels} = room;
  const finder = openNetwork(room, files.finder, 'finder.tcn');
  const namer = openNetwork(room, files.namer, 'namer.tcn');
  const inFinder = (key: string, otherwise?: number) => numberIn(finder.header, key, 'finder.tcn', otherwise);
  const inNamer = (key: string, otherwise?: number) => numberIn(namer.header, key, 'namer.tcn', otherwise);
  const sizes: FinderSizes = {long: inFinder('long'), find: inFinder('find'), stride: inFinder('stride'), tileWidth: inFinder('tileWidth'), tileHeight: inFinder('tileHeight')};
  const [shade, shift] = [inFinder('scale', 4 / 255), inFinder('shift', -2)];
  const level: NamerSizes = {temperature: inNamer('temperature'), bright: inNamer('bright'), floor: inNamer('floor'), tint: inNamer('tint'), clip: inNamer('clip'), mid: inNamer('mid'), scale: inNamer('scale')};
  if (inNamer('width') !== CUT_WIDTH || inNamer('height') !== CUT_HEIGHT) wrong('namer.tcn', `wants pictures other than ${CUT_WIDTH} x ${CUT_HEIGHT}`);
  const naming = namer.fit(CUT_HEIGHT, CUT_WIDTH, BATCH);
  const {answers, look} = naming.answers;
  if (answers?.count !== ANSWERS || look?.count !== LOOK) wrong('namer.tcn', `must give ${ANSWERS} answers and a look of ${LOOK} numbers`);

  // What follows depends on the camera's picture and is laid out again when that changes its size.
  const free = room.top;
  let [width, height, picture, thumb] = [0, 0, 0, 0];
  let views: View[] = [];
  let peeked: Peek | null = null;
  const spent: Spent = {look: 0, shrink: 0, find: 0, cut: 0, name: 0};

  function roomFor(w: number, h: number): Uint8Array {
    if (Math.max(w, h) > LARGEST_SIDE) throw new Error(`pictures may be at most ${LARGEST_SIDE} pixels long`);
    if (w !== width || h !== height) {
      [width, height, room.top] = [w, h, free];
      picture = room.take(w * h * 4);
      thumb = room.take(Math.ceil(w / 8) * Math.ceil(h / 8));
      views = [];
    }
    peeked = null;
    return bytesAt(room, picture, w * h * 4);
  }

  function peek(): Peek {
    if (peeked) return peeked;
    if (Math.min(width, height) < SMALLEST) return peeked = {light: 0, sharp: 0, small: new Uint8Array(0), across: 0};
    const from = clock();
    const across = Math.floor(width / 8);
    kernels.small(picture, width, height, thumb);
    const small = bytesAt(room, thumb, across * Math.floor(height / 8)).slice();
    const light = small.reduce((sum, value) => sum + value, 0) / small.length / 255;
    // In poor light everything differs less, edges too.
    const edge = Math.round(CLEAR_EDGE * Math.min(1, Math.max(0.2, light / DIM)));
    const sharp = Math.min(1, kernels.crisp(picture, width, height, edge) / CRISP);
    spent.look = clock() - from;
    return peeked = {light, sharp, small, across};
  }

  /** The finder laid out for the whole picture at `share` of its usual size. */
  function viewAt(share: number): View {
    let view = views.find(known => known.share === share);
    if (!view) {
      const scale = share * Math.min(MOST_ENLARGED, sizes.long / Math.max(width, height));
      const [narrow, low] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
      view = {share, narrow, low, finding: finder.fit(upTo(low, finder.multiple), upTo(narrow, finder.multiple), 1)};
      if (Object.values(view.finding.answers)[0]!.count !== OUTPUTS) wrong('finder.tcn', `must give ${OUTPUTS} numbers per cell`);
      views.push(view);
    }
    return view;
  }

  function find(): Spot[] {
    spent.shrink = spent.find = 0;
    const spots = findAt(viewAt(1));
    // The width in which half of the area found lies: a few small marks inside a large face do not hide it.
    const wide = [...spots].sort((a, b) => a.w - b.w);
    let left = wide.reduce((sum, {w, h}) => sum + w * h, 0) / 2;
    const usual = wide.find(({w, h}) => (left -= w * h) <= 0)?.w ?? 0;
    return usual * viewAt(1).narrow / width > TOO_LARGE ? findAt(viewAt(SECOND_LOOK)) : spots;
  }

  function findAt({narrow, low, finding: {input, row, height: tall, width: wide, answers: found, run}}: View): Spot[] {
    const from = clock();
    kernels.shrink(picture, width, height, input, row, narrow, low, wide, tall, shade, shift);
    const shrunk = clock();
    run(1);
    const area = Object.values(found)[0]!;
    const [sx, sy] = [width / narrow, height / low];
    const spots = gather(floatsAt(room, area.at, area.height * area.row), area, sizes)
      .filter(({x, y}) => x < narrow && y < low)
      .map(spot => ({...spot, x: spot.x * sx, y: spot.y * sy, w: spot.w * sx, h: spot.h * sy}));
    spent.shrink += shrunk - from;
    spent.find += clock() - shrunk;
    return spots;
  }

  /** The better of the two ways up for every spot. The other way is tried only when the first gives no clear name. */
  function name(spots: Spot[]): Sighting[] {
    spent.cut = spent.name = 0;
    const read = nameAs(spots, false);
    const doubtful = spots.flatMap((spot, index) => best(read[index]!.odds) < CLEAR_NAME ? {spot, index} : []);
    nameAs(doubtful.map(({spot}) => spot), true).forEach((other, nth) => {
      const {spot: {up}, index} = doubtful[nth]!;
      if (best(other.odds) * (1 - LEAN * up) > best(read[index]!.odds) * (1 + LEAN * up)) read[index] = other;
    });
    return read;
  }

  function nameAs(spots: Spot[], flipped: boolean): Sighting[] {
    const read: Sighting[] = [];
    for (let from = 0; from < spots.length; from += BATCH) {
      const some = spots.slice(from, from + BATCH);
      const began = clock();
      some.forEach((spot, index) => {
        const [[ax, ay], [bx, by]] = halves(spot);
        const fine = Math.min(6, Math.max(1, Math.ceil(Math.max(spot.w / CUT_WIDTH, spot.h / CUT_HEIGHT) - 0.15)));
        kernels.cut(picture, width, height, spot.x, spot.y, 2 * ax, 2 * ay, 2 * bx, 2 * by, fine, level.bright, level.floor, level.tint, level.clip, level.mid, level.scale);
        kernels.paste(naming.input + index * CUT_HEIGHT * naming.row * FLOAT, naming.row, flipped ? 1 : 0);
      });
      const size = CUT_HEIGHT * naming.row;
      const plain = some.map(({score, standing}, index) => standing > 0.5 && score >= PLAIN
        && isPlain(floatsAt(room, naming.input + index * size * FLOAT, size), naming.row, level));
      const cut = clock();
      naming.run(some.length);
      const [names, looks] = [floatsAt(room, answers!.at, BATCH * answers!.channels), floatsAt(room, look!.at, BATCH * look!.channels)];
      some.forEach(({x, y, w, h, angle, skew, score, standing}, index) => {
        const named = oddsOf(names.slice(index * answers!.channels, index * answers!.channels + ANSWERS), level.temperature);
        const odds = plain[index] ? named.map((value, answer) => value * (1 - SURELY) + (answer === WHITE_SEEN ? SURELY : 0)) : named;
        const raw = looks.slice(index * look!.channels, index * look!.channels + LOOK);
        const length = Math.hypot(...raw) || 1;
        read.push({x, y, w, h, angle: flipped ? turned(angle) : angle, skew, score, standing, odds, look: raw.map(value => value / length)});
      });
      spent.cut += cut - began;
      spent.name += clock() - cut;
    }
    return read;
  }

  function readRoom(at: number): Glance {
    const {light, sharp, small} = peek();
    const sightings: Sighting[] = [];
    if (small.length > 0) {
      for (const sighting of name(find()).sort((a, b) => worth(b) - worth(a))) {
        if (worth(sighting) >= WORTH && !sightings.some(other => shared(other, sighting) > 0.5)) sightings.push(sighting);
      }
    }
    return {at, width, height, sharp, light, sightings};
  }

  return {
    room: roomFor,
    peek,
    readRoom,
    read(rgba, w, h, at) {
      const bytes = w * h * 4;
      if (rgba.length < bytes) throw new Error(`a picture of ${w} x ${h} needs ${bytes} bytes, not ${rgba.length}`);
      roomFor(w, h).set(rgba.subarray(0, bytes));
      return readRoom(at);
    },
    spent,
  };
}
