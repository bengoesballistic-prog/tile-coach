import {readFileSync} from 'node:fs';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {openEye, type Eye} from '../src/camera/eye.ts';
import type {FromWorker, ToWorker} from '../src/camera/worker.ts';

/** Reading must never end without a word: every way it can break is played through with a stand-in for the other side. */

describe('the eye', () => {
  class Helper extends EventTarget {
    got: ToWorker[] = [];
    refuses: (message: ToWorker) => boolean = () => false;
    gone = false;
    constructor() { super(); helper = this; }
    postMessage(message: ToWorker) {
      if (this.refuses(message)) throw new DOMException('no', 'DataCloneError');
      this.got.push(message);
    }
    terminate() { this.gone = true; }
    says(data: FromWorker) { this.dispatchEvent(new MessageEvent('message', {data})); }
    get pictures() { return this.got.flatMap(message => message.kind === 'picture' ? [message.picture] : []); }
  }
  class Frame { displayWidth = 720; displayHeight = 1280; close() { /* nothing to let go of */ } }
  class Bitmap { close() { /* nothing to let go of */ } }

  const video = {readyState: 4, videoWidth: 720, videoHeight: 1280} as HTMLVideoElement;
  let helper: Helper;
  let clock: number;
  let problems: string[];
  let eye: Eye;
  const later = async (ms: number) => { clock += ms; eye.see(video); await Promise.resolve(); await Promise.resolve(); };

  beforeEach(() => {
    clock = 1000;
    problems = [];
    vi.stubGlobal('Worker', Helper);
    vi.stubGlobal('VideoFrame', Frame);
    vi.stubGlobal('HTMLMediaElement', {HAVE_CURRENT_DATA: 2});
    vi.stubGlobal('createImageBitmap', async () => new Bitmap());
    vi.stubGlobal('performance', {now: () => clock});
    vi.stubGlobal('document', {createElement: () => ({
      getContext: () => ({drawImage: () => undefined, getImageData: () => ({data: new Uint8ClampedArray(4), width: 1, height: 1})}),
    })});
    eye = openEye({base: 'http://here/', onGlance: () => undefined, onProblem: problem => { problems.push(problem); }});
  });
  afterEach(() => vi.unstubAllGlobals());

  test('hands over one picture at a time, and none before the reader is ready', async () => {
    await later(100);
    expect(helper.pictures).toHaveLength(0);
    helper.says({kind: 'next', after: 0, pixels: false});
    await later(100);
    await later(100);
    expect(helper.pictures).toHaveLength(1);
    helper.says({kind: 'next', after: 300, pixels: false});
    await later(200);
    expect(helper.pictures).toHaveLength(1);
    await later(200);
    expect(helper.pictures).toHaveLength(2);
  });

  test('takes pictures another way when they cannot be sent as they are', async () => {
    helper.refuses = message => message.kind === 'picture' && message.picture instanceof Frame;
    helper.says({kind: 'next', after: 0, pixels: false});
    await later(100);
    await later(100);
    expect(helper.pictures[0]).toBeInstanceOf(Bitmap);
    expect(problems).toEqual([]);
  });

  test('ends with plain pixels, and says so when even those cannot be sent', async () => {
    helper.refuses = message => message.kind === 'picture' && !('data' in message.picture);
    helper.says({kind: 'next', after: 0, pixels: false});
    for (let i = 0; i < 4; i++) await later(100);
    expect(helper.pictures[0]).toHaveProperty('data');
    helper.refuses = () => true;
    helper.says({kind: 'next', after: 0, pixels: true});
    await later(100);
    expect([problems, helper.gone]).toEqual([['unable'], true]);
  });

  test('a reader that breaks down, or never answers again, is reported once and let go', async () => {
    helper.says({kind: 'next', after: 0, pixels: false});
    await later(100);
    await later(20_000);
    expect(problems).toEqual([]);
    await later(20_000);
    await later(100);
    helper.dispatchEvent(new Event('error'));
    expect([problems, helper.gone]).toEqual([['crashed'], true]);
  });

  test('says nothing once it is closed', () => {
    eye.close();
    helper.dispatchEvent(new Event('error'));
    helper.says({kind: 'problem', problem: 'loading'});
    expect([problems, helper.gone]).toEqual([[], true]);
  });
});

describe('the worker', () => {
  let answers: FromWorker[];
  let ask: (message: ToWorker) => void;
  const files = new Map(['reader.wasm', 'reader-relaxed.wasm', 'finder.tcn', 'namer.tcn'].map(name => [name, readFileSync(new URL(`../public/reader/${name}`, import.meta.url))]));

  beforeEach(async () => {
    answers = [];
    vi.stubGlobal('WorkerGlobalScope', class {});
    vi.stubGlobal('OffscreenCanvas', class { getContext() { return null; } });
    vi.stubGlobal('postMessage', (message: FromWorker) => { answers.push(message); });
    vi.stubGlobal('addEventListener', (_: string, listener: (event: {data: ToWorker}) => void) => { ask = data => listener({data}); });
    vi.stubGlobal('fetch', async (address: string) => new Response(files.get(address.split('/').pop()!)));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.resetModules();
    await import('../src/camera/worker.ts');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const said = (count: number) => vi.waitFor(() => expect(answers).toHaveLength(count));

  test('tells that the files did not load, and goes on once they do', async () => {
    vi.useFakeTimers({toFake: ['setTimeout']});
    const load = fetch;
    vi.stubGlobal('fetch', async () => new Response('', {status: 404}));
    ask({kind: 'open', base: 'http://here/reader/'});
    await vi.waitFor(() => expect(answers).toEqual([{kind: 'problem', problem: 'loading'}]));
    vi.stubGlobal('fetch', load);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(answers.at(-1)).toMatchObject({kind: 'next'}));
  });

  test('asks for plain pixels when it cannot look into pictures, and gives up when those fail too', async () => {
    ask({kind: 'open', base: 'http://here/reader/'});
    await said(1);
    expect(answers[0]).toMatchObject({kind: 'next', pixels: false});
    const picture = {width: 480, height: 640, close: () => undefined} as ImageBitmap;
    answers = [];
    for (let i = 1; i <= 4; i++) {
      ask({kind: 'picture', picture, at: i * 1000});
      await said(i);
    }
    expect(answers.slice(1)).toMatchObject([{kind: 'next', pixels: true}, {kind: 'next', pixels: true}, {kind: 'problem', problem: 'unable'}]);
  });

  test('one bad picture is forgotten after a good one', async () => {
    ask({kind: 'open', base: 'http://here/reader/'});
    await said(1);
    const good = {width: 48, height: 64, data: new Uint8ClampedArray(48 * 64 * 4).fill(90)} as unknown as ImageData;
    for (let i = 1; i < 12; i++) {
      answers = [];
      ask({kind: 'picture', picture: i % 2 ? {close: () => undefined} as ImageBitmap : good, at: i * 3000});
      await vi.waitFor(() => expect(answers.at(-1)).toMatchObject({kind: 'next'}));
    }
  });
});
