import type { BoardState, Change, Technique } from "../../core/types.ts";
import { cellHighlights } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, countIn, whiteRun, whitesConnected, type HeyawakeProblem, type Room } from "./model.ts";

type HeyawakeTechnique = Technique<HeyawakeProblem>;

function setAll(cells: Iterable<number>, value: number): Change[] {
  return [...cells].map((index) => ({ layer: "cells", index, value }));
}

function unknownCells(state: BoardState, cells: readonly number[]): number[] {
  return cells.filter((c) => state.cells[c] === UNKNOWN);
}

const zero: HeyawakeTechnique = {
  id: "heyawake.zero",
  name: "0 の部屋",
  kind: "pattern",
  description: "0 の部屋には黒マスが入りません。部屋のマスはすべて白マスです。",
  difficulty: 1,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue !== 0) continue;
      const unknown = unknownCells(state, room.cells);
      if (unknown.length === 0) continue;
      yield {
        techniqueId: this.id,
        reasons: cellHighlights([room.top], "reason"),
        changes: setAll(unknown, WHITE),
        message: "0 の部屋なので、部屋の中はすべて白マス",
      };
    }
  },
};

const adjacent: HeyawakeTechnique = {
  id: "heyawake.adjacent",
  name: "黒マスのとなりは白",
  kind: "rule",
  description: "黒マスは縦横に隣り合いません。黒マスの上下左右は白マスになります。",
  difficulty: 1,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== BLACK) continue;
      const unknown = unknownCells(state, grid.cellNeighbors[c]);
      if (unknown.length === 0) continue;
      yield {
        techniqueId: this.id,
        reasons: cellHighlights([c], "reason"),
        changes: setAll(unknown, WHITE),
        message: "黒マスの上下左右は白マス",
      };
    }
  },
};

const roomFull: HeyawakeTechnique = {
  id: "heyawake.room-full",
  name: "数字を満たした部屋",
  kind: "rule",
  description: "数字と同じ数の黒マスが入った部屋では、残りのマスはすべて白マスです。",
  difficulty: 2,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue < 0) continue;
      const unknown = unknownCells(state, room.cells);
      if (unknown.length === 0 || countIn(state, room.cells, BLACK) !== room.clue) continue;
      yield {
        techniqueId: this.id,
        reasons: cellHighlights(room.cells.filter((c) => state.cells[c] === BLACK), "reason"),
        changes: setAll(unknown, WHITE),
        message: `この部屋にはすでに黒マスが ${room.clue} 個あるので、残りは白マス`,
      };
    }
  },
};

const roomNeedsAll: HeyawakeTechnique = {
  id: "heyawake.room-needs-all",
  name: "残りのマスすべてが黒",
  kind: "rule",
  description: "部屋に足りない黒マスの数と、未確定のマスの数が等しければ、未確定のマスはすべて黒マスです。",
  difficulty: 2,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue <= 0) continue;
      const unknown = unknownCells(state, room.cells);
      const blacks = countIn(state, room.cells, BLACK);
      if (unknown.length === 0 || blacks + unknown.length !== room.clue) continue;
      yield {
        techniqueId: this.id,
        reasons: cellHighlights([room.top], "reason"),
        changes: setAll(unknown, BLACK),
        message: `この部屋にはあと ${room.clue - blacks} 個の黒マスが必要で、未確定のマスもちょうど ${unknown.length} 個`,
      };
    }
  },
};

const threeRooms: HeyawakeTechnique = {
  id: "heyawake.three-rooms",
  name: "3 部屋にまたがらない",
  kind: "rule",
  description:
    "白マスが縦または横にまっすぐ並んで、3 つ以上の部屋にまたがってはいけません。白にすると 2 本の境界線をまたぐ並びができてしまうマスは黒マスです。",
  difficulty: 3,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== UNKNOWN) continue;
      for (const horizontal of [true, false]) {
        const run = whiteRun(problem, state, c, horizontal);
        if (run.borders < 2) continue;
        yield {
          techniqueId: this.id,
          reasons: cellHighlights(run.cells.filter((x) => x !== c), "reason"),
          changes: setAll([c], BLACK),
          message: `ここを白にすると、${horizontal ? "横" : "縦"}に並んだ白マスが 3 つの部屋にまたがります`,
        };
        break;
      }
    }
  },
};

const connectivity: HeyawakeTechnique = {
  id: "heyawake.connectivity",
  name: "白マスを分断しない",
  kind: "rule",
  description: "白マスはすべてひとつながりです。黒にすると白マスが分断されてしまうマスは白マスになります。",
  difficulty: 4,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== UNKNOWN || whitesConnected(problem, state, c)) continue;
      yield {
        techniqueId: this.id,
        reasons: cellHighlights(grid.cellNeighbors[c].filter((n) => state.cells[n] !== BLACK), "reason"),
        changes: setAll([c], WHITE),
        message: "ここを黒にすると白マスが分断されてしまうので、白マス",
      };
    }
  },
};

const MAX_PLACEMENTS = 20000;

function binomial(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
  return result;
}

/** Enumerates placements of the missing black cells in a room that keep black cells apart. */
function placements(problem: HeyawakeProblem, state: BoardState, room: Room): { count: number; blackIn: number[]; cells: number[] } | null {
  const { grid } = problem;
  const cells = unknownCells(state, room.cells).filter((c) => grid.cellNeighbors[c].every((n) => state.cells[n] !== BLACK));
  const need = room.clue - countIn(state, room.cells, BLACK);
  if (need < 0 || need > cells.length || binomial(cells.length, need) > MAX_PLACEMENTS) return null;
  const blackIn = new Array<number>(cells.length).fill(0);
  const chosen: number[] = [];
  let count = 0;
  const walk = (from: number) => {
    if (chosen.length === need) {
      count++;
      for (const i of chosen) blackIn[i]++;
      return;
    }
    for (let i = from; i <= cells.length - (need - chosen.length); i++) {
      if (chosen.some((j) => grid.cellNeighbors[cells[i]].includes(cells[j]))) continue;
      chosen.push(i);
      walk(i + 1);
      chosen.pop();
    }
  };
  walk(0);
  return { count, blackIn, cells };
}

const roomPlacement: HeyawakeTechnique = {
  id: "heyawake.room-placement",
  name: "部屋の中の黒マスの置き方",
  kind: "pattern",
  description:
    "小さな部屋では、黒マスを隣り合わせずに置く方法は限られます。考えられる置き方をすべて比べて、どの置き方でも黒（または白）になるマスを決めましょう。" +
    "例えば 1×3 の部屋の 2 は両端が黒、2×3 の部屋の 3 は角と中央の互い違いになります。",
  difficulty: 5,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue <= 0) continue;
      const unknown = unknownCells(state, room.cells);
      if (unknown.length === 0) continue;
      const result = placements(problem, state, room);
      if (!result || result.count === 0) continue;
      const blacks = result.cells.filter((_, i) => result.blackIn[i] === result.count);
      const whites = unknown.filter((c) => {
        const i = result.cells.indexOf(c);
        return i < 0 || result.blackIn[i] === 0;
      });
      if (blacks.length === 0 && whites.length === 0) continue;
      yield {
        techniqueId: this.id,
        reasons: cellHighlights(room.cells, "focus"),
        changes: [...setAll(blacks, BLACK), ...setAll(whites, WHITE)],
        message: `この部屋に黒マスを隣り合わせずに置く方法は ${result.count} 通りで、どの置き方でも同じになるマスがあります`,
      };
    }
  },
};

export const heyawakeTechniques: HeyawakeTechnique[] = [zero, adjacent, roomFull, roomNeedsAll, threeRooms, connectivity, roomPlacement];
