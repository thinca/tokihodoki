/**
 * Checks the hints that assume something, as the page shows them, along the hints through each
 * puzzle: steps told after the board already breaks a rule (`early`, or `reason` when the rule
 * broken first is not the one the hint names), steps the contradiction does not need
 * (`needless`), and hints that a shorter way to a contradiction would tell in fewer steps, from
 * the same assumption or another (`shorter`). Written as
 * suggestions for `judge-advice.ts`, as `rediscover.ts --flags` writes them.
 *
 *   node scripts/check-hypotheses.ts [--gap=3] [--flags=<file>] url... | @file...
 */
import { writeFileSync } from "node:fs";
import "../src/core/native-node.ts";
import { assessAssumption, findHint, followAssessment, hintFromHypothesis, sortedTechniques, type Hint, type Hypothesis } from "../src/core/engine.ts";
import { encodeBoard } from "../src/core/board-code.ts";
import { hintLevels } from "../src/core/hint-presenter.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type BoardState, type Change, type Contradiction, type Deduction, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { targetsOf } from "./grade-puzzles.ts";
import { readingOf } from "./rediscover.ts";

export interface HypothesisFlag {
  kind: "early" | "reason" | "needless" | "shorter";
  line: string;
  cases: string[];
}

interface Puzzle {
  name: string;
  url: string;
  def: PuzzleDefinition<Problem>;
  problem: Problem;
}

/** A contradiction a player sees on the board at once, not one checked way by way. */
function plainContradiction(puzzle: Puzzle, state: BoardState): Contradiction | null {
  const found = puzzle.def.findContradiction(puzzle.problem, state);
  return found && !found.cases ? found : null;
}

function applied(state: BoardState, changes: readonly Change[]): BoardState {
  const next = cloneState(state);
  for (const ch of changes) next[ch.layer][ch.index] = ch.value;
  return next;
}

/** The first step after which the board breaks a rule, before the last, with the rule. */
export function earlyContradiction(puzzle: Puzzle, state: BoardState, hypothesis: Hypothesis): { after: number; contradiction: Contradiction } | null {
  let board = applied(state, [hypothesis.assumption]);
  for (const [i, step] of hypothesis.steps.slice(0, -1).entries()) {
    board = applied(board, step.changes);
    const contradiction = plainContradiction(puzzle, board);
    if (contradiction) return { after: i + 1, contradiction };
  }
  return null;
}

/** Whether some technique finds a deduction on the board that would change a decided element. */
function conflicting(puzzle: Puzzle, state: BoardState): boolean {
  return puzzle.def.techniques.some((t) => [...t.find(puzzle.problem, state)].some((d) => d.changes.some((ch) => state[ch.layer][ch.index] !== 0 && state[ch.layer][ch.index] !== ch.value)));
}

/**
 * The first step, other than one a player makes at once (`madeAtOnce`), that the contradiction
 * does not need: without it, the techniques still find each step after it, and the board still
 * ends breaking a rule.
 */
export function needlessStep(puzzle: Puzzle, state: BoardState, hypothesis: Hypothesis): number | null {
  const { def, problem } = puzzle;
  const key = (ch: Change) => `${ch.layer}:${ch.index}:${ch.value}`;
  const found = (board: BoardState) => new Set(def.techniques.flatMap((t) => [...t.find(problem, board)].flatMap((d) => d.changes.map(key))));
  const { steps } = hypothesis;
  for (const [i, left] of steps.entries()) {
    if (left.assumed || def.techniques.find((t) => t.id === left.techniqueId)?.madeAtOnce) continue;
    let board = applied(state, [hypothesis.assumption]);
    let follows = true;
    for (const step of steps.filter((s) => s !== left)) {
      const pending = step.changes.filter((ch) => board[ch.layer][ch.index] !== ch.value);
      if (pending.length === 0) continue;
      if (!step.assumed) {
        const findable = found(board);
        if (!pending.every((ch) => findable.has(key(ch)))) {
          follows = false;
          break;
        }
      }
      board = applied(board, pending);
    }
    if (follows && (plainContradiction(puzzle, board) || conflicting(puzzle, board))) return i + 1;
  }
  return null;
}

/**
 * The fewest deductions from `start` to a board breaking a rule or a deduction changing a decided
 * element, by techniques no harder than `maxDifficulty`, if within `maxDepth` and `budget` boards.
 */
function shortestContradiction(puzzle: Puzzle, start: BoardState, maxDepth: number, maxDifficulty: number, budget: number): { steps: Deduction[]; state: BoardState; contradiction: Contradiction } | null {
  const { def, problem } = puzzle;
  const techniques = sortedTechniques(def).filter((t) => t.difficulty <= maxDifficulty);
  const keyOf = (s: BoardState) => `${s.cells.join("")}|${s.edges.join("")}`;
  const seen = new Set([keyOf(start)]);
  let level = [{ state: start, steps: [] as Deduction[] }];
  for (let depth = 0; depth < maxDepth && level.length > 0; depth++) {
    const next: typeof level = [];
    for (const { state, steps } of level) {
      for (const technique of techniques) {
        for (const deduction of technique.find(problem, state)) {
          const changes = deduction.changes.filter((ch) => state[ch.layer][ch.index] !== ch.value);
          if (changes.length === 0) continue;
          const conflict = changes.find((ch) => state[ch.layer][ch.index] !== 0);
          if (conflict) return { steps, state, contradiction: { message: `${deduction.message}（決まっている要素と食い違う）`, highlights: [] } };
          const after = applied(state, changes);
          const key = keyOf(after);
          if (seen.has(key)) continue;
          seen.add(key);
          const path = [...steps, { ...deduction, changes }];
          const contradiction = plainContradiction(puzzle, after);
          if (contradiction) return { steps: path, state: after, contradiction };
          if (seen.size > budget) return null;
          next.push({ state: after, steps: path });
        }
      }
    }
    level = next;
  }
  return null;
}

/** The hint the page would show for the hypothesis. */
function shown(puzzle: Puzzle, state: BoardState, hypothesis: Hypothesis): Hypothesis {
  const hint = hintFromHypothesis(puzzle.def, puzzle.problem, state, hypothesis);
  return hint.type === "hypothesis" ? hint.hypothesis : hypothesis;
}

/**
 * A hint telling a contradiction in at least `gap` fewer steps than the hint does, as the page
 * would show it: from the same assumption by the fewest deductions, or from another assumption.
 */
export function shorterHypothesis(puzzle: Puzzle, state: BoardState, hypothesis: Hypothesis, gap: number): Hypothesis | null {
  const { def, problem } = puzzle;
  const length = hypothesis.steps.length;
  if (length <= gap) return null;
  let best: Hypothesis | null = null;
  const consider = (found: Hypothesis) => {
    const told = shown(puzzle, state, found);
    if (told.steps.length <= length - gap && (!best || told.steps.length < best.steps.length)) best = told;
  };
  if (hypothesis.steps.every((s) => !s.assumed)) {
    const hardest = Math.max(...hypothesis.steps.map((s) => def.techniques.find((t) => t.id === s.techniqueId)?.difficulty ?? Infinity));
    const assumed = applied(state, [hypothesis.assumption]);
    const found = shortestContradiction(puzzle, assumed, length - gap, hardest, 20000);
    if (found) consider({ ...hypothesis, steps: found.steps, contradiction: found.contradiction, hypotheticalState: found.state });
  }
  for (const candidate of def.assumptionCandidates(problem, state)) {
    const assessment = assessAssumption(def, problem, state, candidate, 2 * length);
    if (!assessment || assessment.assumption.index === hypothesis.assumption.index && assessment.assumption.layer === hypothesis.assumption.layer) continue;
    consider(followAssessment(def, problem, state, assessment));
  }
  return best;
}

/** The hints of the puzzle as the page shows them, one at a time after the last one is applied as a move. */
function* hintsOf(puzzle: Puzzle, maxHints = 500): Generator<{ index: number; hint: Hint; state: BoardState; lastMove: Change[] }> {
  const { def, problem } = puzzle;
  let state = def.createState(problem);
  let lastMove: Change[] = [];
  for (let i = 0; i < maxHints; i++) {
    const hint = findHint(def, problem, state, { lastMove });
    yield { index: i, hint, state, lastMove };
    const changes = hint.type === "deduction" ? hint.deduction.changes : hint.type === "hypothesis" ? hint.hypothesis.conclusion : null;
    if (!changes) return;
    state = applied(state, changes);
    lastMove = changes;
  }
}

/** The hypothesis as text for a reader without the page: the board, the assumption and each step. */
function describe(puzzle: Puzzle, state: BoardState, lastMove: Change[], hint: Hint, hypothesis: Hypothesis, title: string): string {
  const { def, problem, url } = puzzle;
  const reading = readingOf(parsePzprUrl(url)!.pid, problem);
  const element = (ch: Change) => reading?.facts({ ...ch, value: ch.value || 1 })[0]?.element;
  const nameOf = (ch: Change) => {
    const e = element(ch);
    return e === undefined || !reading ? `${ch.layer} ${ch.index}` : reading.name(e);
  };
  const assumed = hypothesis.assumption;
  const marks = new Map<number, string>();
  const e = element(assumed);
  if (e !== undefined) marks.set(e, "*");
  const query = url.slice(url.indexOf("?") + 1);
  return [
    title,
    `puzzle: ${puzzle.name} (${url})`,
    `shared board: ?${query}#${encodeBoard(def, problem, state, lastMove, { level: hintLevels(hint) })}`,
    ...(reading ? ["board before the hint (* marks the assumption):", reading.draw(state, marks)] : []),
    `assumption: ${nameOf(assumed)} = ${def.describeValue(assumed.layer, assumed.value)}`,
    ...hypothesis.steps.map((step, i) => `step ${i + 1} (${def.techniques.find((t) => t.id === step.techniqueId)?.name ?? step.techniqueId}): ${step.message} [decides ${step.changes.map(nameOf).join(" ")}]`),
    `contradiction: ${hypothesis.contradiction.message}`,
  ].join("\n");
}

/** What the hints that assume something on the puzzle could do better. */
export function checkHypotheses(puzzle: Puzzle, gap: number): HypothesisFlag[] {
  const flags: HypothesisFlag[] = [];
  for (const { index, hint, state, lastMove } of hintsOf(puzzle)) {
    if (hint.type !== "hypothesis") continue;
    const { hypothesis } = hint;
    const at = `${puzzle.name} hint ${index + 1}`;
    const told = describe(puzzle, state, lastMove, hint, hypothesis, "the hint as shown:");
    const early = earlyContradiction(puzzle, state, hypothesis);
    if (early) {
      const same = early.contradiction.message === hypothesis.contradiction.message;
      flags.push({
        kind: same ? "early" : "reason",
        line: `${at}: the board breaks a rule after step ${early.after} of ${hypothesis.steps.length} (${early.contradiction.message})${same ? "" : `, though the hint names another (${hypothesis.contradiction.message})`}`,
        cases: [told],
      });
      continue;
    }
    const needless = needlessStep(puzzle, state, hypothesis);
    if (needless !== null) {
      flags.push({ kind: "needless", line: `${at}: the contradiction does not need step ${needless} of ${hypothesis.steps.length}`, cases: [told] });
      continue;
    }
    const shorter = shorterHypothesis(puzzle, state, hypothesis, gap);
    if (shorter) {
      const same = shorter.assumption.layer === hypothesis.assumption.layer && shorter.assumption.index === hypothesis.assumption.index;
      flags.push({
        kind: "shorter",
        line: `${at}: ${shorter.steps.length} steps ${same ? "from the same assumption" : "from another assumption"} against ${hypothesis.steps.length} told`,
        cases: [told, describe(puzzle, state, lastMove, hint, shorter, "a shorter way:")],
      });
    }
  }
  return flags;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const gap = Number(option("gap") ?? 3);
  const flags: HypothesisFlag[] = [];
  for (const { name, url } of targetsOf(args.filter((a) => !a.startsWith("--")))) {
    const parsed = parsePzprUrl(url);
    const def = parsed && findPuzzleByPzprId(parsed.pid);
    if (!parsed || !def) continue;
    const found = checkHypotheses({ name, url, def: def as PuzzleDefinition<Problem>, problem: def.decode(parsed) }, gap);
    for (const flag of found) console.log(`[${flag.kind}] ${flag.line}`);
    flags.push(...found);
  }
  const out = option("flags");
  if (out) writeFileSync(out, flags.map((flag) => `${JSON.stringify(flag)}\n`).join(""));
}
