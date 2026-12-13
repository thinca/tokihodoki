import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negative, positive, solveUniquely, type Literal } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { satSolveResult } from "../common.ts";
import { BRIDGE, NONE, firstOf, groupsOf, secondOf, type HashiProblem } from "./model.ts";

/**
 * Solves Hashikake for the answer and the mistake check by putting the rules to a SAT solver, two
 * variables per link, numbered as its elements: at least one bridge, and two. Connected islands
 * would take too many clauses up front: each solution with them apart is ruled out instead, by
 * asking for a bridge out of a group it leaves cut off.
 */
export function solveHashi(problem: HashiProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { links, linksOf, islands, clues, crossings } = problem;
  const solver = new SatSolver();
  for (let e = 0; e < links.length * 2; e++) solver.newVariable();
  links.forEach((_, l) => {
    solver.addClause([negative(secondOf(l)), positive(firstOf(l))]);
    if (initial.edges[firstOf(l)] === BRIDGE) solver.addClause([positive(firstOf(l))]);
    if (initial.edges[firstOf(l)] === NONE) solver.addClause([negative(firstOf(l))]);
    if (initial.edges[secondOf(l)] === BRIDGE) solver.addClause([positive(secondOf(l))]);
  });
  islands.forEach((cell, i) => {
    if (clues[cell] >= 0) addCount(solver, linksOf[i].flatMap((l) => [positive(firstOf(l)), positive(secondOf(l))]), clues[cell], clues[cell]);
    else solver.addClause(linksOf[i].map((l) => positive(firstOf(l))));
  });
  for (const [a, b] of crossings) solver.addClause([negative(firstOf(a)), negative(firstOf(b))]);
  const elements = Array.from({ length: links.length * 2 }, (_, e) => e);
  const cuts = (value: (v: number) => boolean): Literal[][] => {
    const state: BoardState = { cells: [], edges: elements.map((e) => (value(e) ? BRIDGE : 0)), notes: [] };
    const group = groupsOf(problem, state);
    if (group.every((g) => g === 0)) return [];
    const groups = [...new Set(group)];
    return groups.map((g) => links.flatMap((link, l) => ((group[link.from] === g) !== (group[link.to] === g) ? [positive(firstOf(l))] : [])));
  };
  const result = solveUniquely(solver, elements, cuts, deadline);
  return satSolveResult(result, initial, (values) => ({
    cells: initial.cells.slice(),
    edges: values.map((on, e) => (on ? BRIDGE : e % 2 === 0 ? NONE : 0)),
    notes: initial.notes.slice(),
  }));
}
