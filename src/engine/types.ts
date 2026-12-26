/** Shared vocabulary of the engine. No DOM, no React. */

export type RuleSet = 'hk' | 'riichi' | 'american';

/** 0-8 characters, 9-17 bamboo, 18-26 dots, 27-30 E S W N, 31 red, 32 green, 33 white, 34 flower, 35 joker. */
export type Kind = number;

/** A kind, or 36-38 = red five of characters/bamboo/dots, or 40-47 = Hong Kong bonus tile 1-8. */
export type Tile = number;

/** 0 East, 1 South, 2 West, 3 North. */
export type Wind = 0 | 1 | 2 | 3;

/** Seats seen from the wearer in turn order: 0 me, 1 right, 2 across, 3 left. */
export type Rel = 0 | 1 | 2 | 3;

export type MeldType = 'chow' | 'pung' | 'kong' | 'ckong' | 'quint' | 'sextet';

export interface Meld {
  type: MeldType;
  tiles: Tile[];
  /** Who the claimed tile came from; absent for a concealed kong. */
  from?: Rel;
}

export interface Hand {
  concealed: Tile[];
  melds: Meld[];
  /** Hong Kong flowers and seasons, tiles 40-47. */
  bonus: Tile[];
}

export interface HouseRules {
  rules: RuleSet;
  seat: Wind;
  round: Wind;
  /** Hong Kong: fewest faan that may be declared. */
  minFaan: number;
  /** Riichi: one red five per suit. */
  redFives: boolean;
}

export interface Win {
  tile: Tile;
  by: 'self' | 'discard';
  lastTile?: boolean;
  robKong?: boolean;
  afterKong?: boolean;
  doubleKong?: boolean;
  heavenly?: boolean;
  earthly?: boolean;
  /** 1 riichi, 2 double riichi. */
  riichi?: 0 | 1 | 2;
  ippatsu?: boolean;
  /** Indicators, not the dora themselves. */
  dora?: Tile[];
  ura?: Tile[];
}

export interface ScoreItem {
  name: string;
  value: number;
}

export interface Pay {
  discarder?: number;
  /** Paid by each other player. */
  others?: number;
  /** Riichi self-draw: what the dealer pays. */
  dealer?: number;
}

export interface Score {
  /** False when the hand is complete but may not be declared. */
  ok: boolean;
  problem?: string;
  /** Faan, han or the value printed on the card. */
  units: number;
  fu?: number;
  items: ScoreItem[];
  pay: Pay;
  /** Everything the winner collects. */
  points: number;
}
