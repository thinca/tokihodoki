import { Grid } from "../../core/grid.ts";
import type { Change, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import {
  BLACK,
  UNKNOWN,
  WHITE,
  blocks2x2,
  findRegions,
  growth,
  islandDistances,
  reachableCells,
  requiredSize,
  type NurikabeProblem,
  type Region,
} from "./model.ts";

type NurikabeTechnique = Technique<NurikabeProblem>;

/** An example board from rows of clues ("." for none). */
function nurikabeExample(rows: string[], open: Side[]): TechniqueExample<NurikabeProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const clues = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? -1 : Number(ch))));
  return { problem: { grid, clues }, state: { cells: clues.map((clue) => (clue === -1 ? UNKNOWN : WHITE)), edges: [], notes: [] }, open };
}

function setAll(cells: Iterable<number>, value: number): Change[] {
  return [...cells].map((index) => ({ layer: "cells", index, value }));
}

const one: NurikabeTechnique = {
  id: "nurikabe.one",
  name: "1 のまわり",
  kind: "pattern",
  lookFor: "1 が書かれたマスを探してみましょう。",
  description: "1 の島はそのマスだけで完成しています。上下左右のマスはすべて黒マスになります。",
  example: () => nurikabeExample(["...", ".1.", "..."], ["top", "bottom", "left", "right"]),
  difficulty: 1,
  *find(problem, state) {
    const { grid, clues } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] !== 1) continue;
      const unknown = grid.cellNeighbors[c].filter((n) => state.cells[n] === UNKNOWN);
      if (unknown.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ 1 のまわりを見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setAll(unknown, BLACK),
        message: "A の 1 の島は A の 1 マスだけなので、まわり ? は黒マス",
      };
    }
  },
};

const separate: NurikabeTechnique = {
  id: "nurikabe.separate",
  name: "2 つの島の間",
  kind: "rule",
  lookFor: "違う数字の島どうしが、1 マスをはさんで近づいているところを探してみましょう。",
  description: "数字を含む 2 つの島の両方に接しているマスを白にすると島がつながってしまいます。そのマスは黒マスです。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    const whites = findRegions(problem, state, WHITE);
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== UNKNOWN) continue;
      const islands = new Set<number>();
      for (const n of grid.cellNeighbors[c]) {
        const id = whites.of[n];
        if (id >= 0 && whites.list[id].clues.length > 0) islands.add(id);
      }
      if (islands.size < 2) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスが、どの島に接しているか見てみましょう。"),
        reasons: [...islands].flatMap((id, i) => labeled(String.fromCharCode(65 + i), cellHighlights(whites.list[id].cells, "reason"))),
        changes: setAll([c], BLACK),
        message: `? は ${[...islands].map((_, i) => String.fromCharCode(65 + i)).join(" と ")} の島に接しているので、黒マス`,
      };
    }
  },
};

const islandComplete: NurikabeTechnique = {
  id: "nurikabe.island-complete",
  name: "完成した島を囲む",
  kind: "rule",
  lookFor: "数字と同じ大きさになった島を探してみましょう。",
  description: "数字と同じ大きさになった島はもう広がりません。まわりのマスはすべて黒マスです。",
  difficulty: 2,
  *find(problem, state) {
    const whites = findRegions(problem, state, WHITE);
    for (const region of whites.list) {
      const size = requiredSize(problem, region);
      if (size === null || region.cells.length !== size || region.exits.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだ島の大きさを、数字と比べてみましょう。"),
        reasons: labeled("A", cellHighlights(region.cells, "reason")),
        changes: setAll(region.exits, BLACK),
        message: `A の島は ${size} マスで完成しているので、まわり ? は黒マス`,
      };
    }
  },
};

const pool: NurikabeTechnique = {
  id: "nurikabe.pool",
  name: "2×2 の黒を避ける",
  kind: "rule",
  lookFor: "黒マスが 2×2 のかたまりになりかけているところを探してみましょう。",
  description: "黒マスは 2×2 のかたまりになりません。2×2 のうち 3 マスが黒なら、残りの 1 マスは白です。",
  difficulty: 3,
  *find(problem, state) {
    for (const block of blocks2x2(problem)) {
      const blacks = block.filter((c) => state.cells[c] === BLACK);
      const unknown = block.filter((c) => state.cells[c] === UNKNOWN);
      if (blacks.length !== 3 || unknown.length !== 1) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(blacks, "focus"), "枠で囲んだ黒マスのかたまりを見てみましょう。"),
        reasons: labeled("A", cellHighlights(blacks, "reason")),
        changes: setAll(unknown, WHITE),
        message: "? を黒にすると A と合わせて 2×2 の黒マスができてしまうので、白マス",
      };
    }
  },
};

const islandExit: NurikabeTechnique = {
  id: "nurikabe.island-exit",
  name: "島の出口が 1 つ",
  kind: "rule",
  lookFor: "まだ大きさが足りないのに、広がれる方向が限られている島を探してみましょう。",
  description:
    "まだ大きさが足りない島（または数字につながっていない白マス）の広がる先が 1 マスしかなければ、そのマスは白です。",
  difficulty: 4,
  *find(problem, state) {
    const whites = findRegions(problem, state, WHITE);
    for (const region of whites.list) {
      if (region.exits.length !== 1) continue;
      const orphan = region.clues.length === 0;
      const size = requiredSize(problem, region);
      if (!orphan && !(size !== null && region.cells.length < size)) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだ白マスが広がれる方向を探してみましょう。"),
        reasons: labeled("A", cellHighlights(region.cells, "reason")),
        changes: setAll(region.exits, WHITE),
        message:
          orphan
            ? "A の白マスは数字のある島につながる必要があり、行き先は ? しかありません"
            : `A の島はあと ${size! - region.cells.length} マス必要で、広がれるのは ? だけです`,
      };
    }
  },
};

const wallExit: NurikabeTechnique = {
  id: "nurikabe.wall-exit",
  name: "黒マスの出口が 1 つ",
  kind: "rule",
  lookFor: "ほかの黒マスへつながる道が限られている、黒マスのかたまりを探してみましょう。",
  description: "黒マスはすべてつながります。ほかの黒マスとつながるための出口が 1 マスしかなければ、そのマスは黒です。",
  difficulty: 4,
  *find(problem, state) {
    const blacks = findRegions(problem, state, BLACK);
    if (blacks.list.length < 2) return;
    for (const region of blacks.list) {
      if (region.exits.length !== 1) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだ黒マスのかたまりが、ほかの黒マスへつながる道を探してみましょう。"),
        reasons: labeled("A", cellHighlights(region.cells, "reason")),
        changes: setAll(region.exits, BLACK),
        message: "A の黒マスのかたまりがほかの黒マスとつながるには、? を通るしかありません",
      };
    }
  },
};

const unreachable: NurikabeTechnique = {
  id: "nurikabe.unreachable",
  name: "どの島も届かないマス",
  kind: "rule",
  lookFor: "どの数字からも遠く離れたマスを探してみましょう。",
  description:
    "どの数字の島からも、大きさの範囲内でたどり着けないマスは白になれません。黒マスです。" +
    "ほかの数字の島に接するマスは、通ると 2 つの島がつながってしまうので、道の途中には使えません。",
  difficulty: 5,
  *find(problem, state) {
    const whites = findRegions(problem, state, WHITE);
    const reachable = reachableCells(problem, state, whites);
    const islands = whites.list.flatMap((region, id) => {
      const budget = growth(problem, region);
      if (budget === null) return [];
      return [
        {
          region,
          budget,
          avoiding: islandDistances(problem, state, whites, id, true),
          ignoring: islandDistances(problem, state, whites, id, false, budget),
        },
      ];
    });
    for (let c = 0; c < problem.grid.cellCount; c++) {
      if (state.cells[c] !== UNKNOWN || reachable[c]) continue;
      yield {
        techniqueId: this.id,
        ...unreachableReason(islands, c),
        changes: setAll([c], BLACK),
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスに、届く島があるか考えてみましょう。"),
      };
    }
  },
};

interface IslandReach {
  region: Region;
  budget: number;
  /** Distances along paths that do not touch other numbered islands. */
  avoiding: Map<number, number>;
  /** Distances within the budget along any path. */
  ignoring: Map<number, number>;
}

/** Names the island that comes closest, so that the player can check why it falls short. */
function unreachableReason(islands: IslandReach[], cell: number): { reasons: Highlight[]; message: string } {
  const blocked = islands.filter((i) => i.ignoring.has(cell));
  if (blocked.length > 0) {
    return {
      reasons: labeled("A", cellHighlights(blocked.flatMap((i) => i.region.cells), "reason")),
      message: "A の島は距離では届きますが、途中でほかの数字の島に接してしまうので届きません。ほかの島も届かないので、? は黒マス",
    };
  }
  const shortfall = (i: IslandReach) => i.avoiding.get(cell)! - i.budget;
  const nearest = islands.filter((i) => i.avoiding.has(cell)).sort((a, b) => shortfall(a) - shortfall(b))[0];
  if (!nearest) return { reasons: [], message: "? へ通じる道がどの島にもないので、黒マス" };
  return {
    reasons: labeled("A", cellHighlights(nearest.region.cells, "reason")),
    message:
      `A の島はあと ${nearest.budget} マスしか広げられませんが、? まで届くには ${nearest.avoiding.get(cell)} マス必要です。` +
      "ほかの島も届かないので、黒マス",
  };
}

const lastCell: NurikabeTechnique = {
  id: "nurikabe.last-cell",
  name: "あと 1 マスの島",
  kind: "pattern",
  lookFor: "あと 1 マスで完成する島を探してみましょう。2 の数字の斜めのマスが代表例です。",
  description:
    "あと 1 マス広がれば完成する島では、広がる先の候補のどれとも隣り合うマスは黒マスです。" +
    "島がどちらに広がっても、そのマスは完成した島に接するためです。2 の斜めのマスが代表例です。",
  example: () => nurikabeExample(["2..", "...", "..."], ["bottom", "right"]),
  difficulty: 3,
  *find(problem, state) {
    const { grid } = problem;
    const whites = findRegions(problem, state, WHITE);
    for (const region of whites.list) {
      const size = requiredSize(problem, region);
      if (size === null || region.cells.length !== size - 1 || region.exits.length < 2) continue;
      const [first, ...rest] = region.exits;
      const shared = grid.cellNeighbors[first].filter(
        (c) => state.cells[c] === UNKNOWN && !region.exits.includes(c) && rest.every((e) => grid.cellNeighbors[e].includes(c)),
      );
      if (shared.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだ島が、あと 1 マスでどこに広がれるか見てみましょう。"),
        reasons: [...labeled("A", cellHighlights(region.cells, "reason")), ...labeled("B", cellHighlights(region.exits, "reason"))],
        changes: setAll(shared, BLACK),
        message: "A の島はあと 1 マスで完成します。B のどちらに広がっても、? は完成した島に接するので黒マス",
      };
    }
  },
};

const onlyRoute: NurikabeTechnique = {
  id: "nurikabe.only-route",
  name: "白マスへ届く唯一の道",
  kind: "rule",
  lookFor: "数字につながっていない白マスで、島から届く道が限られているものを探してみましょう。",
  description:
    "数字につながっていない白マスは、いずれどこかの島の一部になります。" +
    "島からその白マスへ届く道がすべて通るマスは、黒にすると届かなくなるので白マスです。",
  difficulty: 6,
  *find(problem, state) {
    const { grid } = problem;
    const strays = findRegions(problem, state, WHITE).list.filter((r) => r.clues.length === 0);
    if (strays.length === 0) return;
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== UNKNOWN) continue;
      const blocked = { ...state, cells: state.cells.slice() };
      blocked.cells[c] = BLACK;
      const whites = findRegions(problem, blocked, WHITE);
      const reachable = reachableCells(problem, blocked, whites);
      const cutOff = whites.list.find((r) => r.clues.length === 0 && !r.cells.some((x) => reachable[x]));
      if (!cutOff) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(cutOff.cells, "focus"), "枠で囲んだ白マスに、島が届く道を探してみましょう。"),
        reasons: labeled("A", cellHighlights(cutOff.cells, "reason")),
        changes: setAll([c], WHITE),
        message: "? を黒にすると、A の白マスにどの島も届かなくなるので、白マス",
      };
    }
  },
};

export const nurikabeTechniques: NurikabeTechnique[] = [one, separate, islandComplete, lastCell, pool, islandExit, wallExit, unreachable, onlyRoute];
