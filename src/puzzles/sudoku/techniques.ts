import { Grid } from "../../core/grid.ts";
import type { BoardState, Highlight, HintPointer, Technique, TechniqueSource } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { EMPTY, candidates, createSudokuProblem, houseKindLabel, houseLabel, type HouseKind, type SudokuProblem } from "./model.ts";

type SudokuTechnique = Technique<SudokuProblem>;

/** Placed cells with `digit` that see some of the given cells. */
function blockers(problem: SudokuProblem, state: BoardState, cells: number[], digit: number): number[] {
  const result = new Set<number>();
  for (const cell of cells) {
    for (const p of problem.peers[cell]) if (state.cells[p] === digit) result.add(p);
  }
  return [...result];
}

/**
 * Bands from each placed digit along the row or column that rules it out of the cells, to the
 * farthest of them; a digit ruling cells out through its box only is framed already.
 */
function sweeps(problem: SudokuProblem, state: BoardState, cells: number[], digit: number): Highlight[] {
  const { grid } = problem;
  const far = new Map<string, { from: number; to: number; distance: number }>();
  for (const cell of cells) {
    const at = grid.cellPosition(cell);
    for (const p of problem.peers[cell]) {
      if (state.cells[p] !== digit) continue;
      const from = grid.cellPosition(p);
      const line = from.r === at.r ? "r" : from.c === at.c ? "c" : null;
      if (!line) continue;
      const distance = Math.abs(from.r - at.r) + Math.abs(from.c - at.c);
      const key = `${p}${line}`;
      if ((far.get(key)?.distance ?? -1) < distance) far.set(key, { from: p, to: cell, distance });
    }
  }
  return [...far.values()].map(({ from, to }) => ({ kind: "cell", index: from, to, role: "sweep" }));
}

/** Bands along the row and the column of the cell, whose digits it cannot take. */
function crossSweeps({ grid }: SudokuProblem, cell: number): Highlight[] {
  const { r, c } = grid.cellPosition(cell);
  return [
    { kind: "cell", index: grid.cell(r, 0), to: grid.cell(r, grid.cols - 1), role: "sweep" },
    { kind: "cell", index: grid.cell(0, c), to: grid.cell(grid.rows - 1, c), role: "sweep" },
  ];
}

const NIKOLI_SUDOKU: TechniqueSource = {
  title: "ニコリ「数独のルールと解き方」",
  url: "https://www.nikoli.co.jp/ja/wp-content/uploads/2023/02/sd41_rule.pdf",
};

/**
 * Solving sudoku starts from a digit, so the hint names it before showing where to look. When
 * narrowing the digit down decides another digit, the hint says so, lest the player look for a
 * place of the named digit.
 */
function digitPointers(digits: number[], decided: number, lookFor: string, cells: number[], lookAt: string): HintPointer[] {
  const named = digits.join(" と ");
  const note = digits.includes(decided) ? "" : `この手で決まるのは ${named} ではなく、別の数字です。${named} の入る場所を絞り込むと、その手がかりになります。`;
  return [
    { message: `${named} に注目してみましょう。${lookFor}${note}`, highlights: [] },
    { message: lookAt, highlights: cellHighlights(cells, "focus") },
  ];
}

const fullHouse: SudokuTechnique = {
  id: "sudoku.full-house",
  name: "数字を埋める",
  kind: "rule",
  lookFor: "空いているマスが 1 つだけ残っているブロックや列を探してみましょう。",
  description: "ブロックや列に空いているマスが 1 つだけ残っていれば、そこにはまだ使われていない数字が入ります。意外と見逃しやすいので注意しましょう。",
  source: NIKOLI_SUDOKU,
  difficulty: 1,
  *find(problem, state) {
    for (const house of problem.houses) {
      const empties = house.cells.filter((c) => state.cells[c] === EMPTY);
      if (empties.length !== 1) continue;
      const placed = new Set(house.cells.map((c) => state.cells[c]));
      const digit = Array.from({ length: problem.size }, (_, i) => i + 1).find((d) => !placed.has(d))!;
      yield {
        techniqueId: this.id,
        reasons: labeled("A", cellHighlights(house.cells.filter((c) => c !== empties[0]), "reason")),
        changes: [{ layer: "cells", index: empties[0], value: digit }],
        guide: `${houseLabel(house)}で空いているのは ? だけです。A に入っている数字と見比べて、足りない数字を探してみましょう`,
        message: `${houseLabel(house)}で空いているのは ? だけで、A にまだ入っていない数字は ${digit} です`,
        pointers: pointTo(this.lookFor, cellHighlights(house.cells, "focus"), `枠で囲んだ${houseLabel(house)}で、まだ使われていない数字を探してみましょう。`),
      };
    }
  },
};
function hiddenSingle(id: string, name: string, kinds: HouseKind[], difficulty: number, description: string, lookFor: string): SudokuTechnique {
  return {
    id,
    name,
    kind: "rule",
    lookFor,
    description,
    source: NIKOLI_SUDOKU,
    difficulty,
    *find(problem, state) {
      for (const house of problem.houses) {
        if (!kinds.includes(house.kind)) continue;
        const placed = new Set(house.cells.map((c) => state.cells[c]));
        const empties = house.cells.filter((c) => state.cells[c] === EMPTY);
        for (let digit = 1; digit <= problem.size; digit++) {
          if (placed.has(digit)) continue;
          const places = empties.filter((c) => candidates(problem, state, c).includes(digit));
          if (places.length !== 1) continue;
          const others = empties.filter((c) => c !== places[0]);
          yield {
            techniqueId: this.id,
            reasons: [
              ...labeled("A", cellHighlights(house.cells, "reason")),
              ...labeled("B", cellHighlights(blockers(problem, state, others, digit), "reason")),
              ...sweeps(problem, state, others, digit),
            ],
            changes: [{ layer: "cells", index: places[0], value: digit }],
            guide: `A の${houseLabel(house)}で、B の ${digit} と同じ列やブロックにあるマスを除いていくと、${digit} を置けるマスが ? のほかに残るか考えてみましょう`,
            message: `A の${houseLabel(house)}のほかのマスは、B の ${digit} と同じ列かブロックにあるので、${digit} を置けるのは ? だけです`,
            pointers: digitPointers(
              [digit],
              digit,
              `${digit} がまだ入っていない${kinds.map(houseKindLabel).join("や")}で、${digit} を置ける場所を探します。`,
              house.cells,
              `枠で囲んだ${houseLabel(house)}で、${digit} を置ける場所を探してみましょう。`,
            ),
          };
        }
      }
    },
  };
}

const hiddenSingleBox = hiddenSingle(
  "sudoku.hidden-single-box",
  "ブロッケン",
  ["box"],
  1,
  "「ブロックで見る」考え方です。ある数字に注目して、ブロックの中でその数字を置ける場所を探します。" +
    "ほかのブロックにある同じ数字と同じ列のマスには置けないので、1 マスしか残らなければそこに決まります。",
  "盤面に多く出ている数字に注目して、その数字がまだ入っていないブロックを探してみましょう。",
);

const hiddenSingleLine = hiddenSingle(
  "sudoku.hidden-single-line",
  "レッツミー",
  ["row", "column"],
  2,
  "「列で見る」考え方です。ある数字に注目して、タテ列（またはヨコ列）の中でその数字を置ける場所を探します。" +
    "同じブロックや交わる列に同じ数字があるマスには置けないので、1 マスしか残らなければそこに決まります。",
  "盤面に多く出ている数字に注目して、その数字がまだ入っていないタテ列やヨコ列を探してみましょう。",
);

const nakedSingle: SudokuTechnique = {
  id: "sudoku.naked-single",
  name: "マスミ",
  kind: "rule",
  lookFor: "同じタテ列・ヨコ列・ブロックに数字がたくさん入っているマスを探してみましょう。",
  description:
    "「マスを見る」考え方です。あるマスに注目して、同じタテ列・ヨコ列・ブロックにある数字を除いていき、入れられる数字が 1 つしか残らなければそれに決まります。" +
    "見つけにくいので、行き詰まったときに探してみましょう。",
  source: NIKOLI_SUDOKU,
  difficulty: 3,
  *find(problem, state) {
    for (let cell = 0; cell < problem.grid.cellCount; cell++) {
      const cands = candidates(problem, state, cell);
      if (state.cells[cell] !== EMPTY || cands.length !== 1) continue;
      yield {
        techniqueId: this.id,
        reasons: [...labeled("A", cellHighlights(oneOfEachDigit(problem, state, cell), "reason")), ...crossSweeps(problem, cell)],
        changes: [{ layer: "cells", index: cell, value: cands[0] }],
        guide: "? と同じタテ列・ヨコ列・ブロックにある A の数字を除いていくと、? に入れられる数字がいくつ残るか考えてみましょう",
        message: `? のタテ列・ヨコ列・ブロックには A の数字があり、${cands[0]} 以外の数字がすべてそろっています`,
        pointers: pointTo(this.lookFor, cellHighlights([cell], "focus"), "枠で囲んだマスに入る数字を、同じタテ列・ヨコ列・ブロックの数字から考えてみましょう。"),
      };
    }
  },
};

/** One placed cell for each digit seen from the cell, enough to rule out all but one digit. */
function oneOfEachDigit(problem: SudokuProblem, state: BoardState, cell: number): number[] {
  const byDigit = new Map<number, number>();
  for (const p of problem.peers[cell]) {
    const digit = state.cells[p];
    if (digit !== EMPTY && !byDigit.has(digit)) byDigit.set(digit, p);
  }
  return [...byDigit.values()];
}

/** Digits ruled out of cells by a pattern, by cell. */
type Removal = Map<number, number[]>;

function exampleOf(size: number, givens: [number, number, number][]): () => { problem: SudokuProblem; state: BoardState } {
  return () => {
    const grid = new Grid(size, size);
    const clues = new Array<number>(grid.cellCount).fill(-1);
    for (const [r, c, digit] of givens) clues[grid.cell(r, c)] = digit;
    return { problem: createSudokuProblem(grid, clues), state: { cells: clues.map((c) => (c === -1 ? EMPTY : c)), edges: [], notes: [] } };
  };
}

/**
 * When the candidates of a digit in one house all lie where it overlaps another house, the
 * digit is removed from the rest of the other house. Yields a placement this makes possible.
 */
const lockedCandidates: SudokuTechnique = {
  id: "sudoku.locked-candidates",
  name: "いずれにしても理論",
  kind: "pattern",
  lookFor: "ある数字が、ブロックの中で 1 本の列にしか置けなくなっているところを探してみましょう。",
  description:
    "ブロックの中で、ある数字を置ける場所が 1 本のタテ列（またはヨコ列）に並んでいれば、どのマスに入るとしても、その数字はその列のどこかに入ります。" +
    "そのため、その列のブロック外のマスにはその数字は入りません。列からブロックへの向きでも同じことが言えます。" +
    "こうして候補を減らすと、ブロッケンやマスミで決まるマスが見つかります。",
  source: NIKOLI_SUDOKU,
  example: exampleOf(4, [
    [1, 0, 2],
    [1, 1, 3],
    [3, 2, 1],
  ]),
  difficulty: 4,
  *find(problem, state) {
    const { houses, size } = problem;
    const cands = allCandidates(problem, state);
    for (const source of houses) {
      for (const target of houses) {
        if (source === target || (source.kind === "box") === (target.kind === "box")) continue;
        const overlap = source.cells.filter((c) => target.cells.includes(c));
        if (overlap.length === 0) continue;
        for (let digit = 1; digit <= size; digit++) {
          const places = source.cells.filter((c) => cands[c].includes(digit));
          if (places.length < 2 || !places.every((c) => overlap.includes(c))) continue;
          const removed = target.cells.filter((c) => !overlap.includes(c) && cands[c].includes(digit));
          if (removed.length === 0) continue;
          const placement = placementAfter(problem, state, cands, new Map(removed.map((c) => [c, [digit]])));
          if (!placement) continue;
          yield {
            techniqueId: this.id,
            reasons: [...labeled("A", cellHighlights(places, "reason")), ...labeled("B", cellHighlights(removed, "reason"))],
            changes: [{ layer: "cells", index: placement.cell, value: placement.digit }],
            guide: `${houseLabel(source)}の ${digit} は A のどれかに入ります。A の並び方から B に ${digit} が入るかを確かめ、そこから ? に入る数字を考えてみましょう`,
            message:
              `${houseLabel(source)}の ${digit} は A のどれかに入ります。A は同じ${houseLabel(target)}に並んでいるので、` +
              `いずれにしても${houseLabel(target)}の B には ${digit} が入りません。${placement.message}`,
            pointers: digitPointers(
              [digit],
              placement.digit,
              `${digit} を置ける場所が、ブロックと列の重なりだけに限られているところを探します。`,
              source.cells,
              `枠で囲んだ${houseLabel(source)}で、${digit} を置ける場所がどこに限られるかを見てみましょう。`,
            ),
          };
        }
      }
    }
  },
};

/** Two digits that can only go in the same two cells of a house keep the other digits out of them. */
const hiddenPair: SudokuTechnique = {
  id: "sudoku.hidden-pair",
  name: "予約",
  kind: "pattern",
  lookFor: "2 つの数字を置ける場所が、どちらも同じ 2 マスだけになっているブロックや列を探してみましょう。",
  description:
    "ブロック（または列）の中で、2 つの数字を置ける場所がどちらも同じ 2 マスに限られていれば、その 2 マスには 2 つの数字が 1 つずつ入ります。" +
    "2 つの数字がその 2 マスを「予約」しているので、ほかの数字は入りません。こうして候補を減らすと、ブロッケンやレッツミーで決まるマスが見つかります。",
  source: NIKOLI_SUDOKU,
  example: exampleOf(6, [
    [1, 3, 4],
    [3, 3, 5],
    [4, 0, 4],
    [4, 1, 5],
    [4, 2, 1],
  ]),
  difficulty: 5,
  *find(problem, state) {
    const cands = allCandidates(problem, state);
    for (const house of problem.houses) {
      if (house.cells.filter((c) => state.cells[c] === EMPTY).length <= 2) continue;
      const placesOf = new Map<number, number[]>();
      for (let digit = 1; digit <= problem.size; digit++) {
        const places = house.cells.filter((c) => cands[c].includes(digit));
        if (places.length === 2) placesOf.set(digit, places);
      }
      const pairs = [...placesOf].flatMap(([a, [p, q]], i) =>
        [...placesOf].slice(i + 1).flatMap(([b, places]) => (places[0] === p && places[1] === q ? [[a, b] as const] : [])),
      );
      for (const [a, b] of pairs) {
        const cells = placesOf.get(a)!;
        const removal: Removal = new Map(cells.map((c) => [c, cands[c].filter((d) => d !== a && d !== b)]));
        if ([...removal.values()].every((ds) => ds.length === 0)) continue;
        const placement = placementAfter(problem, state, cands, removal);
        if (!placement) continue;
        yield {
          techniqueId: this.id,
          reasons: [...labeled("A", cellHighlights(house.cells, "reason")), ...labeled("B", cellHighlights(cells, "reason"))],
          changes: [{ layer: "cells", index: placement.cell, value: placement.digit }],
          guide: `A の${houseLabel(house)}で ${a} と ${b} を置ける場所は B の 2 マスだけです。B にほかの数字が入るかを確かめ、そこから ? に入る数字を考えてみましょう`,
          message:
            `A の${houseLabel(house)}で ${a} と ${b} を置けるのは B の 2 マスだけなので、B は ${a} と ${b} で予約されていて、ほかの数字は入りません。` +
            placement.message,
          pointers: digitPointers(
            [a, b],
            placement.digit,
            "2 つの数字を置ける場所が、同じ 2 マスだけに限られているところを探します。",
            house.cells,
            `枠で囲んだ${houseLabel(house)}で、${a} と ${b} を置ける場所を探してみましょう。`,
          ),
        };
      }
    }
  },
};

/**
 * When a digit can go in only two cells in each of two parallel lines, and these cells lie in the
 * same two crossing lines, the digit takes one cell of each crossing line within them.
 */
const xWing: SudokuTechnique = {
  id: "sudoku.x-wing",
  name: "井桁理論",
  kind: "pattern",
  lookFor: "ある数字を置ける場所が 2 マスずつしかない列が 2 本あって、その場所が同じ位置にそろっているところを探してみましょう。",
  description:
    "2 本のタテ列で、ある数字を置ける場所がそれぞれ 2 マスずつに限られ、その 4 マスが同じ 2 本のヨコ列に並んでいれば、その数字は井桁の 4 隅のうち対角の 2 マスに入ります。" +
    "どちらの対角になっても 2 本のヨコ列にはその数字が入るので、2 本のヨコ列のほかのマスには入りません。タテとヨコを入れ替えても同じです。",
  source: NIKOLI_SUDOKU,
  example: exampleOf(6, [
    [0, 0, 1],
    [0, 2, 4],
    [0, 3, 6],
    [3, 0, 5],
    [3, 2, 6],
    [3, 3, 4],
    [4, 1, 2],
  ]),
  difficulty: 6,
  *find(problem, state) {
    const cands = allCandidates(problem, state);
    for (const kind of ["column", "row"] as const) {
      const lines = problem.houses.filter((h) => h.kind === kind);
      const cross = kind === "column" ? "row" : "column";
      for (let digit = 1; digit <= problem.size; digit++) {
        const pairs = lines.map((line) => line.cells.filter((c) => cands[c].includes(digit)));
        for (let i = 0; i < lines.length; i++) {
          for (let j = i + 1; j < lines.length; j++) {
            if (pairs[i].length !== 2 || pairs[j].length !== 2) continue;
            const crossLines = pairs[i].map((c) => problem.houses.find((h) => h.kind === cross && h.cells.includes(c))!);
            if (!pairs[j].every((c, k) => crossLines[k].cells.includes(c))) continue;
            const corners = [...pairs[i], ...pairs[j]];
            const removed = crossLines.flatMap((h) => h.cells).filter((c) => !corners.includes(c) && cands[c].includes(digit));
            if (removed.length === 0) continue;
            const placement = placementAfter(problem, state, cands, new Map(removed.map((c) => [c, [digit]])));
            if (!placement) continue;
            yield {
              techniqueId: this.id,
              reasons: [...labeled("A", cellHighlights(corners, "reason")), ...labeled("B", cellHighlights(removed, "reason"))],
              changes: [{ layer: "cells", index: placement.cell, value: placement.digit }],
              guide: `2 本の${houseKindLabel(kind)}で ${digit} を置ける場所は A の 4 マスだけです。${digit} が A にどう入る場合でも B に ${digit} が入る余地があるかを確かめ、そこから ? に入る数字を考えてみましょう`,
              message:
                `2 本の${houseKindLabel(kind)}で ${digit} を置けるのは A の 4 マスだけで、A は 2 本の${houseKindLabel(cross)}に並んでいます。` +
                `どちらの対角に入っても、その 2 本の${houseKindLabel(cross)}の ${digit} は A に入るので、B には ${digit} が入りません。${placement.message}`,
              pointers: digitPointers(
                [digit],
                placement.digit,
                `${digit} を置ける場所が 2 マスずつしかない${houseKindLabel(kind)}を 2 本探して、その場所の並び方を比べます。`,
                [...lines[i].cells, ...lines[j].cells],
                `枠で囲んだ 2 本の${houseKindLabel(kind)}で、${digit} を置ける場所を比べてみましょう。`,
              ),
            };
          }
        }
      }
    }
  },
};

function allCandidates(problem: SudokuProblem, state: BoardState): number[][] {
  return Array.from({ length: problem.grid.cellCount }, (_, c) => candidates(problem, state, c));
}

/** A placement that the removal makes possible: in a cell it narrows, or in a house it narrows a digit in. */
function placementAfter(
  problem: SudokuProblem,
  state: BoardState,
  cands: number[][],
  removal: Removal,
): { cell: number; digit: number; message: string } | null {
  const rest = (cell: number) => cands[cell].filter((d) => !removal.get(cell)?.includes(d));
  for (const cell of removal.keys()) {
    const left = rest(cell);
    if (left.length === 1 && cands[cell].length > 1) return { cell, digit: left[0], message: `その結果、? に入る数字は ${left[0]} だけになります` };
  }
  for (const h of new Set([...removal.keys()].flatMap((c) => problem.housesOf[c]))) {
    const house = problem.houses[h];
    const digits = new Set(house.cells.flatMap((c) => removal.get(c) ?? []));
    for (const digit of digits) {
      if (house.cells.some((c) => state.cells[c] === digit)) continue;
      const places = house.cells.filter((c) => rest(c).includes(digit));
      if (places.length === 1) return { cell: places[0], digit, message: `その結果、? を含む${houseLabel(house)}で ${digit} を置けるのは ? だけになります` };
    }
  }
  return null;
}

export const sudokuTechniques: SudokuTechnique[] = [fullHouse, hiddenSingleBox, hiddenSingleLine, nakedSingle, lockedCandidates, hiddenPair, xWing];
