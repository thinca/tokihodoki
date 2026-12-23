import { boardOf } from "../../core/native.ts";
import type { AssumptionCandidate, BoardState, Change, Highlight } from "../../core/types.ts";
import { cellHighlights, labeled } from "../common.ts";
import { SQUARE, UNKNOWN, engineOf, type EvolminoProblem } from "./model.ts";

/**
 * A place a player looks at while filling an arrow, which assumptions stay at: the stretch of an
 * arrow between two blocks placed on it, or before the first or after the last of them, with the
 * arrow cells there still undecided; or a block placed on an arrow, with the cells it may spread
 * over. `blocks` gives the arrow cell of each block the place is told by, -1 for none.
 */
interface Place {
  stretch: boolean;
  blocks: [number, number];
  cells: number[];
}

function placesOf(problem: EvolminoProblem, state: BoardState): Place[] {
  const rows: number[][] = engineOf(problem).places(...boardOf(state));
  return rows.map(([kind, first, second, ...cells]) => ({ stretch: kind === 0, blocks: [first, second], cells }));
}

function samePlace(a: Place, b: Place): boolean {
  return a.stretch === b.stretch && a.blocks[0] === b.blocks[0] && a.blocks[1] === b.blocks[1];
}

function blockAt(problem: EvolminoProblem, state: BoardState, anchor: number): number[] {
  const cells = [anchor];
  for (let k = 0; k < cells.length; k++) {
    for (const m of problem.grid.cellNeighbors[cells[k]]) {
      if (state.cells[m] === SQUARE && !cells.includes(m)) cells.push(m);
    }
  }
  return cells;
}

/**
 * How near the last move a place is: 0 for the place the move was made at, told on the board as
 * it was before the move, or the block the move added a square to; 1 for a stretch beside that
 * block, where a player goes on once the block is done; none for any other. A cell the move
 * cleared is no place the player is at work.
 */
function nearLastMove(problem: EvolminoProblem, state: BoardState, lastMove: readonly Change[]): (place: Place) => number | undefined {
  const moved = lastMove.filter((ch) => ch.layer === "cells" && ch.value !== UNKNOWN).map((ch) => ch.index);
  if (moved.length === 0) return () => undefined;
  const before: BoardState = { ...state, cells: state.cells.slice() };
  for (const cell of moved) if (!problem.shaded[cell] && !problem.given[cell]) before.cells[cell] = UNKNOWN;
  const left = placesOf(problem, before).filter((place) => moved.some((cell) => place.cells.includes(cell)));
  const grown = (anchor: number) => anchor >= 0 && state.cells[anchor] === SQUARE && blockAt(problem, state, anchor).some((cell) => moved.includes(cell));
  return (place) => {
    if (left.some((other) => samePlace(place, other)) || (!place.stretch && grown(place.blocks[0]))) return 0;
    return place.stretch && place.blocks.some(grown) ? 1 : undefined;
  };
}

/** The candidates with those of the places near the last move told as such (`near`), so that the hints go on where they are. */
export function candidatesByPlace(problem: EvolminoProblem, state: BoardState, candidates: AssumptionCandidate[], lastMove: readonly Change[] = []): AssumptionCandidate[] {
  const near = nearLastMove(problem, state, lastMove);
  const nearOf = new Map<number, number>();
  for (const place of placesOf(problem, state)) {
    const n = near(place);
    if (n !== undefined) for (const cell of place.cells) nearOf.set(cell, Math.min(n, nearOf.get(cell) ?? n));
  }
  if (nearOf.size === 0) return candidates;
  return candidates.map((candidate) => (candidate.layer === "cells" && nearOf.has(candidate.index) ? { ...candidate, near: nearOf.get(candidate.index)! } : candidate));
}

/** What an assumption at the cell looks into, where the cell lies at a place, and whether the last move was made there too. */
export function describePlace(problem: EvolminoProblem, state: BoardState, assumption: Change, lastMove: readonly Change[] = []): { message: string; highlights: Highlight[] } | null {
  const place = placesOf(problem, state).find((p) => p.cells.includes(assumption.index));
  if (!place) return null;
  const on = nearLastMove(problem, state, lastMove)(place) === 0 ? "引き続き、" : "";
  const [first, second] = place.blocks;
  const block = (label: string, anchor: number) => labeled(label, cellHighlights(blockAt(problem, state, anchor), "reason"));
  if (!place.stretch) {
    return { message: `仮 は、ブロック A が広がれるマスです。${on}A がどこまで広がるかを調べます。`, highlights: block("A", first) };
  }
  if (first >= 0 && second >= 0) {
    return {
      message: `仮 は、矢印でブロック A とブロック B の間にあるマスです。${on}A と B の間にブロックをどう置けるかを調べます。`,
      highlights: [...block("A", first), ...block("B", second)],
    };
  }
  const [anchor, side] = first >= 0 ? [first, "後"] : [second, "前"];
  return { message: `仮 は、矢印でブロック A より${side}にあるマスです。${on}A の${side}にブロックを置けるかを調べます。`, highlights: block("A", anchor) };
}
