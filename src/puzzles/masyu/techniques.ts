import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { BLACK, CROSS, DIRECTION_NAMES, DOWN, LEFT, LINE, OPPOSITE, RIGHT, UNKNOWN, UP, WHITE, isLink, linkAt, pathsOf, stepFrom, type MasyuProblem } from "./model.ts";
import { blackLegPossible, sideValue, whiteAxisPossible } from "./rules.ts";

type MasyuTechnique = Technique<MasyuProblem>;

const SIDES = [UP, DOWN, LEFT, RIGHT];

/**
 * An example board from rows of cells ("." none, "o" white pearl, "*" black pearl) and lines
 * already drawn, each between two cells given as [row, column].
 */
export function masyuExample(rows: string[], lines: [[number, number], [number, number]][], open: Side[], crosses: [[number, number], [number, number]][] = []): TechniqueExample<MasyuProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const pearls = rows.flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : ch === "*" ? BLACK : 0)));
  const state: BoardState = { cells: new Array(grid.cellCount).fill(0), edges: new Array(grid.edgeCount).fill(UNKNOWN), notes: [] };
  for (let e = 0; e < grid.edgeCount; e++) if (!isLink(grid, e)) state.edges[e] = CROSS;
  const between = ([a, b]: [[number, number], [number, number]]) => grid.edgeBetween(grid.cell(...a), grid.cell(...b));
  for (const pair of lines) state.edges[between(pair)] = LINE;
  for (const pair of crosses) state.edges[between(pair)] = CROSS;
  return { problem: { grid, pearls }, state, open };
}

function setAll(edges: Iterable<number>, value: number): Change[] {
  return [...new Set(edges)].map((index) => ({ layer: "edges", index, value }));
}

function edgeHighlights(edges: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...edges].map((index) => ({ kind: "edge", index, role }));
}

/** The undecided links of the sides given. */
function undecidedSides(problem: MasyuProblem, state: BoardState, cell: number, sides: number[]): number[] {
  return sides.map((s) => linkAt(problem.grid, cell, s)).filter((e) => e >= 0 && state.edges[e] === UNKNOWN);
}

const fullCell: MasyuTechnique = {
  id: "masyu.full-cell",
  name: "線が 2 本通ったマス",
  kind: "rule",
  lookFor: "線がすでに 2 本通っているのに、まだ × の付いていない向きがあるマスを探してみましょう。",
  description: "線は枝分かれしません。1 つのマスを通る線は 2 本だけなので、2 本通ったマスのほかの向きには線を引けません。",
  difficulty: 1,
  mergesAfterMove: true,
  madeAtOnce: true,
  *find(problem, state) {
    const { degree } = pathsOf(problem.grid, state);
    for (let c = 0; c < problem.grid.cellCount; c++) {
      if (degree[c] !== 2) continue;
      const rest = undecidedSides(problem, state, c, SIDES);
      if (rest.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスを通る線の本数を見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setAll(rest, CROSS),
        guide: "A を通る線の本数を数えて、? に線を引けるか考えてみましょう",
        message: "A にはすでに線が 2 本通っているので、? に線を引くと枝分かれしてしまいます",
      };
    }
  },
};

const deadEnd: MasyuTechnique = {
  id: "masyu.dead-end",
  name: "行き止まり",
  kind: "rule",
  lookFor: "線の端で、進める向きが 1 つしか残っていないマスを探してみましょう。",
  description:
    "線は途切れず、1 つの輪っかになります。線の端のマスから進める向きが 1 つしかなければ、そこへ線を延ばします。線の通らないマスから出られる向きが 1 つしかなければ、そこを線は通れません。",
  difficulty: 1,
  mergesAfterMove: true,
  *find(problem, state) {
    const { degree } = pathsOf(problem.grid, state);
    for (let c = 0; c < problem.grid.cellCount; c++) {
      const rest = undecidedSides(problem, state, c, SIDES);
      if (rest.length !== 1) continue;
      if (degree[c] === 1) {
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ線の端から、進める向きを数えてみましょう。"),
          reasons: labeled("A", cellHighlights([c], "reason")),
          changes: setAll(rest, LINE),
          guide: "線の端 A から進める向きを数えて、? がどうなるか考えてみましょう",
          message: "線は途切れないので、A から先へ延ばさなければなりません。進める向きは ? しか残っていません",
        };
      } else if (degree[c] === 0 && problem.pearls[c] === 0) {
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスから、線が出られる向きを数えてみましょう。"),
          reasons: labeled("A", cellHighlights([c], "reason")),
          changes: setAll(rest, CROSS),
          guide: "A に線が入ったとき、出られる向きがあるか考えて、? がどうなるか考えてみましょう",
          message: "A に ? から線が入っても、ほかに出られる向きがないので行き止まりになります",
        };
      }
    }
  },
};

const noSmallLoop: MasyuTechnique = {
  id: "masyu.no-small-loop",
  name: "小さな輪っかを作らない",
  kind: "rule",
  lookFor: "線の両端が隣り合っていて、つなぐと輪っかが閉じてしまう場所を探してみましょう。",
  description: "線は 1 つの輪っかになります。ほかに線や丸が残っているのに線の両端をつなぐと、それだけで輪っかが閉じてしまうので、つなげません。",
  difficulty: 2,
  *find(problem, state) {
    const { grid, pearls } = problem;
    const { pathOf, paths } = pathsOf(grid, state);
    for (const [id, path] of paths.entries()) {
      if (path.ends.length !== 2) continue;
      const [a, b] = path.ends;
      const e = grid.edgeBetween(a, b);
      if (e < 0 || state.edges[e] !== UNKNOWN) continue;
      const everything = paths.length === 1 && pearls.every((p, c) => p === 0 || pathOf[c] === id);
      if (everything) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(path.cells, "focus"), "枠で囲んだ線の両端を見てみましょう。"),
        reasons: labeled("A", edgeHighlights(path.links, "reason")),
        changes: setAll([e], CROSS),
        guide: "A の線の両端をつなぐ ? に線を引くとどうなるか考えてみましょう",
        message: "? に線を引くと A の線が輪っかになって閉じますが、ほかにも線や丸が残っているので、1 つの輪っかになりません",
      };
    }
  },
};

const AXES = [
  { side: UP, name: "上下", sides: [UP, DOWN] },
  { side: LEFT, name: "左右", sides: [LEFT, RIGHT] },
];

const whitePearl: MasyuTechnique = {
  id: "masyu.white",
  name: "白丸はまっすぐ通る",
  kind: "rule",
  lookFor: "線の通る向きが決まる白丸を探してみましょう。",
  description:
    "白丸では線がまっすぐ通り抜け、その前後のマスの少なくとも一方で曲がります。上下と左右のうち、通れない向きがあれば、もう一方の向きに通ります。",
  difficulty: 1,
  *find(problem, state) {
    for (let c = 0; c < problem.grid.cellCount; c++) {
      if (problem.pearls[c] !== WHITE) continue;
      const possible = AXES.map((axis) => whiteAxisPossible(problem, state, c, axis.side));
      if (possible[0] === possible[1]) continue;
      const through = AXES[possible[0] ? 0 : 1];
      const blocked = AXES[possible[0] ? 1 : 0];
      const changes = [...setAll(undecidedSides(problem, state, c, through.sides), LINE), ...setAll(undecidedSides(problem, state, c, blocked.sides), CROSS)];
      if (changes.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ白丸を、線がどの向きに通れるか見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes,
        guide: `A の白丸を線が${blocked.name}に通れるか考えて、? がどうなるか考えてみましょう`,
        message: `A の白丸は線がまっすぐ通り抜けます。${whyNotThrough(problem, state, c, blocked.side, blocked.name)}ので、${through.name}に通ります`,
      };
    }
  },
};

/** Why a white pearl cannot be passed along the axis. */
function whyNotThrough(problem: MasyuProblem, state: BoardState, cell: number, side: number, name: string): string {
  const across = side === UP ? [LEFT, RIGHT] : [UP, DOWN];
  const entered = across.find((s) => sideValue(problem, state, cell, s) === LINE);
  if (entered !== undefined) return `線が${DIRECTION_NAMES[entered]}から入っている`;
  if ([side, OPPOSITE[side]].some((s) => linkAt(problem.grid, cell, s) < 0)) return `${name}の片側が盤面の端な`;
  if ([side, OPPOSITE[side]].some((s) => sideValue(problem, state, cell, s) === CROSS)) return `${name}の片側に × が付いている`;
  return `${name}に通ると、前後のどちらでも線が曲がれない`;
}

const whiteTurn: MasyuTechnique = {
  id: "masyu.white-turn",
  name: "白丸の前後で曲がる",
  kind: "rule",
  lookFor: "線が通り抜けた白丸で、前後の片側がまっすぐ続いているものを探してみましょう。",
  description: "白丸を通り抜けた線は、前後のマスの少なくとも一方で曲がります。片側でまっすぐ続いていれば、反対側のマスで曲がります。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (problem.pearls[c] !== WHITE) continue;
      for (const axis of AXES) {
        const [s, t] = axis.sides;
        if (sideValue(problem, state, c, s) !== LINE || sideValue(problem, state, c, t) !== LINE) continue;
        for (const [straight, turning] of [
          [s, t],
          [t, s],
        ]) {
          const ahead = stepFrom(grid, c, straight);
          if (sideValue(problem, state, ahead, straight) !== LINE) continue;
          const other = stepFrom(grid, c, turning);
          const beyond = linkAt(grid, other, turning);
          if (beyond < 0 || state.edges[beyond] !== UNKNOWN) continue;
          yield {
            techniqueId: this.id,
            pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ白丸の前後で、線がどう進むか見てみましょう。"),
            reasons: [...labeled("A", cellHighlights([c], "reason")), ...labeled("B", cellHighlights([ahead], "reason"))],
            changes: setAll([beyond], CROSS),
            guide: "A の白丸の前後で線が曲がるのはどちらか考えて、? がどうなるか考えてみましょう",
            message: "A の白丸を通る線は、前後の少なくとも一方で曲がります。B ではまっすぐ進んでいるので、反対側で曲がり、? へはまっすぐ進めません",
          };
        }
      }
    }
  },
};

const blackPearl: MasyuTechnique = {
  id: "masyu.black",
  name: "黒丸で曲がり 2 マス進む",
  kind: "rule",
  lookFor: "線の出る向きが決まる黒丸を探してみましょう。",
  description:
    "黒丸では線が直角に曲がり、出ていく 2 本の線はどちらも隣のマスまでまっすぐ進みます。ある向きに 2 マスまっすぐ進めなければ、線はその反対の向きに出ます。線が出た向きでは、隣のマスでもまっすぐ進みます。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (problem.pearls[c] !== BLACK) continue;
      const lines: number[] = [];
      const crosses: number[] = [];
      const told: string[] = [];
      for (const s of SIDES) {
        if (blackLegPossible(problem, state, c, s)) continue;
        const o = OPPOSITE[s];
        const out = linkAt(grid, c, s);
        if (out >= 0 && state.edges[out] === UNKNOWN) crosses.push(out);
        if (!blackLegPossible(problem, state, c, o)) continue;
        told.push(DIRECTION_NAMES[s]);
        lines.push(...legOf(problem, c, o));
      }
      for (const s of SIDES) {
        if (sideValue(problem, state, c, s) !== LINE) continue;
        lines.push(...legOf(problem, c, s));
        const o = linkAt(grid, c, OPPOSITE[s]);
        if (o >= 0 && state.edges[o] === UNKNOWN) crosses.push(o);
        const next = stepFrom(grid, c, s);
        crosses.push(...undecidedSides(problem, state, next, s === UP || s === DOWN ? [LEFT, RIGHT] : [UP, DOWN]));
      }
      const changes = [...setAll(lines.filter((e) => state.edges[e] === UNKNOWN), LINE), ...setAll(crosses.filter((e) => !lines.includes(e)), CROSS)];
      if (changes.length === 0) continue;
      const why = told.length > 0 ? `${told.join("と")}へは 2 マスまっすぐ進めないので、その反対へ線が出ます。` : "";
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ黒丸から、線がどの向きに出られるか見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes,
        guide: "A の黒丸から 2 マスまっすぐ進める向きを探して、? がどうなるか考えてみましょう",
        message: `A の黒丸では線が曲がり、出た線は 2 マスまっすぐ進みます。${why}`.replace(/。$/, ""),
      };
    }
  },
};

/** The links of a leg leaving the black pearl through the side: its own and the next one straight on. */
function legOf(problem: MasyuProblem, cell: number, side: number): number[] {
  const { grid } = problem;
  const own = linkAt(grid, cell, side);
  const next = stepFrom(grid, cell, side);
  return (next < 0 ? [own] : [own, linkAt(grid, next, side)]).filter((e) => e >= 0);
}

const threeWhites: MasyuTechnique = {
  id: "masyu.three-whites",
  name: "白丸が 3 つ並ぶ",
  kind: "pattern",
  lookFor: "白丸が縦か横に 3 つ以上並んでいるところを探してみましょう。",
  description:
    "白丸が 3 つ以上まっすぐ並んでいると、並びに沿って線を通すことはできません。真ん中の白丸の前後がどちらもまっすぐになってしまうからです。どの白丸も、並びと直角の向きに線が通ります。",
  example: () => masyuExample([".....", ".....", ".ooo.", ".....", "....."], [], ["top", "bottom", "left", "right"]),
  source: { title: "ニコリ「ましゅ」の解き方", url: "https://www.nikoli.co.jp/ja/puzzles/masyu/" },
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    for (const axis of AXES) {
      const along = axis.sides[1];
      for (let c = 0; c < grid.cellCount; c++) {
        if (problem.pearls[c] !== WHITE) continue;
        const before = stepFrom(grid, c, axis.sides[0]);
        if (before >= 0 && problem.pearls[before] === WHITE) continue;
        const run = [c];
        for (let n = stepFrom(grid, c, along); n >= 0 && problem.pearls[n] === WHITE; n = stepFrom(grid, n, along)) run.push(n);
        if (run.length < 3) continue;
        const across = axis.side === UP ? [LEFT, RIGHT] : [UP, DOWN];
        const changes = [
          ...setAll(run.flatMap((x) => undecidedSides(problem, state, x, across)), LINE),
          ...setAll(run.flatMap((x) => undecidedSides(problem, state, x, axis.sides)), CROSS),
        ];
        if (changes.length === 0) continue;
        const crossName = axis.name === "上下" ? "左右" : "上下";
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(run, "focus"), "枠で囲んだ白丸の並びを見てみましょう。"),
          reasons: labeled("A", cellHighlights(run, "reason")),
          changes,
          guide: `${axis.name}に並んだ白丸 A を、並びに沿って線が通れるか考えて、? がどうなるか考えてみましょう`,
          message: `${axis.name}に並んだ白丸 A に並びに沿って線を通すと、真ん中の白丸の前後がどちらもまっすぐになってしまいます。どの白丸にも${crossName}に線が通ります`,
        };
      }
    }
  },
};

const twoBlacks: MasyuTechnique = {
  id: "masyu.two-blacks",
  name: "黒丸が隣り合う",
  kind: "pattern",
  lookFor: "黒丸が縦か横に隣り合っているところを探してみましょう。",
  description:
    "黒丸から出た線は隣のマスでまっすぐ進むので、隣の黒丸へ向かって線を出すと、その黒丸を曲がらずに通ってしまいます。隣り合う黒丸からは、互いに反対の向きへ 2 マスずつ線が出ます。",
  example: () => masyuExample([".....", ".....", "..**.", ".....", ".....", "....."], [], ["top", "bottom", "left", "right"]),
  source: { title: "ニコリ「ましゅ」の解き方", url: "https://www.nikoli.co.jp/ja/puzzles/masyu/" },
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (problem.pearls[c] !== BLACK) continue;
      for (const s of [DOWN, RIGHT]) {
        const n = stepFrom(grid, c, s);
        if (n < 0 || problem.pearls[n] !== BLACK) continue;
        const o = OPPOSITE[s];
        const between = linkAt(grid, c, s);
        const lines = [...legOf(problem, c, o), ...legOf(problem, n, s)];
        const changes = [...setAll(lines.filter((e) => state.edges[e] === UNKNOWN), LINE), ...setAll([between].filter((e) => state.edges[e] === UNKNOWN), CROSS)];
        if (changes.length === 0) continue;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights([c, n], "focus"), "枠で囲んだ 2 つの黒丸を見てみましょう。"),
          reasons: labeled("A", cellHighlights([c, n], "reason")),
          changes,
          guide: "隣り合う黒丸 A から、互いの方へ線を出せるか考えて、? がどうなるか考えてみましょう",
          message: "A の黒丸の一方から他方へ線を出すと、出た線が隣の黒丸を曲がらずに通ってしまいます。どちらの黒丸からも、互いに反対の向きへ 2 マス線が出ます",
        };
      }
    }
  },
};

export const masyuTechniques: MasyuTechnique[] = [fullCell, deadEnd, whitePearl, noSmallLoop, whiteTurn, blackPearl, threeWhites, twoBlacks];
