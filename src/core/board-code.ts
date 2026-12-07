import type { BoardState, Layer, Problem, PuzzleDefinition } from "./types.ts";

/**
 * Encodes the player's board into a short text for the fragment of a URL.
 *
 * Only elements the player can change are written. Every number goes into one big integer in mixed
 * radix, so that no bit is wasted on byte boundaries: per layer, the radix the values need, then
 * either every value or, when most of them are undecided, which elements are decided (as the rank
 * of their combination) and their values. The integer is written in base64url digits.
 *
 * Not the 81 characters a fragment allows unencoded: they would shorten the text by only about 5%,
 * while chat apps and Markdown end links at characters such as ")", "'" or "!".
 */
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE = BigInt(DIGITS.length);
const VERSION = "1";
const LAYERS: Layer[] = ["cells", "edges", "notes"];
/** Radices are written as their bit length, then the bits below the leading one. */
const MAX_BITS = 32;

class Writer {
  private digits: [bigint, bigint][] = [];

  put(value: number | bigint, radix: number | bigint): void {
    this.digits.push([BigInt(value), BigInt(radix)]);
  }

  /** The first digit put is the least significant, so that trailing zeros cost nothing. */
  toBigInt(): bigint {
    let n = 0n;
    for (let i = this.digits.length - 1; i >= 0; i--) {
      const [value, radix] = this.digits[i];
      n = n * radix + value;
    }
    return n;
  }
}

class Reader {
  private n: bigint;

  constructor(n: bigint) {
    this.n = n;
  }

  take(radix: number | bigint): bigint {
    const r = BigInt(radix);
    const value = this.n % r;
    this.n /= r;
    return value;
  }

  get rest(): bigint {
    return this.n;
  }
}

function putRadix(w: Writer, radix: number): void {
  const bits = radix.toString(2).length;
  w.put(bits, MAX_BITS + 1);
  w.put(radix - 2 ** (bits - 1), 2 ** (bits - 1));
}

function takeRadix(r: Reader): number {
  const bits = Number(r.take(MAX_BITS + 1));
  if (bits === 0) throw new Error("No radix");
  return 2 ** (bits - 1) + Number(r.take(2 ** (bits - 1)));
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

function editable<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, layer: Layer): number[] {
  return state[layer].flatMap((_, i) => (def.isEditable(problem, layer, i) ? [i] : []));
}

export function encodeBoard<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState): string {
  const w = new Writer();
  for (const layer of LAYERS) {
    const values = editable(def, problem, state, layer).map((i) => state[layer][i]);
    if (values.length === 0) continue;
    const radix = Math.max(0, ...values) + 1;
    putRadix(w, radix);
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
  let n = w.toBigInt();
  let text = "";
  while (n > 0n) {
    text = DIGITS[Number(n % BASE)] + text;
    n /= BASE;
  }
  return VERSION + text;
}

/** The board written by `encodeBoard`, or null if the text is not one for this problem. */
export function decodeBoard<P extends Problem>(def: PuzzleDefinition<P>, problem: P, text: string): BoardState | null {
  if (!text.startsWith(VERSION)) return null;
  let n = 0n;
  for (const ch of text.slice(VERSION.length)) {
    const digit = DIGITS.indexOf(ch);
    if (digit < 0) return null;
    n = n * BASE + BigInt(digit);
  }
  const state = def.createState(problem);
  const r = new Reader(n);
  try {
    for (const layer of LAYERS) {
      const indices = editable(def, problem, state, layer);
      if (indices.length === 0) continue;
      const radix = takeRadix(r);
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
  } catch {
    return null;
  }
  return r.rest === 0n ? state : null;
}
