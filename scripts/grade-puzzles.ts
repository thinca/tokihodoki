/**
 * Grades puzzles by the path the hints lead the player along: which techniques are needed, and
 * how many assumptions, of what length, are needed where no technique applies.
 *
 *   node scripts/grade-puzzles.ts [url... | @file...]    (defaults to the samples)
 *
 * A file lists puzzles one per line, the first word that is a puzzle URL being taken and the rest
 * of the line kept as its name; lines without one are skipped. Puzzles collected from sites, such
 * as パズルスクエアJP, are made by others, so such lists are kept out of the repository.
 */
import "../src/core/native-node.ts";
import { findHypothesis, hasOtherSolution, propagate } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { readFileSync } from "node:fs";
import { samples } from "../src/samples.ts";

export interface Grade {
  solved: boolean;
  /** Number of deductions per technique id. */
  techniques: Map<string, number>;
  /** Highest difficulty among the techniques used. */
  maxDifficulty: number;
  /** Number of steps from each assumption to its contradiction. */
  hypotheses: number[];
}

export interface GradeLimits {
  timeLimitMs?: number;
  /** Gives up, as unsolved, when more assumptions are needed. */
  maxHypotheses?: number;
  /** Looks only for assumptions reaching a contradiction within this many steps. */
  maxHypothesisSteps?: number;
}

export function grade<P extends Problem>(def: PuzzleDefinition<P>, problem: P, limits: GradeLimits = {}): Grade {
  const { timeLimitMs = 20000, maxHypotheses = Infinity, maxHypothesisSteps } = limits;
  const deadline = performance.now() + timeLimitMs;
  const techniques = new Map<string, number>();
  const hypotheses: number[] = [];
  let state = def.createState(problem);
  for (;;) {
    const result = propagate(def, problem, state);
    for (const step of result.steps) techniques.set(step.techniqueId, (techniques.get(step.techniqueId) ?? 0) + 1);
    state = result.state;
    if (result.contradiction) break;
    if (def.check(problem, state).solved) {
      if (hasOtherSolution(def, problem, state)) break;
      const maxDifficulty = Math.max(0, ...[...techniques.keys()].map((id) => def.techniques.find((t) => t.id === id)!.difficulty));
      return { solved: true, techniques, maxDifficulty, hypotheses };
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0 || hypotheses.length >= maxHypotheses) break;
    // The same search as the hints, so that the lengths are those the player is shown.
    const hypothesis = findHypothesis(def, problem, state, {
      timeLimitMs: remaining,
      ...(maxHypothesisSteps === undefined ? {} : { maxSteps: maxHypothesisSteps - 1 }),
    });
    if (!hypothesis) break;
    hypotheses.push(hypothesis.steps.length + 1);
    state = cloneState(state);
    for (const ch of hypothesis.conclusion) state[ch.layer][ch.index] = ch.value;
  }
  return { solved: false, techniques, maxDifficulty: 0, hypotheses };
}

/** Whether the clue positions are symmetric under a half turn. */
export function pointSymmetric(cols: number, rows: number, clued: (cell: number) => boolean): boolean {
  const count = cols * rows;
  for (let c = 0; c < count; c++) if (clued(c) !== clued(count - 1 - c)) return false;
  return true;
}

/** Whether the clues, or the rooms and their clues, are symmetric under a half turn. */
function symmetric(problem: Problem): boolean | null {
  const { grid } = problem;
  const { clues } = problem as Problem & { clues?: number[] };
  if (clues) return pointSymmetric(grid.cols, grid.rows, (c) => clues[c] >= 0);
  const { rooms, roomOf, borderEdges } = problem as Problem & { rooms?: { clue: number }[]; roomOf?: number[]; borderEdges?: Set<number> };
  if (!rooms || !roomOf || !borderEdges) return null;
  for (const e of borderEdges) {
    const { r, c, horizontal } = grid.edgePosition(e);
    if (!borderEdges.has(horizontal ? grid.hEdge(grid.rows - r, grid.cols - 1 - c) : grid.vEdge(grid.rows - 1 - r, grid.cols - c))) return false;
  }
  return pointSymmetric(grid.cols, grid.rows, (c) => rooms[roomOf[c]].clue >= 0);
}

export function describeGrade<P extends Problem>(def: PuzzleDefinition<P>, g: Grade): string {
  if (!g.solved) return "not solved";
  const used = def.techniques
    .filter((t) => g.techniques.has(t.id))
    .sort((a, b) => a.difficulty - b.difficulty)
    .map((t) => `${t.name}(${t.kind === "rule" ? "R" : "P"}${t.difficulty}) x${g.techniques.get(t.id)}`);
  return `max difficulty ${g.maxDifficulty}, hypotheses [${g.hypotheses.join(", ")}]\n  ${used.join("\n  ")}`;
}

/** The puzzles named on the command line, reading the lists of files given as "@file". Those of one name are told apart by a number. */
export function targetsOf(args: string[]): { name: string; url: string }[] {
  const targets = args.flatMap((arg) => {
    if (!arg.startsWith("@")) return [{ name: arg, url: arg }];
    return readFileSync(arg.slice(1), "utf8")
      .split("\n")
      .flatMap((line) => {
        const words = line.split(/\s+/);
        const url = words.find((w) => parsePzprUrl(w));
        return url ? [{ name: words.filter((w) => w !== url).join(" ") || url, url }] : [];
      });
  });
  const named = new Map<string, number>();
  return targets.map(({ name, url }) => {
    const count = (named.get(name) ?? 0) + 1;
    named.set(name, count);
    return { name: count > 1 ? `${name} (${count})` : name, url };
  });
}

if (import.meta.main) {
  const targets = process.argv.length > 2 ? targetsOf(process.argv.slice(2)) : samples;
  const tally = new Map<string, { plain: number; assumed: number; unsolved: number }>();
  for (const { name, url } of targets) {
    const parsed = parsePzprUrl(url)!;
    const def = findPuzzleByPzprId(parsed.pid);
    if (!def) {
      console.log(`${name}: not supported`);
      continue;
    }
    const problem = def.decode(parsed);
    const sym = symmetric(problem);
    const g = grade(def, problem);
    console.log(`${name}${sym === null ? "" : sym ? " [symmetric]" : " [asymmetric]"}: ${describeGrade(def, g)}`);
    const counts = tally.get(def.name) ?? { plain: 0, assumed: 0, unsolved: 0 };
    if (!g.solved) counts.unsolved++;
    else if (g.hypotheses.length > 0) counts.assumed++;
    else counts.plain++;
    tally.set(def.name, counts);
  }
  for (const [puzzle, { plain, assumed, unsolved }] of tally) {
    console.log(`${puzzle}: ${plain} by techniques alone, ${assumed} with assumptions, ${unsolved} not solved`);
  }
}
