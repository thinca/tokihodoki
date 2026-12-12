import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { LIGHT, NONE, UNKNOWN, around, createLightUpProblem, isLit, isWall, lightersOf, litCells, open, type LightUpProblem } from "./model.ts";

type LightUpTechnique = Technique<LightUpProblem>;

/** An example board from rows of cells: "." white, "#" black, a digit a numbered black cell. */
export function lightUpExample(rows: string[], open: Side[], setup?: (grid: Grid, state: BoardState) => void): TechniqueExample<LightUpProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const clues = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? -1 : ch === "#" ? -2 : Number(ch))));
  const state: BoardState = { cells: new Array(grid.cellCount).fill(UNKNOWN), edges: [], notes: [] };
  setup?.(grid, state);
  return { problem: createLightUpProblem(grid, clues), state, open };
}

function setAll(cells: Iterable<number>, value: number): Change[] {
  return [...cells].map((index) => ({ layer: "cells", index, value }));
}

const zero: LightUpTechnique = {
  id: "lightup.zero",
  name: "0 のまわり",
  kind: "pattern",
  lookFor: "0 が書かれた黒マスを探してみましょう。",
  description: "解き始めの入り口です。0 の黒マスの上下左右には電球を置けません。すべて × を付けましょう。",
  example: () => lightUpExample(["...", ".0.", "..."], ["top", "bottom", "left", "right"]),
  difficulty: 1,
  *find(problem, state) {
    for (let c = 0; c < problem.grid.cellCount; c++) {
      if (problem.clues[c] !== 0) continue;
      const cells = around(problem, c).filter((n) => state.cells[n] === UNKNOWN);
      if (cells.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ 0 のまわりを見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setAll(cells, NONE),
        guide: "A の 0 のまわりの ? に電球を置けるか考えてみましょう",
        message: "A は 0 なので、まわりの ? には電球を置けません",
      };
    }
  },
};

const seen: LightUpTechnique = {
  id: "lightup.seen",
  name: "照らされたマス",
  kind: "rule",
  lookFor: "電球の光が届いているのに、まだ × の付いていないマスを探してみましょう。",
  description: "電球どうしは照らし合ってはいけません。電球の光が届くマスには、電球を置けません。",
  difficulty: 1,
  mergesAfterMove: true,
  *find(problem, state) {
    for (let c = 0; c < problem.grid.cellCount; c++) {
      if (state.cells[c] !== LIGHT) continue;
      const cells = problem.sight[c].filter((s) => state.cells[s] === UNKNOWN);
      if (cells.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ電球の光が届くマスを見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setAll(cells, NONE),
        guide: "A の電球の光が届く ? に電球を置けるか考えてみましょう",
        message: "? には A の電球の光が届くので、電球を置くと照らし合ってしまいます",
      };
    }
  },
};

const numberFull: LightUpTechnique = {
  id: "lightup.number-full",
  name: "数字を満たしたら残りは ×",
  kind: "rule",
  lookFor: "まわりの電球の数が、もう数字と同じになっている黒マスを探してみましょう。",
  description: "数字はまわりの電球の数です。まわりに数字だけ電球を置いたら、残りのマスには電球を置けません。",
  difficulty: 2,
  *find(problem, state) {
    for (let c = 0; c < problem.grid.cellCount; c++) {
      const clue = problem.clues[c];
      if (clue <= 0) continue;
      const cells = around(problem, c);
      const lights = cells.filter((n) => state.cells[n] === LIGHT).length;
      const rest = cells.filter((n) => state.cells[n] === UNKNOWN);
      if (lights !== clue || rest.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりの電球を数えてみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setAll(rest, NONE),
        guide: `A の ${clue} のまわりの電球を数えて、残りの ? に電球を置けるか考えてみましょう`,
        message: `A の ${clue} のまわりにはすでに電球が ${lights} 個あるので、残りの ? には電球を置けません`,
      };
    }
  },
};

const numberNeedsAll: LightUpTechnique = {
  id: "lightup.number-needs-all",
  name: "残りのマスすべてに電球",
  kind: "rule",
  lookFor: "まわりに電球を置ける場所が、数字と同じだけしか残っていない黒マスを探してみましょう。",
  description:
    "数字のまわりで電球を置けるのは、× が付いておらず、ほかの電球の光も届いていないマスです。" +
    "その数が足りない電球の数と同じなら、すべてに電球を置きます。",
  difficulty: 2,
  *find(problem, state) {
    for (let c = 0; c < problem.grid.cellCount; c++) {
      const clue = problem.clues[c];
      if (clue <= 0) continue;
      const cells = around(problem, c);
      const need = clue - cells.filter((n) => state.cells[n] === LIGHT).length;
      const places = cells.filter((n) => open(problem, state, n));
      if (need <= 0 || places.length !== need) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりで、電球を置けるマスを数えてみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setAll(places, LIGHT),
        guide: `A の ${clue} に足りない電球の数と、まわりで電球を置けるマス ? の数を比べてみましょう`,
        message: `A の ${clue} にはあと ${need} 個の電球が必要で、まわりで電球を置けるのも ? の ${need} マスだけです`,
      };
    }
  },
};

const onlyLighter: LightUpTechnique = {
  id: "lightup.only-lighter",
  name: "照らせる場所が 1 つ",
  kind: "rule",
  lookFor: "まだ照らされていないマスで、照らせる電球の置き場所が 1 か所しかないところを探してみましょう。",
  description:
    "すべての白マスが照らされなければなりません。まだ照らされていないマスを照らせるのは、そのマス自身か、そこから縦横に見えるマスに置く電球だけです。" +
    "置ける場所が 1 か所しかなければ、そこに電球を置きます。",
  difficulty: 3,
  *find(problem, state) {
    const done = new Set<number>();
    for (let c = 0; c < problem.grid.cellCount; c++) {
      if (isWall(problem, c) || state.cells[c] === LIGHT || problem.sight[c].some((s) => state.cells[s] === LIGHT)) continue;
      const places = lightersOf(problem, state, c);
      if (places.length !== 1 || done.has(places[0])) continue;
      done.add(places[0]);
      const self = places[0] === c;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスを照らせる場所を探してみましょう。"),
        reasons: self ? [] : labeled("A", cellHighlights([c], "reason")),
        changes: setAll(places, LIGHT),
        guide: self ? "? を照らせる電球の置き場所が、? のほかにあるか考えてみましょう" : "A のマスを照らせる電球の置き場所が、? のほかにあるか考えてみましょう",
        message: self ? "? には縦横のどこからも光が届かないので、? に電球を置くしかありません" : "A のマスを照らせる電球の置き場所は ? だけです",
      };
    }
  },
};

const numberDiagonal: LightUpTechnique = {
  id: "lightup.number-diagonal",
  name: "数字のナナメ",
  kind: "pattern",
  lookFor: "3 などの、まわりに電球を置く場所の余裕が少ない数字の、ナナメのマスを見てみましょう。",
  description:
    "数字のナナメのマスに電球を置くと、数字のまわりの 2 マスを照らして、電球を置けなくしてしまいます。" +
    "そのせいで数字のまわりの電球が足りなくなるなら、そのマスには電球を置けません。3 のナナメのマスが代表例です。",
  example: () => lightUpExample(["...", ".3.", "..."], ["top", "bottom", "left", "right"]),
  difficulty: 4,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      const clue = problem.clues[c];
      if (clue <= 0) continue;
      const cells = around(problem, c);
      const need = clue - cells.filter((n) => state.cells[n] === LIGHT).length;
      const places = cells.filter((n) => open(problem, state, n));
      if (need <= 0) continue;
      const nearby = new Set(places.flatMap((p) => problem.sight[p]).filter((d) => !cells.includes(d) && open(problem, state, d)));
      for (const d of nearby) {
        const left = places.filter((p) => !problem.sight[d].includes(p));
        if (left.length >= need) continue;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりに電球を置く余裕があるか、ナナメのマスから考えてみましょう。"),
          reasons: [...labeled("A", cellHighlights([c], "reason")), ...labeled("B", cellHighlights(left, "reason"))],
          changes: setAll([d], NONE),
          guide:
            left.length === 0
              ? `? に電球を置いたとき、A の ${clue} のまわりに電球を置けるマスが残るか考えてみましょう`
              : `? に電球を置いたとき、A の ${clue} のまわりで電球を置けるマス B で足りるか考えてみましょう`,
          message:
            left.length === 0
              ? `? に電球を置くと、A の ${clue} のまわりを照らして、電球を置けるマスがなくなってしまいます`
              : `? に電球を置くと、A の ${clue} のまわりで電球を置けるのは B の ${left.length} マスだけになり、あと ${need} 個に足りません`,
        };
      }
    }
  },
};

const leavesDark: LightUpTechnique = {
  id: "lightup.leaves-dark",
  name: "照らせなくなるマス",
  kind: "rule",
  lookFor: "照らせる場所が少ないマスを探して、その場所をまとめて照らしてしまうマスを見てみましょう。",
  description:
    "電球を置くと、その光が届くマスにはもう電球を置けません。" +
    "あるマスに電球を置くと、まだ照らされていない別のマスを照らせる場所がすべてなくなってしまうなら、そのマスには電球を置けません。",
  difficulty: 4,
  *find(problem, state) {
    const { grid } = problem;
    const dark = Array.from({ length: grid.cellCount }, (_, c) => c).filter((c) => !isWall(problem, c) && !isLit(problem, state, c));
    for (let d = 0; d < grid.cellCount; d++) {
      if (!open(problem, state, d)) continue;
      const shone = new Set([d, ...problem.sight[d]]);
      const left = dark.find((x) => !shone.has(x) && lightersOf(problem, state, x).every((l) => shone.has(l)));
      if (left === undefined) continue;
      const lighters = lightersOf(problem, state, left);
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([left], "focus"), "枠で囲んだマスを照らせる場所を探してみましょう。"),
        reasons: [...labeled("A", cellHighlights([left], "reason")), ...labeled("B", cellHighlights(lighters, "reason"))],
        changes: setAll([d], NONE),
        guide: "A のマスを照らせるのは B のどこかに置く電球です。? に電球を置いたとき、B に電球を置けるか考えてみましょう",
        message: "A のマスを照らせるのは B のどこかに置く電球ですが、? に電球を置くと B はすべて ? の光で照らされ、A を照らせなくなります",
      };
    }
  },
};

/** The ways to choose `k` of the cells. */
function combinations(cells: number[], k: number): number[][] {
  if (k === 0) return [[]];
  if (cells.length < k) return [];
  const [first, ...rest] = cells;
  return [...combinations(rest, k - 1).map((c) => [first, ...c]), ...combinations(rest, k)];
}

const numberPlacements: LightUpTechnique = {
  id: "lightup.number-placements",
  name: "数字のまわりの置き方",
  kind: "rule",
  lookFor: "まわりの電球の置き方が少ない数字を探して、置き方ごとに盤面がどうなるか比べてみましょう。",
  description:
    "数字のまわりに電球を置く方法を挙げて、ルールに反する置き方を除きます。" +
    "電球どうしが照らし合う置き方や、ほかのマスを照らせなくしたり、ほかの数字のまわりの電球を合わなくしたりする置き方は使えません。" +
    "残る置き方のどれでも同じになるマスは、そのとおりに決まります。",
  difficulty: 5,
  *find(problem, state) {
    for (let c = 0; c < problem.grid.cellCount; c++) {
      const clue = problem.clues[c];
      if (clue <= 0) continue;
      const cells = around(problem, c);
      const need = clue - cells.filter((n) => state.cells[n] === LIGHT).length;
      const places = cells.filter((n) => open(problem, state, n));
      if (need <= 0 || places.length <= need) continue;
      const ways = combinations(places, need).map((lights) => {
        const changes = [...setAll(lights, LIGHT), ...setAll(places.filter((p) => !lights.includes(p)), NONE)];
        const board = { ...state, cells: state.cells.slice() };
        for (const ch of changes) board.cells[ch.index] = ch.value;
        return { lights, changes, broken: brokenBy(problem, board) };
      });
      const kept = ways.filter((w) => !w.broken);
      if (kept.length === 0 || kept.length === ways.length) continue;
      const lights = places.filter((p) => kept.every((w) => w.lights.includes(p)));
      const none = places.filter((p) => kept.every((w) => !w.lights.includes(p)));
      if (lights.length + none.length === 0) continue;
      const rejected = ways.length - kept.length;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりに、電球を置く方法を考えてみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        cases: ways.flatMap((w) => (w.broken ? [{ changes: w.changes, message: CASE_MESSAGES[w.broken.rule], highlights: w.broken.highlights }] : [])),
        changes: [...setAll(lights, LIGHT), ...setAll(none, NONE)],
        guide: `A の ${clue} のまわりに電球を置く方法は ${ways.length} 通りです。それぞれルールに反しないか確かめて、残る置き方で ? がどうなるか比べてみましょう`,
        message:
          kept.length === 1
            ? `A の ${clue} のまわりに電球を置く方法は ${ways.length} 通りですが、${rejected} 通りはルールに反するので、残るのは 1 通りだけです`
            : `A の ${clue} のまわりに電球を置く方法は ${ways.length} 通りですが、${rejected} 通りはルールに反します。残る ${kept.length} 通りでは、${kept.length === 2 ? "どちら" : "どれ"}でも ? は同じになります`,
      };
    }
  },
};

export type BrokenRule = "lit-each-other" | "too-many" | "too-few" | "dark";

/** What a way to place lights makes happen, told in a case. */
const CASE_MESSAGES: Record<BrokenRule, string> = {
  "lit-each-other": "電球どうしが照らし合ってしまいます",
  "too-many": "ほかの数字のまわりの電球が多すぎてしまいます",
  "too-few": "ほかの数字のまわりに電球を置ける場所が足りなくなります",
  dark: "照らせないマスができてしまいます",
};

/** The rule the board breaks at once, with where, if any. */
export function brokenBy(problem: LightUpProblem, state: BoardState): { rule: BrokenRule; highlights: Highlight[] } | null {
  const { grid, clues, sight } = problem;
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] !== LIGHT) continue;
    const other = sight[c].find((s) => state.cells[s] === LIGHT);
    if (other !== undefined) return { rule: "lit-each-other", highlights: cellHighlights([c, other], "error") };
  }
  const lit = litCells(problem, state);
  const free = (x: number) => !isWall(problem, x) && state.cells[x] === UNKNOWN && !lit[x];
  for (let c = 0; c < grid.cellCount; c++) {
    if (clues[c] < 0) continue;
    const cells = around(problem, c);
    const lights = cells.filter((n) => state.cells[n] === LIGHT).length;
    if (lights > clues[c]) return { rule: "too-many", highlights: cellHighlights([c], "error") };
    if (lights + cells.filter(free).length < clues[c]) {
      return { rule: "too-few", highlights: cellHighlights([c], "error") };
    }
  }
  for (let c = 0; c < grid.cellCount; c++) {
    if (!isWall(problem, c) && !lit[c] && !free(c) && !sight[c].some(free)) {
      return { rule: "dark", highlights: cellHighlights([c], "error") };
    }
  }
  return null;
}

export const lightUpTechniques: LightUpTechnique[] = [zero, seen, numberFull, numberNeedsAll, onlyLighter, numberDiagonal, leavesDark, numberPlacements];
