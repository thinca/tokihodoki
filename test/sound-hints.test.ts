import { describe, expect, it } from "vitest";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import { FOLLOWING_TIMEOUT, hintsOf, loadBoard } from "./hint-views.ts";

/** Generated boards on which the hints go through lines joined to nothing yet, narrow ways, ways compared and assumptions. */
const boards = [
  "numlin/7/7/i1n3i41n5i4l2h52l3",
  "numlin/7/7/g4l5o3i5j1m14o232",
  "mashu/8/8/306090a000114949002000",
  "yajilin/8/8/f21c22b224023a30o12i21k13c4242a32a",
  "akari/10/10/g.hblcgag.k66.gckb71.j..gc.m8.g6bibgag.nbc",
  "nurikabe/9/9/g1g1g1r1k1l7i6g1k5p2g3g1i1l4l1j",
  "hashikake/11/11/2h2i2h3h1h5h2i1g2h2i4o1g3h3g6g2v2h6i4r2h1g4i3r1g3i3h2g",
  "sudoku/9/9/i6j5g65i7j239h1k16g49h9i5h84g57k7h614j6i93g5j4i",
  "slither/7/7/2cl32102dhbabh1708ag2dbd",
].map((url) => loadBoard(url, url));

describe("the only solution", () => {
  it.each(boards)("agrees with all the techniques decide along the hints of $name", { timeout: FOLLOWING_TIMEOUT }, (board) => {
    const { def, problem } = board;
    const { status, state: solved } = def.solveAnswer(problem, def.createState(problem), 10_000);
    expect(status).toBe("solved");
    const solution = def.completeSolution(problem, solved);
    let last = "";
    for (const { hint, state } of hintsOf(board)) {
      last = hint.type;
      const read = withEvidentMarks(def, problem, state);
      for (const technique of def.techniques) {
        for (const { changes } of technique.find(problem, read)) {
          for (const ch of changes) expect(solution[ch.layer][ch.index], technique.id).toBe(ch.value);
        }
      }
    }
    expect(last).toBe("solved");
  });
});
