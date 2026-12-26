import {useSyncExternalStore} from 'react';
import {createCapture, type Capture, type CaptureStatus} from '../camera/capture.ts';
import type {Glance} from '../camera/types.ts';
import {emptyLooks, look, newWatch, openEye, type CameraView, type Eye, type EyeEnd, type Looks, type Watch} from './cameraParts.ts';
import {follow, tableNow} from './store.ts';

/** Runs the camera while the table is on screen: picture, reading, moves of the game. */

/** A face in the last picture, for the little map: corners in shares of the picture. */
export interface Face {
  corners: string;
  left: number;
  right: number;
  mine: boolean;
}

export interface CameraNow {
  /** An end of the reader switches the camera off as well. */
  status: CaptureStatus | EyeEnd;
  /** What the camera makes of my tiles; null until the first picture has been read. */
  view: CameraView | null;
  faces: Face[];
  /** Height of the picture for a width of 100. */
  tall: number;
  /** The camera is on, but nothing can be read yet. */
  trouble: 'loading' | 'no-picture' | null;
}

const OFF: CameraNow = {status: 'idle', view: null, faces: [], tall: 178, trouble: null};
const LOOKS_KEY = 'tile-coach.looks.v1';
/** Only for browsers that do not say when a new picture is there. */
const PICTURES_PER_SECOND = 5;
/** Milliseconds without a new picture before the wearer is told. */
const NO_PICTURE = 5000;

let now = OFF;
const listeners = new Set<() => void>();
function show(change: Partial<CameraNow>) {
  now = {...now, ...change};
  listeners.forEach(listener => listener());
}

let capture: Capture | null = null;
let eye: Eye | null = null;
let video: HTMLVideoElement | null = null;
let watch: Watch = newWatch();
let looks: Looks = loadLooks();
let held = false;
let pictureAt = 0;
let guard = 0;
/** Until then the wearer is swiping towards something, and nothing may shift under their fingers. */
let swipingUntil = 0;
const SWIPE_PAUSE = 1200;
const onSwipe = () => { swipingUntil = performance.now() + SWIPE_PAUSE; };
let awake: WakeLockSentinel | null = null;

function loadLooks(): Looks {
  try {
    const saved = JSON.parse(localStorage.getItem(LOOKS_KEY) ?? 'null') as Looks | null;
    return Array.isArray(saved?.known) ? saved : emptyLooks();
  } catch {
    return emptyLooks();
  }
}

function keepLooks(next: Looks) {
  if (next === looks) return;
  looks = next;
  try {
    localStorage.setItem(LOOKS_KEY, JSON.stringify(looks));
  } catch {
    // Without storage the corrections last as long as the page.
  }
}

function facesOf({width, sightings}: Glance): Face[] {
  return sightings.map(({x, y, w, h, angle, skew, standing}) => {
    const [ax, ay] = [Math.cos(angle - skew / 2) * w / 2, Math.sin(angle - skew / 2) * w / 2];
    const [bx, by] = [-Math.sin(angle + skew / 2) * h / 2, Math.cos(angle + skew / 2) * h / 2];
    const corner = (u: number, v: number) => [(x + u * ax + v * bx) / width * 100, (y + u * ay + v * by) / width * 100] as const;
    const corners = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const across = corners.map(([share]) => share);
    return {
      corners: corners.map(point => point.map(share => share.toFixed(1)).join()).join(' '), left: Math.min(...across), right: Math.max(...across), mine: standing > 0.5,
    };
  });
}

function onGlance(glance: Glance) {
  const table = tableNow();
  if (now.status !== 'live' || !table) return;
  if (now.trouble) show({trouble: null});
  // While the wearer is choosing something, the game must not move under their fingers.
  if (held || performance.now() < swipingUntil) return;
  const result = look(watch, glance, table, looks);
  watch = result.watch;
  keepLooks(result.looks);
  if (result.actions.length > 0) follow(result.actions);
  show({view: result.view, faces: facesOf(glance), tall: glance.height / glance.width * 100});
}

const waitForPicture = (from: HTMLVideoElement, then: () => void) => {
  if ('requestVideoFrameCallback' in from) from.requestVideoFrameCallback(then);
  else window.setTimeout(then, 1000 / PICTURES_PER_SECOND);
};

/** Hands every new picture to the reader, which picks the ones worth reading. */
function attend(stream: MediaStream) {
  video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  // Safari only moves a video that is part of the page. The wearer sees the world itself, so it stays invisible.
  video.className = 'tc-video';
  video.setAttribute('aria-hidden', 'true');
  document.body.append(video);
  eye = openEye({base: new URL('./reader/', document.baseURI).href, onGlance, onProblem});
  const own = video;
  const next = () => {
    if (video !== own) return;
    pictureAt = performance.now();
    if (now.trouble === 'no-picture') show({trouble: null});
    eye?.see(own);
    waitForPicture(own, next);
  };
  waitForPicture(own, next);
  [swipingUntil, pictureAt] = [0, performance.now()];
  // Another app or a call can silence the camera without ending it.
  guard = window.setInterval(() => { if (!now.trouble && performance.now() - pictureAt > NO_PICTURE) show({trouble: 'no-picture'}); }, 1000);
  window.addEventListener('pointerdown', onSwipe, true);
  window.addEventListener('keydown', onSwipe, true);
  void own.play().catch(() => undefined);
  // Pages around the app, such as the test page, may want to show what the camera sees.
  window.dispatchEvent(new CustomEvent('tile-coach-camera', {detail: stream}));
}

function onProblem(problem: 'loading' | EyeEnd) {
  if (problem === 'loading') return show({trouble: problem});
  stopCamera();
  show({status: problem});
}

function letGo() {
  window.clearInterval(guard);
  window.removeEventListener('pointerdown', onSwipe, true);
  window.removeEventListener('keydown', onSwipe, true);
  eye?.close();
  eye = null;
  if (video) {
    video.srcObject = null;
    video.remove();
  }
  video = null;
  void awake?.release().catch(() => undefined);
  awake = null;
  window.dispatchEvent(new CustomEvent('tile-coach-camera', {detail: null}));
}

function onCapture(status: CaptureStatus, stream: MediaStream | null) {
  if (stream) {
    show({...OFF, status});
    attend(stream);
    const own = video;
    // Nobody touches the glasses for minutes; the display must stay on where the browser allows it.
    void navigator.wakeLock?.request('screen').then(lock => {
      if (video === own) awake = lock;
      else void lock.release();
    }).catch(() => undefined);
    return;
  }
  if (video) letGo();
  show({...OFF, status});
}

/** Only ever called from a pinch that said so. */
export function startCamera(): void {
  held = false;
  capture ??= createCapture(onCapture);
  void capture.start();
}

export const stopCamera = (): void => capture?.stop();

/** Keeps the game still while the wearer is busy with a choice. */
export function holdCamera(hold: boolean): void {
  held = hold;
}

/** A new hand: what was seen of the last one no longer counts, but its tiles may still be standing there. */
export function forgetHand(): void {
  watch = newWatch(watch.left?.hand);
}

export function useCamera(): CameraNow {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => now);
}
