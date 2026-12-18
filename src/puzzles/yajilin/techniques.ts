import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { CROSS, DOWN, LEFT, LINE, RIGHT, UNKNOWN as OPEN, UP, isLink, linkAt, pathsOf } from "../center-lines.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, cellsSeen, onLoop, type Clue, type YajilinProblem } from "./model.ts";
import { blackBounds, mayBeBlack, openSide } from "./rules.ts";

type YajilinTechnique = Technique<YajilinProblem>;

const SIDES = [UP, DOWN, LEFT, RIGHT];
const ARROWS = ["↑", "↓", "←", "→"];

/**
 * An example board from rows of cells: "." open, "#" black, "o" marked white, and a clue as its
 * arrow ("^", "v", "<", ">") followed by its count, as "^1".
 */
export function yajilinExample(rows: string[][], open: Side[], lines: [[number, number], [number, number]][] = []): TechniqueExample<YajilinProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const flat = rows.flat();
  const clues = flat.map((s): Clue | null => (/^[\^v<>]\d$/.test(s) ? { direction: "^v<>".indexOf(s[0]), count: Number(s[1]) } : null));
  const state: BoardState = {
    cells: flat.map((s) => (s === "#" ? BLACK : s === "o" ? WHITE : UNKNOWN)),
    edges: Array.from({ length: grid.edgeCount }, (_, e) => (!isLink(grid, e) || grid.edgeCells[e].some((c) => clues[c] !== null) ? CROSS : OPEN)),
    notes: [],
  };
  for (const [a, b] of lines) state.edges[grid.edgeBetween(grid.cell(...a), grid.cell(...b))] = LINE;
  return { problem: { grid, clues }, state, open };
}

function setCells(cells: Iterable<number>, value: number): Change[] {
  return [...new Set(cells)].map((index) => ({ layer: "cells", index, value }));
}

function setEdges(edges: Iterable<number>, value: number): Change[] {
  return [...new Set(edges)].map((index) => ({ layer: "edges", index, value }));
}

function edgeHighlights(edges: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...edges].map((index) => ({ kind: "edge", index, role }));
}

const blackAround: YajilinTechnique = {
  id: "yajilin.black-around",
  name: "黒マスの隣",
  kind: "rule",
  lookFor: "黒マスの隣で、まだ決まっていないマスを探してみましょう。",
  description: "黒マスは隣り合いません。黒マスの隣のマスは黒マスでないので、線が通ります。",
  difficulty: 1,
  mergesAfterMove: true,
  madeAtOnce: true,
  *find(problem, state) {
    const { grid, clues } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== BLACK) continue;
      const cells = grid.cellNeighbors[c].filter((n) => clues[n] === null && state.cells[n] === UNKNOWN && !onLoop(problem, state, n));
      if (cells.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ黒マスの隣を見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setCells(cells, WHITE),
        guide: "黒マス A の隣の ? が黒マスになれるか考えてみましょう",
        message: "A は黒マスなので、隣の ? は黒マスにできず、線が通ります",
      };
    }
  },
};

const fullCell: YajilinTechnique = {
  id: "yajilin.full-cell",
  name: "線が 2 本通ったマス",
  kind: "rule",
  lookFor: "線がすでに 2 本通っているのに、まだ × の付いていない向きがあるマスを探してみましょう。",
  description: "線は枝分かれしません。1 つのマスを通る線は 2 本だけなので、2 本通ったマスのほかの向きには線を引けません。",
  difficulty: 1,
  mergesAfterMove: true,
  madeAtOnce: true,
  *find(problem, state) {
    const { grid } = problem;
    const { degree } = pathsOf(grid, state);
    for (let c = 0; c < grid.cellCount; c++) {
      if (degree[c] !== 2) continue;
      const rest = SIDES.map((s) => linkAt(grid, c, s)).filter((e) => e >= 0 && state.edges[e] === OPEN && !blockedLink(problem, state, e));
      if (rest.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスを通る線の本数を見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setEdges(rest, CROSS),
        guide: "A を通る線の本数を数えて、? に線を引けるか考えてみましょう",
        message: "A にはすでに線が 2 本通っているので、? に線を引くと枝分かれしてしまいます",
      };
    }
  },
};

/** Whether the link leads to a black cell or a clue, which the board shows as having no line. */
function blockedLink(problem: YajilinProblem, state: BoardState, e: number): boolean {
  return problem.grid.edgeCells[e].some((c) => problem.clues[c] !== null || state.cells[c] === BLACK);
}

const twoWays: YajilinTechnique = {
  id: "yajilin.two-ways",
  name: "線の通り道",
  kind: "rule",
  lookFor: "線が通るマスで、線を延ばせる向きが残り少ないものを探してみましょう。",
  description:
    "黒マスでも数字でもないマスには、線が通ります。線が通るマスで線を出し入れできる向きが 2 つしかなければ、その 2 つに線を引きます。",
  difficulty: 1,
  mergesAfterMove: true,
  *find(problem, state) {
    const { grid } = problem;
    const { degree } = pathsOf(grid, state);
    for (let c = 0; c < grid.cellCount; c++) {
      if (problem.clues[c] !== null || !onLoop(problem, state, c) || degree[c] >= 2) continue;
      const open = SIDES.filter((s) => openSide(problem, state, c, s));
      if (open.length !== 2) continue;
      const links = open.map((s) => linkAt(grid, c, s)).filter((e) => state.edges[e] === OPEN);
      if (links.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスから、線を延ばせる向きを数えてみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setEdges(links, LINE),
        guide: "線が通る A から、線を出し入れできる向きを数えて、? がどうなるか考えてみましょう",
        message: degree[c] === 1 ? "A から延びる線は、? へ進むしかありません" : "A には線が通りますが、線を出し入れできる向きは 2 つしかないので、? に線が通ります",
      };
    }
  },
};

const noRoom: YajilinTechnique = {
  id: "yajilin.no-room",
  name: "線が通れないマスは黒",
  kind: "rule",
  lookFor: "線を出し入れできる向きが 1 つ以下しかないマスを探してみましょう。",
  description: "黒マスでも数字でもないマスには線が通り、線は 2 方向へ出ていきます。出し入れできる向きが 1 つ以下しかないマスには線が通れないので、黒マスになります。",
  difficulty: 1,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (problem.clues[c] !== null || state.cells[c] !== UNKNOWN || onLoop(problem, state, c) || !mayBeBlack(problem, state, c)) continue;
      const open = SIDES.filter((s) => openSide(problem, state, c, s)).length;
      if (open >= 2) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスに、線を出し入れできる向きを数えてみましょう。"),
        reasons: [],
        changes: setCells([c], BLACK),
        guide: "? に線を通すとき、出し入れできる向きがいくつあるか考えてみましょう",
        message: open === 0 ? "? には線を出し入れできる向きがないので、線が通れません" : "? には線を出し入れできる向きが 1 つしかないので、線が通れません",
      };
    }
  },
};

const arrowCount: YajilinTechnique = {
  id: "yajilin.arrow",
  name: "矢印の数字",
  kind: "rule",
  lookFor: "矢印の先の黒マスの数が決まりそうな数字を探してみましょう。",
  description:
    "数字は、矢印の向きにある黒マスの数です。矢印の先にもう数字の数だけ黒マスがあれば、残りのマスは黒マスではありません。黒マスは隣り合わないので、置ける場所が足りなければ置き場所が決まります。",
  difficulty: 2,
  *find(problem, state) {
    const { grid, clues } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      const clue = clues[c];
      if (!clue || clue.direction < 0 || clue.count < 0) continue;
      const seen = cellsSeen(grid, c, clue.direction);
      const { least, most } = blackBounds(problem, state, seen);
      const undecided = seen.filter((x) => state.cells[x] === UNKNOWN && mayBeBlack(problem, state, x));
      const label = `${ARROWS[clue.direction]}${clue.count}`;
      const pointers = pointTo(this.lookFor, cellHighlights([c], "focus"), `枠で囲んだ ${label} の矢印の先を見てみましょう。`);
      const reasons = labeled("A", cellHighlights([c], "reason"));
      if (least === clue.count && undecided.length > 0) {
        yield {
          techniqueId: this.id,
          pointers,
          reasons,
          changes: setCells(undecided, WHITE),
          guide: `A の ${label} の矢印の先にある黒マスを数えて、? が黒マスになれるか考えてみましょう`,
          message: clue.count === 0 ? "A の数字は 0 なので、矢印の先の ? は黒マスではありません" : `A の矢印の先にはもう黒マスが ${clue.count} 個あるので、? は黒マスではありません`,
        };
        continue;
      }
      if (most !== clue.count) continue;
      const needed = undecided.filter((x) => blackBounds(problem, { ...state, cells: state.cells.map((v, i) => (i === x ? WHITE : v)) }, seen).most < clue.count);
      if (needed.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers,
        reasons,
        changes: setCells(needed, BLACK),
        guide: `A の ${label} の矢印の先に、隣り合わないように黒マスを ${clue.count} 個置ける場所を探して、? がどうなるか考えてみましょう`,
        message: `A の矢印の先に、隣り合わないように黒マスを ${clue.count} 個置くには、? を黒マスにするしかありません`,
      };
    }
  },
};

const noSmallLoop: YajilinTechnique = {
  id: "yajilin.no-small-loop",
  name: "小さな輪っかを作らない",
  kind: "rule",
  lookFor: "線の両端が隣り合っていて、つなぐと輪っかが閉じてしまう場所を探してみましょう。",
  description: "線は 1 つの輪っかになります。ほかにも線の通るマスが残っているのに線の両端をつなぐと、それだけで輪っかが閉じてしまうので、つなげません。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    const { pathOf, paths } = pathsOf(grid, state);
    for (const [id, path] of paths.entries()) {
      if (path.ends.length !== 2) continue;
      const [a, b] = path.ends;
      const e = grid.edgeBetween(a, b);
      if (e < 0 || state.edges[e] !== OPEN) continue;
      const others = Array.from({ length: grid.cellCount }, (_, c) => c).filter((c) => pathOf[c] !== id && onLoop(problem, state, c));
      if (others.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(path.cells, "focus"), "枠で囲んだ線の両端を見てみましょう。"),
        reasons: [...labeled("A", edgeHighlights(path.links, "reason")), ...labeled("B", cellHighlights(others, "reason"))],
        changes: setEdges([e], CROSS),
        guide: "A の線の両端をつなぐ ? に線を引くとどうなるか、B を見ながら考えてみましょう",
        message: "? に線を引くと A の線が輪っかになって閉じ、線の通る B が輪っかから外れてしまいます",
      };
    }
  },
};

export const yajilinTechniques: YajilinTechnique[] = [blackAround, fullCell, twoWays, noRoom, arrowCount, noSmallLoop];
