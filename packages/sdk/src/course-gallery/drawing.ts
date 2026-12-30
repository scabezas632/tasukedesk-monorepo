/** ADR-0182 §3, ADR-0184: what the drawings of the courses are made of. They are data and not markup, so whoever draws them writes no HTML. */

/** One stroke of a drawing: a path of an SVG, filled, or drawn with a line of `width` and round ends. */
export interface DrawnShape {
  readonly d: string;
  readonly fill?: string;
  readonly stroke?: string;
  readonly width?: number;
}

export interface CoursePicture {
  readonly ground: string;
  readonly shapes: readonly DrawnShape[];
}

/** What each colour is for, so that a drawing reads as well in either variant. */
export interface DrawingColors {
  /** Behind everything. */
  readonly ground: string;
  /** The thing itself, what stands out the most. */
  readonly main: string;
  /** What goes with it, softer. */
  readonly soft: string;
  /** What is drawn over `main`. */
  readonly detail: string;
  /** The darkest one: wheels, bases, screens. */
  readonly dark: string;
  /** What is white in life, in both variants: a sheet, a tooth. */
  readonly paper: string;
  /** What is written on `paper`. */
  readonly line: string;
  /** What `paper` lies on, or its edge. */
  readonly frame: string;
  /** One thing to look at. */
  readonly accent: string;
  /** Another one, much less often. */
  readonly pop: string;
}

const WHITE = '#ffffff';
const AMBER = '#ffc53d';
const CORAL = '#f0643c';
const MINT = '#7fd1c7';

/** A family of colour: a deep ground with a white thing on it, or a light ground with a deep one. */
const family = (deep: string, dark: string, soft: string, light: string, accents: readonly [deep: readonly [string, string], light: readonly [string, string]]): readonly [DrawingColors, DrawingColors] => [
  { ground: deep, main: WHITE, soft, detail: deep, dark, paper: WHITE, line: deep, frame: soft, accent: accents[0][0], pop: accents[0][1] },
  { ground: light, main: deep, soft: WHITE, detail: WHITE, dark, paper: WHITE, line: deep, frame: deep, accent: accents[1][0], pop: accents[1][1] },
];
const COOL = [[AMBER, CORAL], [CORAL, AMBER]] as const;
const WARM = [[AMBER, MINT], ['#f2a516', '#2b9c93']] as const;

/** Twelve, as many as drawings a category has: none of them repeats the ground of another. */
export const COLOR_FAMILIES = {
  navy: () => family('#1f4f8f', '#0d2747', '#8fb8ea', '#c9def5', COOL),
  green: () => family('#17684a', '#0b2f22', '#8fd3b6', '#bfe6d3', COOL),
  teal: () => family('#0f6a72', '#06343a', '#8fd0d4', '#bde3e6', COOL),
  indigo: () => family('#443f9c', '#201c57', '#b9b5f2', '#d6d3fa', COOL),
  plum: () => family('#7a2e55', '#3f1229', '#e3a9c6', '#f3cfe0', WARM),
  terracotta: () => family('#b8432b', '#571a0d', '#f6bfae', '#f9d3c7', WARM),
  slate: () => family('#27324a', '#0f1626', '#9fb0cf', '#d3dbea', COOL),
  ochre: () => family('#8a4a12', '#422103', '#f0c48a', '#f6dcb2', WARM),
  violet: () => family('#5b2f91', '#2b1150', '#cbb0f0', '#e2d3f8', COOL),
  olive: () => family('#4d6318', '#232f06', '#c6d98a', '#dfe9b8', COOL),
  sky: () => family('#0b5f94', '#052c47', '#8ccbf0', '#bfe2f7', COOL),
  crimson: () => family('#99243f', '#4a0a1b', '#f2a7b6', '#f9ccd4', WARM),
} as const;

/** A drawing in its two variants. The shapes are a function, so a bundle that draws none (the help button's) carries none. */
export interface Drawing {
  readonly family: keyof typeof COLOR_FAMILIES;
  readonly shapes: (colors: DrawingColors) => readonly DrawnShape[];
}

const round = (value: number): number => Math.round(value * 10) / 10;

export const filled = (color: string, ...paths: readonly string[]): DrawnShape => ({ d: paths.join(''), fill: color });
export const lined = (color: string, width: number, ...paths: readonly string[]): DrawnShape => ({ d: paths.join(''), stroke: color, width });

export const circle = (x: number, y: number, r: number): string => `M${round(x - r)} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0z`;
export const box = (x: number, y: number, width: number, height: number, r = 0): string =>
  r === 0 ? `M${x} ${y}h${width}v${height}h${-width}z` : `M${x + r} ${y}h${width - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${height - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - width}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - height}a${r} ${r} 0 0 1 ${r} ${-r}z`;
/** Level lines, each from its left end. */
export const lines = (...all: ReadonlyArray<readonly [x: number, y: number, width: number]>): string => all.map(([x, y, width]) => `M${x} ${y}h${width}`).join('');
/** A closed figure with straight sides. */
export const shape = (...points: ReadonlyArray<readonly [x: number, y: number]>): string => `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}z`;
/** A board of `width` that goes from one point to the other, cut square: what is not level. */
export const board = (x1: number, y1: number, x2: number, y2: number, width: number): string => {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const [dx, dy] = [((y1 - y2) / length) * (width / 2), ((x2 - x1) / length) * (width / 2)];
  return shape([x1 + dx, y1 + dy], [x2 + dx, y2 + dy], [x2 - dx, y2 - dy], [x1 - dx, y1 - dy]);
};
const around = (x: number, y: number, r: number, turn: number): readonly [number, number] => [x + r * Math.sin(turn * 2 * Math.PI), y - r * Math.cos(turn * 2 * Math.PI)];
/** A wheel with `teeth` teeth, from the tip of them inwards. */
export const gear = (x: number, y: number, r: number, teeth: number, depth: number): string =>
  shape(...Array.from({ length: teeth }, (_, tooth) => ([[r - depth, -0.32], [r, -0.19], [r, 0.19], [r - depth, 0.32]] as const).map(([radius, turn]) => around(x, y, radius, (tooth + turn) / teeth))).flat());
export const star = (x: number, y: number, r: number): string => shape(...Array.from({ length: 10 }, (_, point) => around(x, y, point % 2 === 0 ? r : r * 0.45, point / 10)));
/** Somebody from the shoulders up, standing on the lower edge. */
export const person = (x: number, head: number, r: number): string => `${circle(x, head, r)}M${x - 2 * r} 180v${round(head + 3.7 * r - 180)}a${2 * r} ${2 * r} 0 0 1 ${4 * r} 0V180z`;
