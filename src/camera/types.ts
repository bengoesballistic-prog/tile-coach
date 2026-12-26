/** Shared vocabulary of the camera part. Everything here is plain data, so it can cross to a worker. */

/**
 * What the namer can answer, in this order: 0-33 the plain kinds as in the engine, 34 a flower or season,
 * 35 a joker, 36-38 a red five of characters, bamboo, dots, and 39 nothing readable (a back, half a tile,
 * something else). 0-38 are the engine's own tile numbers.
 */
export const ANSWERS = 40;
export const WHITE_SEEN = 33;
export const FLOWER_SEEN = 34;
export const NOT_A_TILE = 39;

/** Length of `look`. */
export const LOOK = 48;

/** One tile face seen in one picture. Positions and sizes are in pixels of that picture. */
export interface Sighting {
  /** Centre of the face. */
  x: number;
  y: number;
  /** Size of the face along its own axes. */
  w: number;
  h: number;
  /** Radians, 0 = upright, clockwise, -PI..PI. */
  angle: number;
  /** How far the corners are from square, radians: a flat tile seen at a slant is a parallelogram. */
  skew: number;
  /** How sure the finder is that a face is here, 0..1. */
  score: number;
  /** How likely the tile stands on its edge with its face to me, 0..1. Only my own hand does. */
  standing: number;
  /** Probability of every answer; adds up to 1. */
  odds: Float32Array;
  /** What the tile looks like, as a direction of length 1. The same tile of the same set gives nearly the same look. */
  look: Float32Array;
}

/** Everything read from one picture. */
export interface Glance {
  /** When the picture was taken: milliseconds on any steady clock. */
  at: number;
  width: number;
  height: number;
  /** 0 = smeared by movement, 1 = crisp. */
  sharp: number;
  /** Average brightness, 0..1. */
  light: number;
  sightings: Sighting[];
}
