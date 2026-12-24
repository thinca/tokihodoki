import { LAYERS, Reader, Writer, editableIndices, readBoard, uintBits, writeBoard } from "./board-code.ts";
import { PlayHistory, type Move, type PlayRecord } from "./play-history.ts";
import { statesEqual, type Change, type Problem, type PuzzleDefinition } from "./types.ts";

/** How finely the time of each move is shared. */
export type TimePrecision = "none" | "rough" | "second" | "decisecond" | "millisecond";

/** Written by their place here, so new ones go to the end. */
export const TIME_PRECISIONS: TimePrecision[] = ["none", "rough", "second", "decisecond", "millisecond"];

const UNIT_MS: Record<Exclude<TimePrecision, "none" | "rough">, number> = { second: 1000, decisecond: 100, millisecond: 1 };

/**
 * Seconds between moves in "rough" precision, coarser for longer pauses, which are what tell. Part
 * of the format, as the places here are written.
 */
const ROUGH_SECONDS = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192];

const RECORD = "2";
/** Written by their place here, so new ones go to the end. */
const KINDS: Move["kind"][] = ["changes", "trial", "accept", "reject", "hint"];

/** Makes a change with what it implies, starting a move or going on with the last one. Returns whether it changed anything. */
function change<P extends Problem>(def: PuzzleDefinition<P>, problem: P, history: PlayHistory, ch: Change, starts: boolean): boolean {
  return history.apply([ch], starts, def.impliedChanges?.(problem, history.state, [ch]) ?? []);
}

/**
 * Plays a move as the player made it: changes one by one, as a gesture may change an element more
 * than once. Returns whether every part of it did something.
 */
function play<P extends Problem>(def: PuzzleDefinition<P>, problem: P, history: PlayHistory, move: Move): boolean {
  history.clock = () => move.time;
  if (move.kind === "changes") return move.changes.every((ch, i) => change(def, problem, history, ch, i === 0));
  if (move.kind === "hint") {
    history.showHint(move.level, move.levels);
    return true;
  }
  if (move.kind === "trial") return history.enterTrial();
  if (history.trialDepth === 0) return false;
  if (move.kind === "accept") history.acceptTrial();
  else history.rejectTrial();
  return true;
}

/** The board after the first `count` moves, with the trials then in progress and the record so far. */
export function replay<P extends Problem>(def: PuzzleDefinition<P>, problem: P, record: PlayRecord, count = record.moves.length): PlayHistory {
  const history = new PlayHistory(structuredClone(record.origin));
  for (const move of record.moves.slice(0, count)) play(def, problem, history, move);
  return history;
}

function roughIndex(ms: number): number {
  let best = 0;
  for (let i = 0; i < ROUGH_SECONDS.length; i++) {
    if (Math.abs(Math.log((ROUGH_SECONDS[i] + 0.5) / (ms / 1000 + 0.5))) < Math.abs(Math.log((ROUGH_SECONDS[best] + 0.5) / (ms / 1000 + 0.5)))) best = i;
  }
  return best;
}

/** Gaps between moves in the units of the precision, and the times they stand for. */
function timeGaps(moves: Move[], precision: TimePrecision): { gaps: number[]; times: number[] } {
  const gaps: number[] = [];
  const times: number[] = [];
  let shared = 0;
  for (const move of moves) {
    if (precision === "none") {
      gaps.push(0);
    } else if (precision === "rough") {
      const i = roughIndex(Math.max(0, move.time - shared));
      gaps.push(i);
      shared += ROUGH_SECONDS[i] * 1000;
    } else {
      const unit = UNIT_MS[precision];
      const gap = Math.max(0, Math.round(move.time / unit) - Math.round(shared / unit));
      gaps.push(gap);
      shared += gap * unit;
    }
    times.push(shared);
  }
  return { gaps, times };
}

function zigzag(n: number): number {
  return n >= 0 ? 2 * n : -2 * n - 1;
}

function unzigzag(n: number): number {
  return n % 2 === 0 ? n / 2 : -(n + 1) / 2;
}

function bitLength(n: number): number {
  return n === 0 ? 0 : n.toString(2).length;
}

/**
 * The way the board was solved, as text for the fragment of a URL. Elements are numbered across
 * layers as in boards, and written either as they are or as the step from the previous one, which
 * is short when the player works in one place, whichever is shorter. Only layers with a change are
 * counted, so that the numbers do not depend on whether elements of the others can be changed.
 */
export function encodeRecord<P extends Problem>(def: PuzzleDefinition<P>, problem: P, record: PlayRecord, precision: TimePrecision): string {
  const w = new Writer();
  const initial = def.createState(problem);
  const fromStart = statesEqual(record.origin, initial);
  w.put(fromStart ? 1 : 0, 2);
  if (!fromStart) writeBoard(w, def, problem, record.origin);

  const { moves } = record;
  w.putUint(moves.length);
  if (moves.length === 0) return w.toText(RECORD);

  const positionOf = new Map<string, number>();
  const changes = moves.flatMap((m) => (m.kind === "changes" ? m.changes : []));
  const radixOf = new Map<Change["layer"], number>();
  for (const layer of LAYERS) {
    const values = changes.filter((ch) => ch.layer === layer).map((ch) => ch.value);
    w.put(values.length > 0 ? 1 : 0, 2);
    if (values.length === 0) continue;
    radixOf.set(layer, Math.max(...values) + 1);
    w.putUint(radixOf.get(layer)!);
    for (const i of editableIndices(def, problem, initial, layer)) positionOf.set(`${layer}:${i}`, positionOf.size);
  }
  const elementCount = positionOf.size;

  const kindRadix = Math.max(...moves.map((m) => KINDS.indexOf(m.kind))) + 1;
  w.putUint(kindRadix);
  const maxChanges = Math.max(1, ...moves.map((m) => (m.kind === "changes" ? m.changes.length : 1)));
  w.putUint(maxChanges);

  const positions = changes.map((ch) => positionOf.get(`${ch.layer}:${ch.index}`)!);
  const steps = positions.map((p, i) => zigzag(p - (positions[i - 1] ?? 0)));
  const stepBits = Math.max(0, ...steps.map(bitLength));
  const byStep = steps.reduce((sum, s) => sum + uintBits(s, stepBits), 0) < positions.length * Math.log2(elementCount);
  w.put(byStep ? 1 : 0, 2);
  if (byStep) w.putUint(stepBits);

  w.putUint(TIME_PRECISIONS.indexOf(precision));
  const { gaps } = timeGaps(moves, precision);
  const gapBits = Math.max(0, ...gaps.map(bitLength));
  if (precision === "rough") w.put(Math.max(...gaps), ROUGH_SECONDS.length);
  else if (precision !== "none") w.putUint(gapBits);
  const maxRough = Math.max(...gaps) + 1;

  let next = 0;
  moves.forEach((move, m) => {
    w.put(KINDS.indexOf(move.kind), kindRadix);
    if (precision === "rough") w.put(gaps[m], maxRough);
    else if (precision !== "none") w.putUint(gaps[m], gapBits);
    if (move.kind === "hint") {
      w.putUint(move.levels);
      w.put(move.level - 1, move.levels);
    }
    if (move.kind !== "changes") return;
    w.put(move.changes.length - 1, maxChanges);
    for (const ch of move.changes) {
      if (byStep) w.putUint(steps[next], stepBits);
      else w.put(positions[next], elementCount);
      next++;
      w.put(ch.value, radixOf.get(ch.layer)!);
    }
  });
  return w.toText(RECORD);
}

/**
 * The record written by `encodeRecord` with the precision it was written in, or null if the text
 * is not one for this problem or its moves cannot be played.
 */
export function decodeRecord<P extends Problem>(def: PuzzleDefinition<P>, problem: P, text: string): { record: PlayRecord; precision: TimePrecision } | null {
  const r = Reader.of(text, RECORD);
  if (!r) return null;
  try {
    const initial = def.createState(problem);
    const origin = r.take(2) === 1n ? initial : readBoard(r, def, problem);
    const count = r.takeUint();
    const moves: Move[] = [];
    let precision: TimePrecision = "none";
    if (count > 0) {
      const elements: Pick<Change, "layer" | "index">[] = [];
      const radixOf = new Map<Change["layer"], number>();
      for (const layer of LAYERS) {
        if (r.take(2) === 0n) continue;
        radixOf.set(layer, r.takeUint());
        for (const index of editableIndices(def, problem, initial, layer)) elements.push({ layer, index });
      }
      const kindRadix = r.takeUint();
      const maxChanges = r.takeUint();
      const byStep = r.take(2) === 1n;
      const stepBits = byStep ? r.takeUint() : 0;
      precision = TIME_PRECISIONS[r.takeUint()];
      if (!precision) return null;
      const maxRough = precision === "rough" ? Number(r.take(ROUGH_SECONDS.length)) + 1 : 0;
      const gapBits = precision !== "rough" && precision !== "none" ? r.takeUint() : 0;
      // Played while they are read, leaving out the changes that do nothing, as they may have done
      // something when other changes were implied. Digits past the end of the text read as 0, so
      // that a short text can claim such changes without end; every real one takes a character.
      const history = new PlayHistory(structuredClone(origin));
      let idle = 0;
      let time = 0;
      let position = 0;
      for (let m = 0; m < count; m++) {
        const kind = KINDS[Number(r.take(kindRadix))];
        if (!kind) return null;
        if (precision === "rough") time += ROUGH_SECONDS[Number(r.take(maxRough))] * 1000;
        else if (precision !== "none") time += r.takeUint(gapBits) * UNIT_MS[precision];
        if (kind === "changes") {
          const changes: Change[] = [];
          const n = Number(r.take(maxChanges)) + 1;
          for (let c = 0; c < n; c++) {
            position = byStep ? position + unzigzag(r.takeUint(stepBits)) : Number(r.take(elements.length));
            const element = elements[position];
            if (!element) return null;
            const ch = { ...element, value: Number(r.take(radixOf.get(element.layer)!)) };
            if (change(def, problem, history, ch, changes.length === 0)) changes.push(ch);
            else if (++idle > text.length) return null;
          }
          if (changes.length > 0) moves.push({ kind, time, changes });
          continue;
        }
        const move: Move = kind === "hint" ? hintRead(r, time) : { kind, time };
        if (!play(def, problem, history, move)) return null;
        moves.push(move);
      }
    }
    return r.done ? { record: { origin, moves }, precision } : null;
  } catch {
    return null;
  }
}

function hintRead(r: Reader, time: number): Move {
  const levels = r.takeUint();
  return { kind: "hint", time, level: Number(r.take(levels)) + 1, levels };
}
