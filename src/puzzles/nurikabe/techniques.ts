import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Highlight, Side, Technique, TechniqueExample, TechniqueSource } from "../../core/types.ts";
import { cellGroups, cellHighlights, labeled, pointTo } from "../common.ts";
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
  type Regions,
} from "./model.ts";

type NurikabeTechnique = Technique<NurikabeProblem>;

const NIKOLI_NURIKABE: TechniqueSource = {
  title: "ニコリ「ぬりかべ」旧公式ページ",
  url: "https://web.archive.org/web/20120526192447/http://nikoli.co.jp/ja/puzzles/nurikabe.html",
};

const HAMSTER_NURIKABE: TechniqueSource = {
  title: "ハムスター「ニコリの数独＋2 第一集」ぬりかべのコツ",
  url: "https://www.hamster.co.jp/nikoli/first_collection/puzzle_nurikabe.htm",
};

const WIKI_NURIKABE: TechniqueSource = {
  title: "ペンシルパズル Wiki「解き方(ぬりかべ)」",
  url: "https://seesaawiki.jp/pencilpuzzle/d/%B2%F2%A4%AD%CA%FD%28%A4%CC%A4%EA%A4%AB%A4%D9%29",
};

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
  description: "解き始めの入り口です。1 のシマはそのマスだけで完成しています。上下左右のマスはすべて黒マスになります。",
  example: () => nurikabeExample(["...", ".1.", "..."], ["top", "bottom", "left", "right"]),
  source: NIKOLI_NURIKABE,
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
        guide: "A の 1 のシマが、まわりの ? まで広がれるか考えてみましょう",
        message: "A の 1 のシマは A の 1 マスだけで完成しているので、まわりの ? は白マスにできません",
      };
    }
  },
};

const separate: NurikabeTechnique = {
  id: "nurikabe.separate",
  name: "違うシマとシマのあいだ",
  kind: "rule",
  lookFor: "違う数字のシマどうしが、1 マスをはさんで近づいているところを探してみましょう。",
  description: "数字を含む 2 つのシマの両方に接しているマスを白マスにすると、シマがつながってしまいます。そのマスは黒マスです。",
  source: HAMSTER_NURIKABE,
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
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスが、どのシマに接しているか見てみましょう。"),
        reasons: [...islands].flatMap((id, i) => labeled(String.fromCharCode(65 + i), cellHighlights(whites.list[id].cells, "reason"))),
        changes: setAll([c], BLACK),
        guide: `? を白マスにすると、${[...islands].map((_, i) => String.fromCharCode(65 + i)).join(" と ")} のシマがどうなるか考えてみましょう`,
        message: `? は ${[...islands].map((_, i) => String.fromCharCode(65 + i)).join(" と ")} のシマの両方に接しているので、白マスにすると 2 つのシマがつながってしまいます`,
      };
    }
  },
};

/** Two clues placed so that some cells touch both of them. */
function cluePair(id: string, name: string, offsets: [number, number][], lookFor: string, description: string, example: string[]): NurikabeTechnique {
  return {
    id,
    name,
    kind: "pattern",
    lookFor,
    description,
    example: () => nurikabeExample(example, ["top", "bottom", "left", "right"]),
    source: WIKI_NURIKABE,
    difficulty: 1,
    *find(problem, state) {
      const { grid, clues } = problem;
      for (let a = 0; a < grid.cellCount; a++) {
        if (clues[a] < 0) continue;
        const { r, c } = grid.cellPosition(a);
        for (const [dr, dc] of offsets) {
          const b = grid.cell(r + dr, c + dc);
          if (b < 0 || clues[b] < 0) continue;
          const between = grid.cellNeighbors[a].filter((n) => grid.cellNeighbors[b].includes(n));
          const unknown = between.filter((n) => state.cells[n] === UNKNOWN);
          if (unknown.length === 0) continue;
          yield {
            techniqueId: this.id,
            pointers: pointTo(this.lookFor, cellHighlights([a, b], "focus"), "枠で囲んだ 2 つの数字の間のマスを見てみましょう。"),
            reasons: labeled("A", cellHighlights([a, b], "reason")),
            changes: setAll(unknown, BLACK),
            guide: "? を白マスにすると、A の 2 つの数字のシマがどうなるか考えてみましょう",
            message: "? は A の 2 つの数字の両方に接しているので、白マスにすると 2 つのシマがつながってしまいます",
          };
        }
      }
    },
  };
}

const diagonalClues = cluePair(
  "nurikabe.diagonal-clues",
  "ナナメに隣り合う数字",
  [
    [1, 1],
    [1, -1],
  ],
  "ナナメに隣り合っている 2 つの数字を探してみましょう。",
  "数字がナナメに隣り合っていると、両方の数字に接する 2 マスは黒マスです。白マスにすると 2 つのシマがつながってしまいます。",
  ["....", ".2..", "..3.", "...."],
);

const skippedClues = cluePair(
  "nurikabe.skipped-clues",
  "1 マス飛ばしの数字",
  [
    [0, 2],
    [2, 0],
  ],
  "1 マスあけて縦か横に並んでいる 2 つの数字を探してみましょう。",
  "縦か横に 1 マスあけて数字が並んでいると、間のマスは黒マスです。白マスにすると 2 つのシマがつながってしまいます。",
  [".....", ".2.3.", "....."],
);

const islandComplete: NurikabeTechnique = {
  id: "nurikabe.island-complete",
  name: "完成したシマを囲む",
  kind: "rule",
  lookFor: "数字と同じ大きさになったシマを探してみましょう。",
  description: "数字と同じ大きさになったシマはもう広がりません。まわりのマスはすべて黒マスです。",
  difficulty: 2,
  *find(problem, state) {
    const whites = findRegions(problem, state, WHITE);
    for (const region of whites.list) {
      const size = requiredSize(problem, region);
      if (size === null || region.cells.length !== size || region.exits.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだシマの大きさを、数字と比べてみましょう。"),
        reasons: labeled("A", cellHighlights(region.cells, "reason")),
        changes: setAll(region.exits, BLACK),
        guide: `A のシマの大きさを ${size} と比べて、まわりの ? を白マスにできるか考えてみましょう`,
        message: `A のシマは ${size} マスで完成しているので、まわりの ? は白マスにできません`,
      };
    }
  },
};

const pool: NurikabeTechnique = {
  id: "nurikabe.pool",
  name: "2×2 の黒を避ける",
  kind: "rule",
  lookFor: "黒マスが 2×2 のかたまりになりかけているところを探してみましょう。",
  description: "黒マスは 2×2 のかたまりになりません。L 字に 3 マスが黒マスなら、残りの 1 マスは白マスです。",
  source: HAMSTER_NURIKABE,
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
        guide: "? を黒マスにすると、A の黒マスと合わせてどんな形になるか考えてみましょう",
        message: "? を黒マスにすると、A と合わせて 2×2 の黒マスのかたまりができてしまいます",
      };
    }
  },
};

const islandExit: NurikabeTechnique = {
  id: "nurikabe.island-exit",
  name: "シマの出口が 1 つ",
  kind: "rule",
  lookFor: "まだ大きさが足りないのに、広がれる方向が限られているシマを探してみましょう。",
  description:
    "まだ大きさが足りないシマ（または数字につながっていない白マス）の広がる先が 1 マスしかなければ、そのマスは白マスです。",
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
        guide: orphan
            ? "A の白マスがどこかのシマにつながるには、? のほかに広がれる先があるか考えてみましょう"
            : `A のシマはあと ${size! - region.cells.length} マス必要です。A が ? のほかに広がれる先があるか考えてみましょう`,
        message:
          orphan
            ? "A の白マスは数字のあるシマにつながる必要があり、行き先は ? しかありません"
            : `A のシマはあと ${size! - region.cells.length} マス必要で、広がれるのは ? だけです`,
      };
    }
  },
};

const wallExit: NurikabeTechnique = {
  id: "nurikabe.wall-exit",
  name: "黒マスの出口が 1 つ",
  kind: "rule",
  lookFor: "ほかの黒マスへつながる道が限られている、黒マスのかたまりを探してみましょう。",
  description: "黒マスはすべてつながります。ほかの黒マスとつながるための出口が 1 マスしかなければ、そのマスは黒マスです。",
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
        guide: "A の黒マスのかたまりが、ほかの黒マスとつながるための出口が ? のほかにあるか考えてみましょう",
        message: "A の黒マスのかたまりがほかの黒マスとつながるには、? を通るしかありません",
      };
    }
  },
};

const unreachable: NurikabeTechnique = {
  id: "nurikabe.unreachable",
  name: "どのシマも届かないマス",
  kind: "rule",
  lookFor: "どの数字からも遠く離れたマスを探してみましょう。",
  description:
    "どの数字のシマからも、大きさの範囲内でたどり着けないマスは白マスになれないので、黒マスです。" +
    "ほかの数字のシマに接するマスは、通ると 2 つのシマがつながってしまうので、道の途中には使えません。",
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
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスに、届くシマがあるか考えてみましょう。"),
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
function unreachableReason(islands: IslandReach[], cell: number): { reasons: Highlight[]; guide: string; message: string } {
  const blocked = islands.filter((i) => i.ignoring.has(cell));
  if (blocked.length > 0) {
    return {
      reasons: labeled("A", cellHighlights(blocked.flatMap((i) => i.region.cells), "reason")),
      guide: "A のシマから ? までの道が、ほかの数字のシマに接しないで通れるか考えてみましょう",
      message: "A のシマは距離では届きますが、途中でほかの数字のシマに接してしまうので届きません。ほかのシマも ? には届きません",
    };
  }
  const shortfall = (i: IslandReach) => i.avoiding.get(cell)! - i.budget;
  const nearest = islands.filter((i) => i.avoiding.has(cell)).sort((a, b) => shortfall(a) - shortfall(b))[0];
  if (!nearest) return { reasons: [], guide: "? に届くシマがあるか考えてみましょう", message: "? へ通じる道がどのシマにもありません" };
  return {
    reasons: labeled("A", cellHighlights(nearest.region.cells, "reason")),
    guide: `A のシマがあと何マス広げられるかと、? まで何マスかかるかを比べてみましょう`,
    message:
      `A のシマはあと ${nearest.budget} マスしか広げられませんが、? まで届くには ${nearest.avoiding.get(cell)} マス必要です。` +
      "ほかのシマも ? には届きません",
  };
}

const lastCell: NurikabeTechnique = {
  id: "nurikabe.last-cell",
  name: "あと 1 マスのシマ",
  kind: "pattern",
  lookFor: "あと 1 マスで完成するシマを探してみましょう。2 の数字のナナメのマスが代表例です。",
  description:
    "あと 1 マス広がれば完成するシマでは、広がる先の候補のどれとも隣り合うマスは黒マスです。" +
    "シマがどちらに広がっても、そのマスは完成したシマに接するためです。2 のナナメのマスが代表例です。",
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
        pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだシマが、あと 1 マスでどこに広がれるか見てみましょう。"),
        reasons: [...labeled("A", cellHighlights(region.cells, "reason")), ...labeled("B", cellHighlights(region.exits, "reason"))],
        changes: setAll(shared, BLACK),
        guide: "A のシマはあと 1 マスで完成します。B のどちらに広がった場合も、? がどうなるか考えてみましょう",
        message: "A のシマはあと 1 マスで完成します。B のどちらに広がっても、? は完成したシマに接してしまいます",
      };
    }
  },
};

const onlyRoute: NurikabeTechnique = {
  id: "nurikabe.only-route",
  name: "白マスへ届く唯一の道",
  kind: "rule",
  lookFor: "数字につながっていない白マスで、シマから届く道が限られているものを探してみましょう。",
  description:
    "数字につながっていない白マスは、いずれどこかのシマの一部になります。" +
    "シマからその白マスへ届く道がすべて通るマスは、黒マスにすると届かなくなるので白マスです。",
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
        pointers: pointTo(this.lookFor, cellHighlights(cutOff.cells, "focus"), "枠で囲んだ白マスに、シマが届く道を探してみましょう。"),
        reasons: labeled("A", cellHighlights(cutOff.cells, "reason")),
        changes: setAll([c], WHITE),
        guide: "? を黒マスにすると、A の白マスにシマが届くか考えてみましょう",
        message: "? を黒マスにすると、A の白マスにどのシマも届かなくなります",
      };
    }
  },
};

/** Cells the island `id` can still take, within its growth and without joining another numbered island. */
function room(problem: NurikabeProblem, state: BoardState, whites: Regions, id: number): number[] {
  const budget = growth(problem, whites.list[id])!;
  return [...islandDistances(problem, state, whites, id, true, budget)].filter(([, d]) => d > 0 && d <= budget).map(([cell]) => cell);
}

function blackened(state: BoardState, cell: number): BoardState {
  const cells = state.cells.slice();
  cells[cell] = BLACK;
  return { ...state, cells };
}

const roomToGrow: NurikabeTechnique = {
  id: "nurikabe.room-to-grow",
  name: "シマの広がる余地",
  kind: "rule",
  lookFor: "まだ大きさが足りないのに、まわりの空きが少ないシマを探してみましょう。",
  description:
    "シマは数字の大きさまで広がらなければなりません。" +
    "あるマスを黒マスにすると、シマが広がれるマスの数が足りなくなるなら、そのマスは白マスです。" +
    "広がれるマスを数えるときは、ほかの数字のシマに接するマスは除きます。",
  difficulty: 5,
  *find(problem, state) {
    const whites = findRegions(problem, state, WHITE);
    for (let id = 0; id < whites.list.length; id++) {
      const region = whites.list[id];
      const budget = growth(problem, region);
      if (budget === null || budget === Infinity || budget <= 0) continue;
      for (const cell of room(problem, state, whites, id)) {
        if (state.cells[cell] !== UNKNOWN) continue;
        const blocked = blackened(state, cell);
        const left = room(problem, blocked, findRegions(problem, blocked, WHITE), id);
        if (left.length === 0 || left.length >= budget) continue;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだシマが、あと何マス広がれるか数えてみましょう。"),
          reasons: [...labeled("A", cellHighlights(region.cells, "reason")), ...labeled("B", cellHighlights(left, "reason"))],
          changes: setAll([cell], WHITE),
          guide: `A のシマはあと ${budget} マス必要です。? を黒マスにしたとき、A が広がれる B のマスで足りるか数えてみましょう`,
          message: `A のシマはあと ${budget} マス必要ですが、? を黒マスにすると、広がれるのは B の ${left.length} マスだけになってしまいます`,
        };
      }
    }
  },
};

const poolBreaker: NurikabeTechnique = {
  id: "nurikabe.pool-breaker",
  name: "2×2 を崩す白への道",
  kind: "rule",
  lookFor: "黒マスが 2×2 のかたまりになりそうなところで、白マスになれるマスへシマが届く道が限られているところを探してみましょう。",
  description:
    "2×2 のマスには、どこかに白マスが入らなければなりません。その白マスはどこかのシマの一部になります。" +
    "あるマスを黒マスにすると、2×2 のどのマスにもシマが届かなくなるなら、そのマスは白マスです。",
  difficulty: 6,
  *find(problem, state) {
    const blocks = [...blocks2x2(problem)].filter((block) => !block.some((c) => state.cells[c] === WHITE));
    if (blocks.length === 0) return;
    for (let cell = 0; cell < problem.grid.cellCount; cell++) {
      if (state.cells[cell] !== UNKNOWN) continue;
      const blocked = blackened(state, cell);
      const reachable = reachableCells(problem, blocked, findRegions(problem, blocked, WHITE));
      const pool = blocks.find((block) => block.every((c) => blocked.cells[c] === BLACK || !reachable[c]) && block.some((c) => state.cells[c] === UNKNOWN && c !== cell));
      if (!pool) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(pool, "focus"), "枠で囲んだ 2×2 のマスに、シマが届く道を探してみましょう。"),
        reasons: labeled("A", cellHighlights(pool, "reason")),
        changes: setAll([cell], WHITE),
        guide: "A の 2×2 のどこかに白マスが入ります。? を黒マスにしたとき、A のマスにシマが届くか考えてみましょう",
        message: "? を黒マスにすると、A の 2×2 のどのマスにもシマが届かなくなり、黒マスの 2×2 のかたまりができてしまいます",
      };
    }
  },
};

/** Groups of cells that are not black, which black cells part from each other; islands stay within one. */
function areas(problem: NurikabeProblem, state: BoardState): { cells: number[]; whites: number; clueSum: number | null }[] {
  return cellGroups(problem.grid, (c) => state.cells[c] !== BLACK).map((cells) => {
    const clues = cells.filter((c) => problem.clues[c] !== -1).map((c) => problem.clues[c]);
    return { cells, whites: cells.filter((c) => state.cells[c] === WHITE).length, clueSum: clues.some((k) => k < 0) ? null : clues.reduce((x, y) => x + y, 0) };
  });
}

const areaCount: NurikabeTechnique = {
  id: "nurikabe.area-count",
  name: "区画の白マスの数",
  kind: "rule",
  lookFor: "黒マスで仕切られて、ほかとつながっていない一角を探して、中の数字を足してみましょう。",
  description:
    "シマは黒マスを越えられないので、黒マスで仕切られた区画に入る白マスの数は、区画の中の数字の合計と同じです。" +
    "白マスがもう合計だけあれば残りは黒マス、未確定のマスを全部白マスにしてちょうど合計になるなら全部白マスです。",
  difficulty: 5,
  *find(problem, state) {
    if (!state.cells.includes(BLACK)) return;
    for (const area of areas(problem, state)) {
      const unknown = area.cells.filter((c) => state.cells[c] === UNKNOWN);
      if (area.clueSum === null || unknown.length === 0) continue;
      const full = area.whites === area.clueSum;
      if (!full && area.whites + unknown.length !== area.clueSum) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(area.cells, "focus"), "枠で囲んだ一角の数字を足して、白マスの数と比べてみましょう。"),
        reasons: labeled("A", cellHighlights(area.cells, "reason")),
        changes: setAll(unknown, full ? BLACK : WHITE),
        guide: `A は黒マスで仕切られた区画で、中の数字の合計は ${area.clueSum} です。白マスの数と比べて、? がどうなるか考えてみましょう`,
        message: full
          ? `A は黒マスで仕切られた区画で、白マスは中の数字の合計の ${area.clueSum} マスがもうそろっているので、? は白マスにできません`
          : `A は黒マスで仕切られた区画で、白マスは中の数字の合計の ${area.clueSum} マス入ります。白マスは ${area.whites} マスなので、? を全部白マスにしてちょうど足ります`,
      };
    }
  },
};

const areaDepth: NurikabeTechnique = {
  id: "nurikabe.area-depth",
  name: "区画の奥",
  kind: "rule",
  lookFor: "黒マスで仕切られた広い一角で、入る黒マスが少ないところを探してみましょう。",
  description:
    "黒マスで仕切られた区画に入る黒マスの数は、区画の広さから中の数字の合計を引いた数です。" +
    "区画の中の黒マスは、区画のまわりの黒マスとつながらなければなりません。" +
    "まわりの黒マスから離れすぎていて、そこまで黒マスを並べるには数が足りないマスは、白マスです。",
  difficulty: 6,
  *find(problem, state) {
    const { grid } = problem;
    if (!state.cells.includes(BLACK)) return;
    for (const area of areas(problem, state)) {
      if (area.clueSum === null) continue;
      const blacks = area.cells.length - area.clueSum;
      const distance = new Map<number, number>();
      const queue: number[] = [];
      for (const c of area.cells) {
        if (state.cells[c] === UNKNOWN && grid.cellNeighbors[c].some((n) => state.cells[n] === BLACK)) {
          distance.set(c, 1);
          queue.push(c);
        }
      }
      for (let head = 0; head < queue.length; head++) {
        const c = queue[head];
        for (const n of grid.cellNeighbors[c]) {
          if (state.cells[n] !== UNKNOWN || distance.has(n)) continue;
          distance.set(n, distance.get(c)! + 1);
          queue.push(n);
        }
      }
      const far = area.cells.filter((c) => state.cells[c] === UNKNOWN && (distance.get(c) ?? Infinity) > blacks);
      if (far.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(area.cells, "focus"), "枠で囲んだ一角に、黒マスがいくつ入るか数えてみましょう。"),
        reasons: labeled("A", cellHighlights(area.cells, "reason")),
        changes: setAll(far, WHITE),
        guide: `A は黒マスで仕切られた区画です。入る黒マスの数を、広さと中の数字の合計から求めて、? まで黒マスを並べられるか考えてみましょう`,
        message:
          `A は黒マスで仕切られた ${area.cells.length} マスの区画で、中の数字の合計は ${area.clueSum} なので、入る黒マスは ${blacks} マスです。` +
          `? を黒マスにすると、まわりの黒マスとつなぐのに ${blacks} マスより多くの黒マスが要ります`,
      };
    }
  },
};

const strandedWall: NurikabeTechnique = {
  id: "nurikabe.stranded-wall",
  name: "つながれない黒マス",
  kind: "rule",
  lookFor: "白マスに囲まれて、ほかの黒マスへ道がつながらないマスを探してみましょう。",
  description: "黒マスはすべてつながります。黒マスにしても、白マスに阻まれてほかの黒マスへつながれないマスは、白マスです。",
  difficulty: 5,
  *find(problem, state) {
    if (!state.cells.includes(BLACK)) return;
    for (const group of cellGroups(problem.grid, (c) => state.cells[c] !== WHITE)) {
      if (group.some((c) => state.cells[c] === BLACK)) continue;
      const cells = group.filter((c) => state.cells[c] === UNKNOWN);
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(cells, "focus"), "枠で囲んだマスから、ほかの黒マスへの道を探してみましょう。"),
        reasons: [],
        changes: setAll(cells, WHITE),
        guide: "? を黒マスにしたとき、白マスを通らずにほかの黒マスへつながれるか考えてみましょう",
        message: "? は白マスに囲まれていて、黒マスにしてもほかの黒マスへつながれません",
      };
    }
  },
};

/** More shapes than a player would go through one by one. */
const MAX_SHAPES = 4;

/**
 * The ways the island `id` can grow to its size: cells joined to it, taking along any white cell
 * they touch, and keeping off other numbered islands. Null when there are more than `limit`.
 */
function islandShapes(problem: NurikabeProblem, state: BoardState, whites: Regions, id: number, limit: number): number[][] | null {
  const { grid } = problem;
  const region = whites.list[id];
  const size = requiredSize(problem, region)!;
  const touchesOther = (cell: number) =>
    grid.cellNeighbors[cell].some((n) => whites.of[n] >= 0 && whites.of[n] !== id && whites.list[whites.of[n]].clues.length > 0);
  const shapes = new Map<string, number[]>();
  const seen = new Set<string>();
  const grow = (cells: Set<number>): boolean => {
    const key = [...cells].sort((x, y) => x - y).join(",");
    if (seen.has(key)) return true;
    seen.add(key);
    if (cells.size === size) {
      shapes.set(key, [...cells]);
      return shapes.size <= limit;
    }
    for (const cell of cells) {
      for (const n of grid.cellNeighbors[cell]) {
        if (cells.has(n) || state.cells[n] !== UNKNOWN || touchesOther(n)) continue;
        const next = new Set(cells).add(n);
        for (const m of grid.cellNeighbors[n]) {
          const stray = whites.of[m];
          if (stray >= 0 && stray !== id) for (const c of whites.list[stray].cells) next.add(c);
        }
        if (next.size > size) continue;
        if (!grow(next)) return false;
      }
    }
    return true;
  };
  return grow(new Set(region.cells)) ? [...shapes.values()] : null;
}

/** The black 2x2 the cells around a shape would make, as they all turn black. */
function poolAround(problem: NurikabeProblem, state: BoardState, around: Set<number>): number[] | undefined {
  return [...blocks2x2(problem)].find((block) => block.every((c) => state.cells[c] === BLACK || around.has(c)));
}

const islandShapesTechnique: NurikabeTechnique = {
  id: "nurikabe.island-shapes",
  name: "シマの形を比べる",
  kind: "rule",
  lookFor: "広がり方の少ないシマを探して、広がる形を比べてみましょう。",
  description:
    "シマが数字の大きさまで広がる形を挙げて比べます。完成したシマのまわりは黒マスになるので、" +
    "まわりに黒マスの 2×2 のかたまりができてしまう形は使えません。" +
    "残る形のどれでもシマに入るマスは白マス、どれでもシマのまわりになるマスは黒マスです。",
  difficulty: 7,
  *find(problem, state) {
    const { grid } = problem;
    const whites = findRegions(problem, state, WHITE);
    for (let id = 0; id < whites.list.length; id++) {
      const region = whites.list[id];
      const size = requiredSize(problem, region);
      if (size === null || region.cells.length >= size) continue;
      const shapes = islandShapes(problem, state, whites, id, MAX_SHAPES);
      if (!shapes || shapes.length < 2) continue;
      const ways = shapes.map((cells) => {
        const inside = new Set(cells);
        const around = new Set(cells.flatMap((c) => grid.cellNeighbors[c]).filter((n) => !inside.has(n) && state.cells[n] === UNKNOWN));
        return { cells, around, pool: poolAround(problem, state, around) };
      });
      const kept = ways.filter((w) => !w.pool);
      if (kept.length === 0) continue;
      const unknown = (c: number) => state.cells[c] === UNKNOWN;
      const whiteCells = kept[0].cells.filter((c) => unknown(c) && kept.every((w) => w.cells.includes(c)));
      const blackCells = [...kept[0].around].filter((c) => kept.every((w) => w.around.has(c)));
      if (whiteCells.length + blackCells.length === 0) continue;
      const shapeChanges = (w: (typeof ways)[number]) => [...setAll(w.cells.filter(unknown), WHITE), ...setAll(w.around, BLACK)];
      const need = size - region.cells.length;
      const rejected = ways.length - kept.length;
      const which = (n: number) => (n === 2 ? "どちら" : "どれ");
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(region.cells, "focus"), "枠で囲んだシマが、あと何マスどう広がれるか見てみましょう。"),
        reasons: labeled("A", cellHighlights(region.cells, "reason")),
        cases: ways.map((w) =>
          w.pool
            ? { changes: shapeChanges(w), message: "シマのまわりに黒マスの 2×2 のかたまりができてしまいます", highlights: cellHighlights(w.pool, "error") }
            : { changes: shapeChanges(w), message: "この形でも ? は同じになります", highlights: [] },
        ),
        changes: [...setAll(whiteCells, WHITE), ...setAll(blackCells, BLACK)],
        guide: `A のシマがあと ${need} マス広がる形を挙げて、? がどうなるか比べてみましょう`,
        message:
          rejected === 0
            ? `A のシマがあと ${need} マス広がる形は ${ways.length} 通りあり、${ways.length === 2 ? "どちらの" : "どの"}形でも ? は同じになります`
            : kept.length === 1
              ? `A のシマがあと ${need} マス広がる形は ${ways.length} 通りですが、${rejected} 通りはまわりに黒マスの 2×2 ができてしまうので、残るのは 1 通りだけです。その形から ? が決まります`
              : `A のシマがあと ${need} マス広がる形は ${ways.length} 通りですが、${rejected} 通りはまわりに黒マスの 2×2 ができてしまいます。残る ${kept.length} 通りでは、${which(kept.length)}でも ? は同じになります`,
      };
    }
  },
};

export const nurikabeTechniques: NurikabeTechnique[] = [
  one,
  diagonalClues,
  skippedClues,
  separate,
  islandComplete,
  lastCell,
  pool,
  islandExit,
  wallExit,
  unreachable,
  roomToGrow,
  strandedWall,
  areaCount,
  onlyRoute,
  areaDepth,
  poolBreaker,
  islandShapesTechnique,
];
