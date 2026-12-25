import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import type { BoardState, Deduction, Highlight, HintPointer, Technique, TechniqueSource } from "../../core/types.ts";
import { SudokuEngine } from "../../native/tokihodoki_engine.js";
import { cellHighlights, labeled, listed, pointTo } from "../common.ts";
import { EMPTY, createSudokuProblem, engineOf, houseKindLabel, houseLabel, type House, type HouseKind, type SudokuProblem } from "./model.ts";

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
  const named = listed(digits.map(String));
  const note = digits.includes(decided) ? "" : `この手で決まるのは ${named} ではなく、別の数字です。${named} の入る場所を絞り込むと、その手がかりになります。`;
  return [
    { message: `${named} に注目してみましょう。${lookFor}${note}`, highlights: [] },
    { message: lookAt, highlights: cellHighlights(cells, "focus") },
  ];
}

/** A technique whose deductions wasm/src/sudoku.rs finds. */
function compiled(
  technique: Omit<SudokuTechnique, "find">,
  explain: (problem: SudokuProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): SudokuTechnique {
  return compiledTechnique(engineOf, () => SudokuEngine.techniqueIds(), technique, explain);
}

const fullHouse = compiled(
  {
    id: "sudoku.full-house",
    name: "数字を埋める",
    kind: "rule",
    lookFor: "空いているマスが 1 つだけ残っているブロックや列を探してみましょう。",
    description: "ブロックや列に空いているマスが 1 つだけ残っていれば、そこにはまだ使われていない数字が入ります。意外と見逃しやすいので注意しましょう。",
    source: NIKOLI_SUDOKU,
    difficulty: 1,
  },
  (problem, { facts: [[h, digit]], changes: [placed] }, lookFor) => {
    const house = problem.houses[h];
    return {
      reasons: labeled("A", cellHighlights(house.cells.filter((c) => c !== placed.index), "reason")),
      guide: `${houseLabel(house)}で空いているのは ? だけです。A に入っている数字と見比べて、足りない数字を探してみましょう`,
      message: `${houseLabel(house)}で空いているのは ? だけで、A にまだ入っていない数字は ${digit} です`,
      pointers: pointTo(lookFor, cellHighlights(house.cells, "focus"), `枠で囲んだ${houseLabel(house)}で、まだ使われていない数字を探してみましょう。`),
    };
  },
);

function hiddenSingle(id: string, name: string, kinds: HouseKind[], difficulty: number, description: string, lookFor: string): SudokuTechnique {
  return compiled({ id, name, kind: "rule", lookFor, description, source: NIKOLI_SUDOKU, difficulty }, (problem, { facts: [[h, digit], others] }, _lookFor, state) => {
    const house = problem.houses[h];
    return {
      reasons: [
        ...labeled("A", cellHighlights(house.cells, "reason")),
        ...labeled("B", cellHighlights(blockers(problem, state, others, digit), "reason")),
        ...sweeps(problem, state, others, digit),
      ],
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
  });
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

const nakedSingle = compiled(
  {
    id: "sudoku.naked-single",
    name: "マスミ",
    kind: "rule",
    lookFor: "同じタテ列・ヨコ列・ブロックに数字がたくさん入っているマスを探してみましょう。",
    description:
      "「マスを見る」考え方です。あるマスに注目して、同じタテ列・ヨコ列・ブロックにある数字を除いていき、入れられる数字が 1 つしか残らなければそれに決まります。" +
      "見つけにくいので、行き詰まったときに探してみましょう。",
    source: NIKOLI_SUDOKU,
    difficulty: 3,
  },
  (problem, { changes: [placed] }, lookFor, state) => ({
    reasons: [...labeled("A", cellHighlights(oneOfEachDigit(problem, state, placed.index), "reason")), ...crossSweeps(problem, placed.index)],
    guide: "? と同じタテ列・ヨコ列・ブロックにある A の数字を除いていくと、? に入れられる数字がいくつ残るか考えてみましょう",
    message: `? のタテ列・ヨコ列・ブロックには A の数字があり、${placed.value} 以外の数字がすべてそろっています`,
    pointers: pointTo(lookFor, cellHighlights([placed.index], "focus"), "枠で囲んだマスに入る数字を、同じタテ列・ヨコ列・ブロックの数字から考えてみましょう。"),
  }),
);

/** One placed cell for each digit seen from the cell, enough to rule out all but one digit. */
function oneOfEachDigit(problem: SudokuProblem, state: BoardState, cell: number): number[] {
  const byDigit = new Map<number, number>();
  for (const p of problem.peers[cell]) {
    const digit = state.cells[p];
    if (digit !== EMPTY && !byDigit.has(digit)) byDigit.set(digit, p);
  }
  return [...byDigit.values()];
}

/**
 * How the placement follows from the candidates a pattern rules out, as the compiled engine tells:
 * the only digit left in a cell (0), or the only place left for the digit in a house (1 and it).
 */
function placementMessage(problem: SudokuProblem, [kind, house]: number[], digit: number): string {
  return kind === 0 ? `その結果、? に入る数字は ${digit} だけになります` : `その結果、? を含む${houseLabel(problem.houses[house])}で ${digit} を置けるのは ? だけになります`;
}

function exampleOf(size: number, givens: [number, number, number][]): () => { problem: SudokuProblem; state: BoardState } {
  return () => {
    const grid = new Grid(size, size);
    const clues = new Array<number>(grid.cellCount).fill(-1);
    for (const [r, c, digit] of givens) clues[grid.cell(r, c)] = digit;
    return { problem: createSudokuProblem(grid, clues), state: { cells: clues.map((c) => (c === -1 ? EMPTY : c)), edges: [], notes: [] } };
  };
}

/** The cells a digit is kept out of: the label, and `?` where the cell decided is among them, as one place carries one label. */
function keptOut(cells: number[], decided: number, label = "B"): { reasons: Highlight[]; names: string } {
  const others = cells.filter((c) => c !== decided);
  const names = listed([...(others.length > 0 ? [label] : []), ...(others.length < cells.length ? ["?"] : [])]);
  return { reasons: labeled(label, cellHighlights(others, "reason")), names };
}

const lockedCandidates = compiled(
  {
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
  },
  (problem, { facts: [[si, ti, digit], places, removed, placement], changes: [placed] }) => {
    const source = problem.houses[si];
    const target = problem.houses[ti];
    const one = places.length === 2 ? "どちらか" : "どれか";
    const { reasons, names } = keptOut(removed, placed.index);
    return {
      reasons: [...labeled("A", cellHighlights(places, "reason")), ...reasons],
      guide: `${houseLabel(source)}の ${digit} は A の${one}に入ります。A の並び方から ${names} に ${digit} が入るかを確かめ、そこから ? に入る数字を考えてみましょう`,
      message:
        `${houseLabel(source)}の ${digit} は A の${one}に入ります。A は同じ${houseLabel(target)}に並んでいるので、` +
        `いずれにしても${houseLabel(target)}の ${names} には ${digit} が入りません。${placementMessage(problem, placement, placed.value)}`,
      pointers: digitPointers(
        [digit],
        placed.value,
        `${digit} を置ける場所が、ブロックと列の重なりだけに限られているところを探します。`,
        source.cells,
        `枠で囲んだ${houseLabel(source)}で、${digit} を置ける場所がどこに限られるかを見てみましょう。`,
      ),
    };
  },
);

const hiddenPair = compiled(
  {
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
  },
  (problem, { facts: [[h, a, b], cells, placement], changes: [placed] }) => {
    const house = problem.houses[h];
    return {
      reasons: [...labeled("A", cellHighlights(house.cells, "reason")), ...labeled("B", cellHighlights(cells, "reason"))],
      guide: `A の${houseLabel(house)}で ${a} と ${b} を置ける場所は B の 2 マスだけです。B にほかの数字が入るかを確かめ、そこから ? に入る数字を考えてみましょう`,
      message:
        `A の${houseLabel(house)}で ${a} と ${b} を置けるのは B の 2 マスだけなので、B は ${a} と ${b} で予約されていて、ほかの数字は入りません。` +
        placementMessage(problem, placement, placed.value),
      pointers: digitPointers(
        [a, b],
        placed.value,
        "2 つの数字を置ける場所が、同じ 2 マスだけに限られているところを探します。",
        house.cells,
        `枠で囲んだ${houseLabel(house)}で、${a} と ${b} を置ける場所を探してみましょう。`,
      ),
    };
  },
);

const xWing = compiled(
  {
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
  },
  (problem, { facts: [[k, digit, i, j], corners, removed, placement], changes: [placed] }) => {
    const kind: HouseKind = k === 0 ? "column" : "row";
    const cross: HouseKind = k === 0 ? "row" : "column";
    const lines: House[] = problem.houses.filter((h) => h.kind === kind);
    const { reasons, names } = keptOut(removed, placed.index);
    return {
      reasons: [...labeled("A", cellHighlights(corners, "reason")), ...reasons],
      guide: `2 本の${houseKindLabel(kind)}で ${digit} を置ける場所は A の 4 マスだけです。${digit} が A にどう入る場合でも ${names} に ${digit} が入る余地があるかを確かめ、そこから ? に入る数字を考えてみましょう`,
      message:
        `2 本の${houseKindLabel(kind)}で ${digit} を置けるのは A の 4 マスだけで、A は 2 本の${houseKindLabel(cross)}に並んでいます。` +
        `どちらの対角に入っても、その 2 本の${houseKindLabel(cross)}の ${digit} は A に入るので、${names} には ${digit} が入りません。${placementMessage(problem, placement, placed.value)}`,
      pointers: digitPointers(
        [digit],
        placed.value,
        `${digit} を置ける場所が 2 マスずつしかない${houseKindLabel(kind)}を 2 本探して、その場所の並び方を比べます。`,
        [...lines[i].cells, ...lines[j].cells],
        `枠で囲んだ 2 本の${houseKindLabel(kind)}で、${digit} を置ける場所を比べてみましょう。`,
      ),
    };
  },
);

const linkedPairs = compiled(
  {
    id: "sudoku.linked-pairs",
    name: "2 択のつながり",
    kind: "pattern",
    lookFor: "ある数字を置ける場所が 2 マスしかない列やブロックを 2 つ探して、その場所どうしの位置を比べてみましょう。",
    description:
      "ある数字を置ける場所が 2 マスしかない列やブロックが 2 つあり、一方の 1 マスともう一方の 1 マスが同じ列やブロックにあるとします。" +
      "その 2 マスの両方にその数字が入ることはないので、残りの 2 マスの少なくとも一方にはその数字が入ります。" +
      "そのため、残りの 2 マスのどちらとも同じ列やブロックにあるマスには、その数字は入りません。" +
      "2 つの列やブロックの組み合わせによって「スカイスクレーパー」や「カイト」とも呼ばれます。",
    example: exampleOf(6, [
      [0, 1, 2],
      [1, 4, 2],
      [2, 0, 1],
      [2, 5, 4],
      [4, 0, 5],
      [5, 2, 3],
      [5, 5, 5],
    ]),
    difficulty: 7,
  },
  (problem, { facts: [[digit, first, second, shared], places, removed, placement], changes: [placed] }) => {
    const [one, other] = [houseLabel(problem.houses[first]), houseLabel(problem.houses[second])];
    const alike = one === other;
    const labels = places.map((c, i) => (c === placed.index ? "?" : String.fromCharCode(65 + places.slice(0, i).filter((x) => x !== placed.index).length)));
    const next = String.fromCharCode(65 + labels.filter((label) => label !== "?").length);
    const [far, near, beside, end] = labels;
    const { reasons, names } = keptOut(removed, placed.index, next);
    const pairs = `${alike ? "一方の" : ""}${one}の ${digit} は ${far} か ${near}、${alike ? "もう一方の" : ""}${other}の ${digit} は ${beside} か ${end} に入ります。`;
    return {
      reasons: [...places.flatMap((c, i) => (labels[i] === "?" ? [] : labeled(labels[i], cellHighlights([c], "reason")))), ...reasons],
      guide: `${pairs}${near} と ${beside} は同じ${houseLabel(problem.houses[shared])}にあります。${far} と ${end} のどちらにも ${digit} が入らないことがあるか、${names} に ${digit} が入る余地があるかを確かめ、そこから ? に入る数字を考えてみましょう`,
      message:
        `${pairs}${near} と ${beside} は同じ${houseLabel(problem.houses[shared])}にあり、両方が ${digit} になることはないので、${far} と ${end} の少なくとも一方は ${digit} です。` +
        `そのため、${far} とも ${end} とも同じ列かブロックにある ${names} には ${digit} が入りません。${placementMessage(problem, placement, placed.value)}`,
      pointers: digitPointers(
        [digit],
        placed.value,
        `${digit} を置ける場所が 2 マスしかない列やブロックを 2 つ探して、その場所どうしの位置を比べます。`,
        [...new Set([...problem.houses[first].cells, ...problem.houses[second].cells])],
        `枠で囲んだ${alike ? ` 2 つの${one}` : `${one}と${other}`}で、${digit} を置ける場所を比べてみましょう。`,
      ),
    };
  },
);

export const sudokuTechniques: SudokuTechnique[] = [fullHouse, hiddenSingleBox, hiddenSingleLine, nakedSingle, lockedCandidates, hiddenPair, xWing, linkedPairs];
