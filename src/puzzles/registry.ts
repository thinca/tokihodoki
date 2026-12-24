import type { PzprUrl } from "../core/pzpr-url.ts";
import type { Problem, PuzzleDefinition } from "../core/types.ts";
import { evolmino } from "./evolmino/index.ts";
import { hashi } from "./hashi/index.ts";
import { heyawake } from "./heyawake/index.ts";
import { lightUp } from "./lightup/index.ts";
import { masyu } from "./masyu/index.ts";
import { numberlink } from "./numberlink/index.ts";
import { nurikabe } from "./nurikabe/index.ts";
import { shikaku } from "./shikaku/index.ts";
import { slither } from "./slither/index.ts";
import { sudoku } from "./sudoku/index.ts";
import { yajilin } from "./yajilin/index.ts";

export const puzzles: PuzzleDefinition<Problem>[] = [
  slither as unknown as PuzzleDefinition<Problem>,
  nurikabe as unknown as PuzzleDefinition<Problem>,
  heyawake as unknown as PuzzleDefinition<Problem>,
  sudoku as unknown as PuzzleDefinition<Problem>,
  lightUp as unknown as PuzzleDefinition<Problem>,
  shikaku as unknown as PuzzleDefinition<Problem>,
  hashi as unknown as PuzzleDefinition<Problem>,
  masyu as unknown as PuzzleDefinition<Problem>,
  yajilin as unknown as PuzzleDefinition<Problem>,
  numberlink as unknown as PuzzleDefinition<Problem>,
  evolmino as unknown as PuzzleDefinition<Problem>,
];

export function findPuzzleByPzprId(pid: string): PuzzleDefinition<Problem> | undefined {
  return puzzles.find((p) => p.pzprIds.includes(pid));
}

/** Whether the URL tells of rules beside those of the puzzle, as a loop that has to pass every point. */
export function hasOtherRules({ displayFlags }: PuzzleDefinition<Problem>, { variant, pflag }: PzprUrl): boolean {
  return variant !== null || [...pflag].some((flag) => !displayFlags?.includes(flag));
}
