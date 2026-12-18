import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { CROSS, LINE, UNKNOWN, isLink, linkAt, stepFrom } from "../center-lines.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { SIDES, numberOf, openSide, strandsOf, type NumberlinkProblem } from "./model.ts";

type NumberlinkTechnique = Technique<NumberlinkProblem>;

/** An example board from rows of cells, "." for none or a number, with lines between cells given as [row, column]. */
export function numberlinkExample(rows: string[][], open: Side[], lines: [[number, number], [number, number]][] = []): TechniqueExample<NumberlinkProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const numbers = rows.flat().map((s) => (s === "." ? -1 : Number(s)));
  const state: BoardState = { cells: new Array(grid.cellCount).fill(0), edges: Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) ? UNKNOWN : CROSS)), notes: [] };
  for (const [a, b] of lines) state.edges[grid.edgeBetween(grid.cell(...a), grid.cell(...b))] = LINE;
  return { problem: { grid, numbers }, state, open };
}

function setEdges(edges: Iterable<number>, value: number): Change[] {
  return [...new Set(edges)].map((index) => ({ layer: "edges", index, value }));
}

function edgeHighlights(edges: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...edges].map((index) => ({ kind: "edge", index, role }));
}

function undecided(problem: NumberlinkProblem, state: BoardState, cell: number): number[] {
  return SIDES.map((s) => linkAt(problem.grid, cell, s)).filter((e) => e >= 0 && state.edges[e] === UNKNOWN);
}

const fullCell: NumberlinkTechnique = {
  id: "numberlink.full-cell",
  name: "線の本数が足りたマス",
  kind: "rule",
  lookFor: "線の本数がもう足りているのに、まだ × の付いていない向きがあるマスを探してみましょう。",
  description: "数字のマスからは線が 1 本、数字のないマスには線が 0 本か 2 本です。もう足りているマスのほかの向きには線を引けません。",
  difficulty: 1,
  mergesAfterMove: true,
  madeAtOnce: true,
  *find(problem, state) {
    const { degree } = strandsOf(problem, state);
    for (let c = 0; c < problem.grid.cellCount; c++) {
      const numbered = problem.numbers[c] !== -1;
      if (degree[c] !== (numbered ? 1 : 2)) continue;
      const rest = undecided(problem, state, c);
      if (rest.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスの線の本数を見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setEdges(rest, CROSS),
        guide: "A の線の本数を数えて、? に線を引けるか考えてみましょう",
        message: numbered ? "A の数字からはもう線が 1 本出ているので、? には線を引けません" : "A にはもう線が 2 本通っているので、? に線を引くと枝分かれしてしまいます",
      };
    }
  },
};

const oneWay: NumberlinkTechnique = {
  id: "numberlink.one-way",
  name: "進める向きが 1 つ",
  kind: "rule",
  lookFor: "線の端や、線のまだ出ていない数字で、進める向きが 1 つしかないものを探してみましょう。",
  description: "線は途切れず、数字からは必ず線が出ます。線の端や線のまだ出ていない数字から進める向きが 1 つしかなければ、そこへ線を延ばします。",
  difficulty: 1,
  mergesAfterMove: true,
  *find(problem, state) {
    const data = strandsOf(problem, state);
    for (const strand of data.strands) {
      if (strand.numbered.length === 2) continue;
      for (const end of strand.ends) {
        const open = SIDES.filter((s) => openSide(problem, state, end, s, data));
        if (open.length !== 1) continue;
        const e = linkAt(problem.grid, end, open[0]);
        const numbered = problem.numbers[end] !== -1;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights([end], "focus"), "枠で囲んだマスから、線が進める向きを数えてみましょう。"),
          reasons: labeled("A", cellHighlights([end], "reason")),
          changes: setEdges([e], LINE),
          guide: `${numbered ? "数字 A" : "線の端 A"} から進める向きを数えて、? がどうなるか考えてみましょう`,
          message: numbered ? "A の数字から線を出せる向きは ? しかありません" : "線は途切れないので、A から先へ延ばさなければなりません。進める向きは ? しか残っていません",
        };
      }
    }
  },
};

const unused: NumberlinkTechnique = {
  id: "numberlink.unused",
  name: "線が通れないマス",
  kind: "rule",
  lookFor: "線を出し入れできる向きが 1 つ以下しかない、数字のないマスを探してみましょう。",
  description: "数字のないマスを通る線は、2 方向へ出ていきます。出し入れできる向きが 1 つ以下しかないマスには線が通れないので、そのマスへの線は引けません。",
  difficulty: 1,
  *find(problem, state) {
    const data = strandsOf(problem, state);
    for (let c = 0; c < problem.grid.cellCount; c++) {
      if (problem.numbers[c] !== -1 || data.degree[c] !== 0) continue;
      const rest = undecided(problem, state, c);
      if (rest.length === 0) continue;
      const open = SIDES.filter((s) => openSide(problem, state, c, s, data)).length;
      if (open >= 2) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスに、線を出し入れできる向きを数えてみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setEdges(rest, CROSS),
        guide: "A に線を通すとき、出し入れできる向きがいくつあるか考えて、? がどうなるか考えてみましょう",
        message: "A には線を出し入れできる向きが 1 つ以下しかないので、線が通れません。? には線を引けません",
      };
    }
  },
};

const differentNumbers: NumberlinkTechnique = {
  id: "numberlink.different-numbers",
  name: "違う数字をつながない",
  kind: "rule",
  lookFor: "違う数字につながる線の端どうしが隣り合っているところを探してみましょう。",
  description: "線は同じ数字どうしを結びます。違う数字につながる線の端どうしをつなぐと、違う数字が結ばれてしまうので、つなげません。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    const data = strandsOf(problem, state);
    const done = new Set<number>();
    for (const strand of data.strands) {
      const value = numberOf(problem, strand);
      if (value === null || value < 0 || strand.numbered.length === 2) continue;
      for (const end of strand.ends) {
        for (const s of SIDES) {
          const e = linkAt(grid, end, s);
          if (e < 0 || state.edges[e] !== UNKNOWN || done.has(e)) continue;
          const next = stepFrom(grid, end, s);
          const other = data.strands[data.strandOf[next]];
          if (!other || !other.ends.includes(next)) continue;
          const otherValue = numberOf(problem, other);
          if (otherValue === null || otherValue < 0 || otherValue === value) continue;
          done.add(e);
          yield {
            techniqueId: this.id,
            pointers: pointTo(this.lookFor, cellHighlights([end, next], "focus"), "枠で囲んだ 2 つの線の端が、どの数字につながっているか見てみましょう。"),
            reasons: [...labeled("A", cellHighlights(strand.numbered, "reason")), ...labeled("B", cellHighlights(other.numbered, "reason"))],
            changes: setEdges([e], CROSS),
            guide: "? でつながる 2 本の線が、それぞれ A と B のどちらの数字につながっているか考えてみましょう",
            message: "? に線を引くと、A の数字と B の数字が結ばれてしまいます",
          };
        }
      }
    }
  },
};

const noLoop: NumberlinkTechnique = {
  id: "numberlink.no-loop",
  name: "輪っかを作らない",
  kind: "rule",
  lookFor: "線の両端が隣り合っていて、つなぐと輪っかになってしまう場所を探してみましょう。",
  description: "線は数字どうしを結ぶもので、輪っかにはなりません。線の両端をつなぐと輪っかになるので、つなげません。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    const data = strandsOf(problem, state);
    for (const strand of data.strands) {
      if (strand.ends.length !== 2 || strand.numbered.length > 0) continue;
      const [a, b] = strand.ends;
      const e = grid.edgeBetween(a, b);
      if (e < 0 || state.edges[e] !== UNKNOWN) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(strand.cells, "focus"), "枠で囲んだ線の両端を見てみましょう。"),
        reasons: labeled("A", edgeHighlights(strand.links, "reason")),
        changes: setEdges([e], CROSS),
        guide: "A の線の両端をつなぐ ? に線を引くとどうなるか考えてみましょう",
        message: "? に線を引くと、A の線が数字につながらない輪っかになってしまいます",
      };
    }
  },
};

export const numberlinkTechniques: NumberlinkTechnique[] = [fullCell, oneWay, unused, differentNumbers, noLoop];
