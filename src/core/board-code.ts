import type { BoardState, Change, Layer, Problem, PuzzleDefinition } from "./types.ts";

/**
 * Encodes the player's board into a short text for the fragment of a URL.
 *
 * Only elements the player can change are written. Every number goes into one big integer in mixed
 * radix, so that no bit is wasted on byte boundaries: per layer, the radix the values need, then
 * either every value or, when most of them are undecided, which elements are decided (as the rank
 * of their combination) and their values. The integer is written in base64url digits after a
 * character telling what the text holds.
 *
 * Not the 81 characters a fragment allows unencoded: they would shorten the text by only about 5%,
 * while chat apps and Markdown end links at characters such as ")", "'" or "!".
 */
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE = BigInt(DIGITS.length);
const BOARD = "1";
export const LAYERS: Layer[] = ["cells", "edges", "notes"];
/** Numbers are written as their bit length, then the bits below the leading one. */
const MAX_BITS = 32;

export class Writer {
  private digits: [bigint, bigint][] = [];

  put(value: number | bigint, radix: number | bigint): void {
    this.digits.push([BigInt(value), BigInt(radix)]);
  }

  /** A number of any size, longer the larger it is. Below 2^`maxBits`, as both sides agree. */
  putUint(n: number, maxBits = MAX_BITS): void {
    const bits = n === 0 ? 0 : n.toString(2).length;
    this.put(bits, maxBits + 1);
    if (bits > 1) this.put(n - 2 ** (bits - 1), 2 ** (bits - 1));
  }

  /** The first digit put is the least significant, so that trailing zeros cost nothing. */
  toText(kind: string): string {
    let n = 0n;
    for (let i = this.digits.length - 1; i >= 0; i--) {
      const [value, radix] = this.digits[i];
      n = n * radix + value;
    }
    let text = "";
    while (n > 0n) {
      text = DIGITS[Number(n % BASE)] + text;
      n /= BASE;
    }
    return kind + text;
  }
}

/** Bits `putUint` spends on `n`. */
export function uintBits(n: number, maxBits = MAX_BITS): number {
  const bits = n === 0 ? 0 : n.toString(2).length;
  return Math.log2(maxBits + 1) + Math.max(bits - 1, 0);
}

export class Reader {
  private n: bigint;

  private constructor(n: bigint) {
    this.n = n;
  }

  /** A reader of the text written by `Writer.toText` with the kind, or null for another text. */
  static of(text: string, kind: string): Reader | null {
    if (!text.startsWith(kind)) return null;
    let n = 0n;
    for (const ch of text.slice(kind.length)) {
      const digit = DIGITS.indexOf(ch);
      if (digit < 0) return null;
      n = n * BASE + BigInt(digit);
    }
    return new Reader(n);
  }

  take(radix: number | bigint): bigint {
    const r = BigInt(radix);
    if (r <= 0n) throw new Error("Bad radix");
    const value = this.n % r;
    this.n /= r;
    return value;
  }

  takeUint(maxBits = MAX_BITS): number {
    const bits = Number(this.take(maxBits + 1));
    if (bits <= 1) return bits;
    return 2 ** (bits - 1) + Number(this.take(2 ** (bits - 1)));
  }

  get done(): boolean {
    return this.n === 0n;
  }
}

function binomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  let c = 1n;
  for (let i = 1; i <= k; i++) c = (c * BigInt(n - k + i)) / BigInt(i);
  return c;
}

/**
 * Rank of a set of positions below `n` among the sets of its size (combinatorial number system),
 * walking down from the top so that each binomial follows from the previous one.
 */
function rankOf(positions: number[], n: number): bigint {
  const chosen = new Set(positions);
  let i = positions.length;
  let c = binomial(n - 1, i);
  let rank = 0n;
  for (let p = n - 1; i > 0; p--) {
    if (chosen.has(p)) {
      rank += c;
      if (--i === 0) break;
      c = (c * BigInt(i + 1)) / BigInt(p);
    } else {
      c = (c * BigInt(p - i)) / BigInt(p);
    }
  }
  return rank;
}

function positionsOf(rank: bigint, k: number, n: number): number[] {
  const positions: number[] = [];
  let i = k;
  let c = binomial(n - 1, i);
  for (let p = n - 1; i > 0; p--) {
    if (p < 0) throw new Error("Bad rank");
    if (c <= rank) {
      positions.push(p);
      rank -= c;
      if (--i === 0) break;
      c = (c * BigInt(i + 1)) / BigInt(p);
    } else {
      c = (c * BigInt(p - i)) / BigInt(p);
    }
  }
  return positions.reverse();
}

/** Indices of the elements of the layer the player can change. */
export function editableIndices<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, layer: Layer): number[] {
  return state[layer].flatMap((_, i) => (def.isEditable(problem, layer, i) ? [i] : []));
}

export function writeBoard<P extends Problem>(w: Writer, def: PuzzleDefinition<P>, problem: P, state: BoardState): void {
  for (const layer of LAYERS) {
    const values = editableIndices(def, problem, state, layer).map((i) => state[layer][i]);
    if (values.length === 0) continue;
    const radix = Math.max(0, ...values) + 1;
    w.putUint(radix);
    if (radix === 1) continue;
    const decided = values.flatMap((v, i) => (v !== 0 ? [i] : []));
    const n = values.length;
    const denseBits = n * Math.log2(radix);
    const sparseBits = Math.log2(n + 1) + binomial(n, decided.length).toString(2).length + decided.length * Math.log2(radix - 1);
    const sparse = sparseBits < denseBits;
    w.put(sparse ? 1 : 0, 2);
    if (sparse) {
      w.put(decided.length, n + 1);
      w.put(rankOf(decided, n), binomial(n, decided.length));
      for (const i of decided) w.put(values[i] - 1, radix - 1);
    } else {
      for (const v of values) w.put(v, radix);
    }
  }
}

/** Throws if the numbers do not make a board. */
export function readBoard<P extends Problem>(r: Reader, def: PuzzleDefinition<P>, problem: P): BoardState {
  const state = def.createState(problem);
  for (const layer of LAYERS) {
    const indices = editableIndices(def, problem, state, layer);
    if (indices.length === 0) continue;
    const radix = r.takeUint();
    if (radix === 0) throw new Error("Bad radix");
    if (radix === 1) continue;
    const count = indices.length;
    if (r.take(2) === 1n) {
      const k = Number(r.take(count + 1));
      const positions = positionsOf(r.take(binomial(count, k)), k, count);
      for (const p of positions) state[layer][indices[p]] = Number(r.take(radix - 1)) + 1;
    } else {
      for (const i of indices) state[layer][i] = Number(r.take(radix));
    }
  }
  return state;
}

/** Layers a last move may change, as the hint the board is shared for depends on it. */
const MOVE_LAYERS: Layer[] = ["cells", "edges"];

/** The elements a move may change, in one order for both sides. */
function movable<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState): { layer: Layer; index: number }[] {
  return MOVE_LAYERS.flatMap((layer) => editableIndices(def, problem, state, layer).map((index) => ({ layer, index })));
}

/**
 * Written after the board, so that a board without a last move reads the same as one written
 * before last moves were: the number of elements comes last and is 0.
 */
function writeLastMove<P extends Problem>(w: Writer, def: PuzzleDefinition<P>, problem: P, state: BoardState, lastMove: readonly Change[]): void {
  const elements = movable(def, problem, state);
  const positions = [...new Set(lastMove.map((ch) => elements.findIndex((e) => e.layer === ch.layer && e.index === ch.index)))].filter((p) => p >= 0).sort((a, b) => a - b);
  w.putUint(positions.length);
  if (positions.length > 0) w.put(rankOf(positions, elements.length), binomial(elements.length, positions.length));
}

function readLastMove<P extends Problem>(r: Reader, def: PuzzleDefinition<P>, problem: P, state: BoardState): Change[] {
  const elements = movable(def, problem, state);
  const k = r.takeUint();
  if (k === 0) return [];
  if (k > elements.length) throw new Error("Bad move");
  return positionsOf(r.take(binomial(elements.length, k)), k, elements.length).map((p) => ({ ...elements[p], value: state[elements[p].layer][elements[p].index] }));
}

/** A hint shown on a shared board: its level, and the step of the level shown, if it has steps. */
export interface SharedHint {
  level: number;
  step?: number;
}

/**
 * `lastMove` is kept so that hints on the shared board are those its player was shown, and `hint`
 * opens the hint at the level its player was at. Both come after the board, written as 0 when
 * there is none, so that the text stays as it was without them.
 */
export function encodeBoard<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, lastMove: readonly Change[] = [], hint?: SharedHint): string {
  const w = new Writer();
  writeBoard(w, def, problem, state);
  writeLastMove(w, def, problem, state, lastMove);
  w.putUint(hint?.level ?? 0);
  if (hint) w.putUint(hint.step === undefined ? 0 : hint.step + 1);
  return w.toText(BOARD);
}

/** The board written by `encodeBoard` with its last move, or null if the text is not one for this problem. */
export function decodeSharedBoard<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  text: string,
): { state: BoardState; lastMove: Change[]; hint?: SharedHint } | null {
  const r = Reader.of(text, BOARD);
  if (!r) return null;
  try {
    const state = readBoard(r, def, problem);
    const lastMove = readLastMove(r, def, problem, state);
    const level = r.takeUint();
    const step = level > 0 ? r.takeUint() : 0;
    const hint = level > 0 ? { level, ...(step > 0 ? { step: step - 1 } : {}) } : undefined;
    return r.done ? { state, lastMove, ...(hint ? { hint } : {}) } : null;
  } catch {
    return null;
  }
}

/** The board written by `encodeBoard`, or null if the text is not one for this problem. */
export function decodeBoard<P extends Problem>(def: PuzzleDefinition<P>, problem: P, text: string): BoardState | null {
  return decodeSharedBoard(def, problem, text)?.state ?? null;
}
