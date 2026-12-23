import { decodeSharedBoard } from "../src/core/board-code.ts";
import { findHint, type Hint } from "../src/core/engine.ts";
import { hintLevels, hintSteps, presentHint, type HintText, type HintView } from "../src/core/hint-presenter.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import type { BoardState, Change, Problem, PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";

/** Boards met on the way whose hints are hard to tell, besides the samples. */
export const midwayBoards = [
  "heyawake/8/8/2gkd30o20g00u3o0u3vg1vvg0g0h1h32g#1IQGfXPMrqV7Si1rpSb96loH",
  "heyawake/10/10/amldat8qtlrau5sbojuc01vu0u00fuv0f0fs0i10g0l0k1j0g",
  "heyawake/8/8/30o61i8ikl5003o0fvofe00021142022g0g",
  "evolmino/6/6/0660000f02000000080o756zp#1uJJud3VrGH7",
  "evolmino/7/7/660060066000600i0b20z4r0000z2460326661",
];

export interface Board {
  name: string;
  def: PuzzleDefinition<Problem>;
  problem: Problem;
  state: BoardState;
  lastMove: Change[];
}

export function loadBoard(name: string, url: string): Board {
  const [query, code] = url.split("#");
  const parsed = parsePzprUrl(query)!;
  const def = findPuzzleByPzprId(parsed.pid)!;
  const problem = def.decode(parsed);
  const shared = code ? decodeSharedBoard(def, problem, code)! : { state: def.createState(problem), lastMove: [] };
  return { name, def, problem, ...shared };
}

export function boards(): Board[] {
  return [...samples.map((s) => loadBoard(s.name, s.url)), ...midwayBoards.map((url) => loadBoard(url.slice(0, 40), url))];
}

export interface ShownView {
  board: string;
  hint: number;
  level: number;
  step?: number;
  view: HintView;
}

/** Every hint met while following the hints to the end, with the board it is given on. */
export function* hintsOf(board: Board, maxHints = 300): Generator<{ index: number; hint: Hint; state: BoardState; lastMove: Change[] }> {
  const { def, problem } = board;
  const state: BoardState = { cells: board.state.cells.slice(), edges: board.state.edges.slice(), notes: board.state.notes.slice() };
  let lastMove = board.lastMove;
  for (let i = 0; i < maxHints; i++) {
    const hint: Hint = findHint(def, problem, state, { lastMove });
    yield { index: i, hint, state: { cells: state.cells.slice(), edges: state.edges.slice(), notes: state.notes.slice() }, lastMove };
    const changes = hint.type === "deduction" ? hint.deduction.changes : hint.type === "hypothesis" ? hint.hypothesis.conclusion : null;
    if (!changes) return;
    for (const ch of changes) state[ch.layer][ch.index] = ch.value;
    lastMove = changes;
  }
}

/**
 * For a test following the hints of a board to the end: on a board taking many assumptions that
 * is seconds, and several times as long while the other test files run beside it.
 */
export const FOLLOWING_TIMEOUT = 60_000;

/** Every level and step of every hint met while following the hints to the end, or of the hints given. */
export function* hintViews(board: Board, hints: Iterable<{ index: number; hint: Hint; state: BoardState; lastMove?: Change[] }> = hintsOf(board)): Generator<ShownView> {
  const { def, problem } = board;
  for (const { index, hint, state, lastMove } of hints) {
    for (let level = 1; level <= hintLevels(hint); level++) {
      const steps = hintSteps(hint, level);
      for (let step = steps > 0 ? 0 : steps; step <= steps; step++) {
        yield { board: board.name, hint: index, level, step: steps > 0 ? step : undefined, view: presentHint(def, problem, state, hint, level, steps > 0 ? step : undefined, lastMove) };
      }
    }
  }
}

/**
 * The places carrying two labels that each name one place, so that they read as two places.
 * A letter naming a room may well cover cells another letter names within it, and `!` goes over
 * what letters name.
 */
export function stackedLabels(view: HintView): string[] {
  const lettered = view.highlights.filter((h) => h.label && /^[A-Z?仮]$/.test(h.label));
  const single = lettered.filter((h) => lettered.filter((o) => o.label === h.label).length === 1 || !/^[A-Z]$/.test(h.label!));
  const labels = new Map<string, Set<string>>();
  for (const h of single) labels.set(`${h.kind} ${h.index}`, (labels.get(`${h.kind} ${h.index}`) ?? new Set()).add(h.label!));
  return [...labels].filter(([, ls]) => ls.size > 1).map(([place, ls]) => `${place} is labeled ${[...ls].join(" and ")}`);
}

/** The text as the player reads it, with techniques by name. */
export function plainText(def: PuzzleDefinition<Problem>, text: HintText): string {
  if (typeof text === "string") return text;
  return text.map((part) => (typeof part === "string" ? part : (def.techniques.find((t) => t.id === part.technique)?.name ?? "?"))).join("");
}

const LABEL = /(?<![A-Za-z0-9])[A-Z]\d*(?![A-Za-z0-9]| 字)|\?|!|仮(?= )/g;

/** Labels the text names, leaving out the names of techniques. */
export function labelsIn(text: HintText): Set<string> {
  const parts = typeof text === "string" ? [text] : text.filter((p): p is string => typeof p === "string");
  const numbers = parts.flatMap((p) => [...p.matchAll(/((?:\d+、)*\d+) の線/g)].flatMap((m) => m[1].split("、")));
  return new Set([...parts.flatMap((p) => p.match(LABEL) ?? []), ...numbers]);
}

/** Wording against docs/hint-guidelines.md that can be told from the text alone. */
export function wordingProblems(text: string, few: number): string[] {
  const problems: string[] = [];
  for (const sentence of text.split(/(?<=。)/)) {
    if (/(?<![\d.])1 (通り|つ|か所)[^。]*(どれも|どの|順に|それぞれ)/.test(sentence)) problems.push(`one, told as many: ${sentence}`);
    if (/(?<![\d.])2 通り[^。]*(どれも|どの)/.test(sentence)) problems.push(`two, told as many: ${sentence}`);
    if (/(?<![A-Za-z0-9]|[A-Z]、)[A-Z]、[A-Z](?!、|[A-Za-z]) は[^。]*どれも/.test(sentence)) problems.push(`two, told as many: ${sentence}`);
    for (const m of sentence.matchAll(/(\d+) (通り|か所)[^。]*(少ない|限られ|しかない|しかありません)/g)) {
      if (Number(m[1]) > few) problems.push(`not few: ${sentence}`);
    }
    if (/どれの/.test(sentence)) problems.push(`"どれの" for "どの": ${sentence}`);
    if (/(?<!と )[A-Z?]、[A-Z?] と [A-Z?](?![A-Za-z])/.test(sentence)) problems.push(`と before the last of a list alone: ${sentence}`);
    if (/ここ(?!に注目)|この(部屋|マス|辺|線|数字|シマ|列|ブロック)/.test(sentence)) problems.push(`refers by "this": ${sentence}`);
    if (/[るくつ]と、[^。]*[るくつ]と、/.test(sentence)) problems.push(`one supposition inside another, told alike with "と": ${sentence}`);
    if (/ので決まります/.test(sentence)) problems.push(`decided to nothing: ${sentence}`);
    if (/(?<!で)は[黒白]マスにすると/.test(sentence)) problems.push(`supposition told with "は": ${sentence}`);
    if (/[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}](?:[A-Z](?![A-Za-z])|[?!])|(?<![A-Za-z])[A-Z?!][\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(sentence)) {
      problems.push(`label not spaced from words: ${sentence}`);
    }
  }
  return problems;
}

/** Quantifiers for three or more told of a label naming no more than two places. */
export function labelCountProblems(text: string, highlights: { label?: string }[]): string[] {
  const sizes = new Map<string, number>();
  for (const h of highlights) if (h.label && /^[A-Z?]$/.test(h.label)) sizes.set(h.label, (sizes.get(h.label) ?? 0) + 1);
  return [...sizes]
    .filter(([label, size]) => size <= 2 && new RegExp(`残りの ${label} は|${label} のどれか|${label} は(すべて|どれも)|どの ${label}`.replaceAll("?", "\\?")).test(text))
    .map(([label, size]) => `${label} of ${size}, told as many: ${text}`)
    .concat(
      [...text.matchAll(/(?<![A-Z、] ?)([A-Z]) と ([A-Z]) の島の数字がどれも/g)]
        .filter(([, a, b]) => sizes.get(a) === 1 && sizes.get(b) === 1)
        .map(([, a, b]) => `${a} and ${b} of one island each, told as many: ${text}`),
    );
}
