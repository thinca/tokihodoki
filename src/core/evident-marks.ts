import { cloneState, type BoardState, type Change, type Problem, type PuzzleDefinition } from "./types.ts";

type Evident<P extends Problem> = Pick<PuzzleDefinition<P>, "evidentMarks">;

/** The board as a player reads it: with the marks evident from what is drawn. */
export function withEvidentMarks<P extends Problem>({ evidentMarks }: Evident<P>, problem: P, state: BoardState): BoardState {
  const marks = evidentMarks?.(problem, state) ?? [];
  if (marks.length === 0) return state;
  return applied(state, marks);
}

/** The changes without the marks evident once the others are made. */
export function withoutEvidentMarks<P extends Problem>({ evidentMarks }: Evident<P>, problem: P, state: BoardState, changes: Change[]): Change[] {
  if (!evidentMarks) return changes;
  const board = applied(state, changes);
  return changes.filter((ch) => {
    board[ch.layer][ch.index] = 0;
    const evident = evidentMarks(problem, board).some((mark) => mark.layer === ch.layer && mark.index === ch.index && mark.value === ch.value);
    board[ch.layer][ch.index] = ch.value;
    return !evident;
  });
}

function applied(state: BoardState, changes: Change[]): BoardState {
  const board = cloneState(state);
  for (const ch of changes) board[ch.layer][ch.index] = ch.value;
  return board;
}
