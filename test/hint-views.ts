import { decodeSharedBoard } from "../src/core/board-code.ts";
import { findHint, type Hint, type Hypothesis } from "../src/core/engine.ts";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import { hintLevels, hintSteps, presentHint, type HintText, type HintView } from "../src/core/hint-presenter.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type BoardState, type Change, type Deduction, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";

/** Boards met on the way whose hints are hard to tell, besides the samples. */
export const midwayBoards = [
  "heyawake/8/8/2gkd30o20g00u3o0u3vg1vvg0g0h1h32g#1IQGfXPMrqV7Si1rpSb96loH",
  "heyawake/10/10/amldat8qtlrau5sbojuc01vu0u00fuv0f0fs0i10g0l0k1j0g",
  "heyawake/8/8/30o61i8ikl5003o0fvofe00021142022g0g",
  "evolmino/6/6/0660000f02000000080o756zp#1uJJud3VrGH7",
  "evolmino/7/7/660060066000600i0b20z4r0000z2460326661",
  "evolmino/6/4/c2231f0630000900ine#1uRCcWRN-57",
  "evolmino/6/5/0093l2j100zek0000o#1mDB_sAfsHjL",
  "evolmino/6/7/209i3201i4000i9a00zd00000ke44042b#1R2r19HFnwQRGY3",
  "evolmino/6/5/600i0oi000hv00000hm3#1HuB-JYKZwQj",
  "sudoku/9/9/91h6g8s5g9h7g5g3j9g49i3h68j43k4325g8p8g5j1",
  "nurikabe/7/7/k1i7j4j2n1s1h9i#1CDPyeru3FZy57Q8BP",
  "heyawake/6/6/66662200o3ps2g01g0#1YICUwQwLyrh0WaP",
  "heyawake/8/8/30o61gc30o600vo01vo700000103g12g1#1r7BRuHpOWdZBruK43A_zhb",
  "heyawake/8/8/925aj59cgu8g0ij9hk8j6sd0021g1121g1g0#1bADb1JtyOqBqbdXD9opIPjf",
  "heyawake/7/8/8adb146318cc4e3tg008032230",
  "heyawake/6/4/1100vfvs.g2.g#1BsHQKhgz",
  "heyawake/5/4/kto091v211010#1b0Cj54-sr",
  "heyawake/5/5/pr5vvkbml2j0g#1yuBVqENBs7",
  "heyawake/8/3/sk510ftu000111201#16UHGpZuGh9Vbv",
  "heyawake/7/5/41utk02i1atg4111",
  "heyawake/5/7/4912d8s7v04811g231g#13GedKsi6E4oz",
  "heyawake/5/5/32lavfgc20012200#19YUZtovdtD",
  "nurikabe/5/4/h6w",
  "nurikabe/6/3/l6p9#12iIOAHyBBX",
  "nurikabe/4/5/i.g.h.g.k.h1#1kgD8i_YB",
  "nurikabe/7/3/g1o6i1j1#1vxBEeA5Ed",
  "nurikabe/4/5/k4o72i#1Y1GRRbjXKBH",
  "nurikabe/5/4/h3l21l4h#1WyzsLCirz",
  "nurikabe/4/5/k3g1l4g1i#1JfItB11l",
  "sudoku/9/9/k5g4g8k3g5h941k867p9g1n24l7i6h2h9h3g5j1",
  "shikaku/6/6/j.g56h6t6h23g5j",
  "shikaku/7/7/g.g1o.i2h4i3uai.1h1#1BywN-0QsuIHuay",
  "shikaku/6/7/j.g4h.o.i2k.g6m5g1#1DtDAZbphRC",
  "akari/5/5/ibhb..5.g.m#1E_Bgq3l3j",
  "numlin/3/3/1j.g22#1tLXsG",
  "hashikake/8/7/2p3g12g3k3o3h5h4o2h3h3g#1OSCwK3GwP1i",
  "hashikake/8/8/g2s1g3g42h2w2g4i3o1h3h3#1wJDANyGlpZCsm",
  "slither/5/6/g0005611611.110126021532a#1KBCmcvqEB9hEwFEgQ3tb8PCVm",
  "slither/4/5/kagc70bgc#1ymXhuEVmtdjgxjU6AW",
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

/** Steps of an assumption that no technique tells so on the board they come to: in the same words, about the same places and deciding as much. */
export function untoldSteps({ def, problem }: Board, state: BoardState, { assumption, steps }: Hypothesis): string[] {
  const named = ({ reasons }: Deduction) => reasons.flatMap((h) => (h.label ? [`${h.label} ${h.kind} ${h.index}`] : []));
  const board = cloneState(state);
  board[assumption.layer][assumption.index] = assumption.value;
  return steps.flatMap((step, i) => {
    const technique = def.techniques.find((t) => t.id === step.techniqueId);
    const places = new Set(named(step));
    const alike = technique ? [...technique.find(problem, withEvidentMarks(def, problem, board))].filter((d) => d.message === step.message && named(d).every((place) => places.has(place))) : [];
    const told = step.assumed || step.changes.every((ch) => alike.some((d) => d.changes.some((own) => own.layer === ch.layer && own.index === ch.index && own.value === ch.value)));
    for (const ch of step.changes) board[ch.layer][ch.index] = ch.value;
    return told ? [] : [`step ${i + 1} of ${steps.length} (${step.techniqueId}): ${step.message}`];
  });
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
  const numbers = parts.flatMap((p) => [...p.matchAll(/((?:\d+(?:、| と ))*\d+) の線/g)].flatMap((m) => m[1].split(/、| と /)));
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
    if (/(?<![A-Za-z])[A-Z?] と [A-Z?] と [A-Z?](?![A-Za-z])/.test(sentence)) problems.push(`more than two joined by と: ${sentence}`);
    if (/ここ(?!に注目)|この(部屋|[黒白]?マス|辺|線|数字|シマ|列|ブロック)/.test(sentence)) problems.push(`refers by "this": ${sentence}`);
    if (/(?<![\d〜])-\d/.test(sentence)) problems.push(`number of a "?" told by its code: ${sentence}`);
    if (/[るくつ]と、[^。]*[るくつ]と、/.test(sentence)) problems.push(`one supposition inside another, told alike with "と": ${sentence}`);
    if (/ので決まります/.test(sentence)) problems.push(`decided to nothing: ${sentence}`);
    if (/(?<!で)は[黒白]マスにすると/.test(sentence)) problems.push(`supposition told with "は": ${sentence}`);
    if (/[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}](?:[A-Z](?![A-Za-z])|[?!])|(?<![A-Za-z])[A-Z?!][\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(sentence)) {
      problems.push(`label not spaced from words: ${sentence}`);
    }
  }
  return problems;
}

/** Quantifiers for three or more told of a label naming no more than two places, or for two of one naming more. */
export function labelCountProblems(text: string, highlights: { label?: string }[]): string[] {
  const sizes = new Map<string, number>();
  for (const h of highlights) if (h.label && /^[A-Z?]$/.test(h.label)) sizes.set(h.label, (sizes.get(h.label) ?? 0) + 1);
  const many = (label: string) => new RegExp(`残りの ${label} は|(?<![、と・] ?)${label} (のどれ|は(すべて|どれも))|どの ${label}`).test(text);
  const two = (label: string) => new RegExp(`(?<![、と・] ?)${label} のどちら`).test(text);
  return [...sizes]
    .flatMap(([name, size]) => {
      const label = name.replace("?", "\\?");
      return size <= 2 && many(label) ? [`${name} of ${size}, told as many: ${text}`] : size > 2 && two(label) ? [`${name} of ${size}, told as two: ${text}`] : [];
    })
    .concat(
      [...text.matchAll(/(?<![A-Z、] ?)([A-Z]) と ([A-Z]) の島の数字がどれも/g)]
        .filter(([, a, b]) => sizes.get(a) === 1 && sizes.get(b) === 1)
        .map(([, a, b]) => `${a} and ${b} of one island each, told as many: ${text}`),
    );
}
