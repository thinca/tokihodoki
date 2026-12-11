import type { Change, Technique } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { BORDER, OPEN, UNKNOWN, allRects, clueCells, common, edgesOf, rectsOf, type Rect, type ShikakuProblem } from "./model.ts";

type ShikakuTechnique = Technique<ShikakuProblem>;

/**
 * The edges the rectangles of a clue decide: none between cells they all cover, and a border
 * between such a cell and one none of them covers.
 */
function consequences(problem: ShikakuProblem, state: { edges: number[] }, rects: Rect[]): Change[] {
  const { grid } = problem;
  const sure = new Set(common(rects));
  const reach = new Set(rects.flatMap((r) => r.cells));
  const changes: Change[] = [];
  for (let e = 0; e < grid.edgeCount; e++) {
    const cells = grid.edgeCells[e];
    if (cells.length !== 2 || state.edges[e] !== UNKNOWN) continue;
    const [a, b] = cells;
    if (sure.has(a) && sure.has(b)) changes.push({ layer: "edges", index: e, value: OPEN });
    else if ((sure.has(a) && !reach.has(b)) || (sure.has(b) && !reach.has(a))) changes.push({ layer: "edges", index: e, value: BORDER });
  }
  return changes;
}

const DECIDED = "? のうち、長方形の中の辺には境界線が引けず、長方形のまわりの辺には境界線が引かれます";

const singleRect: ShikakuTechnique = {
  id: "shikaku.single-rect",
  name: "長方形が 1 通り",
  kind: "rule",
  lookFor: "長方形の作り方が 1 通りしかない数字を探してみましょう。1 や、盤面の隅や境界線に囲まれた数字がねらい目です。",
  description: "数字を含んで、数字と同じ数のマスになる長方形を考えます。作り方が 1 通りしかなければ、その長方形のまわりに境界線を引きます。",
  difficulty: 1,
  *find(problem, state) {
    for (const k of clueCells(problem)) {
      const rects = rectsOf(problem, state, k);
      if (rects.length !== 1) continue;
      const changes = consequences(problem, state, rects);
      if (changes.length === 0) continue;
      const size = problem.clues[k];
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([k], "focus"), "枠で囲んだ数字を含む長方形の作り方を考えてみましょう。"),
        reasons: labeled("A", cellHighlights([k], "reason")),
        changes,
        guide: `A の ${size} を含んで ${size} マスになる長方形の作り方を数えて、? がどうなるか考えてみましょう`,
        message: `A の ${size} を含んで ${size} マスになる長方形の作り方は 1 通りしかありません。${DECIDED}`,
      };
    }
  },
};

const sharedCells: ShikakuTechnique = {
  id: "shikaku.shared-cells",
  name: "どの作り方でも重なるマス",
  kind: "rule",
  lookFor: "長方形の作り方が少ない数字を探して、どの作り方でも含まれるマスを見てみましょう。",
  description:
    "数字の長方形の作り方が何通りかあっても、どの作り方でも含まれるマスはその数字の長方形に入ります。" +
    "そうしたマスどうしの間には境界線を引けず、どの作り方でも届かないマスとの間には境界線を引きます。",
  difficulty: 2,
  *find(problem, state) {
    for (const k of clueCells(problem)) {
      const rects = rectsOf(problem, state, k);
      if (rects.length < 2) continue;
      const changes = consequences(problem, state, rects);
      if (changes.length === 0) continue;
      const size = problem.clues[k];
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([k], "focus"), "枠で囲んだ数字を含む長方形の作り方を比べてみましょう。"),
        reasons: [...labeled("A", cellHighlights([k], "reason")), ...labeled("B", cellHighlights(common(rects), "reason"))],
        changes,
        guide: `A の ${size} を含んで ${size} マスになる長方形の作り方を比べて、どれでも含まれるマス B から ? がどうなるか考えてみましょう`,
        message: `A の ${size} を含んで ${size} マスになる長方形の作り方は ${rects.length} 通りありますが、どれでも B のマスを含みます。${DECIDED.replace("長方形の中の辺", "B のマスどうしの間").replace("長方形のまわりの辺", "B とどの作り方でも届かないマスの間")}`,
      };
    }
  },
};

const claimedCells: ShikakuTechnique = {
  id: "shikaku.claimed-cells",
  name: "ほかの数字との取り合い",
  kind: "rule",
  lookFor: "近くの数字どうしで、どちらの長方形に入るかが決まっているマスを探してみましょう。",
  description:
    "ある数字の長方形がどの作り方でも含むマスは、ほかの数字の長方形には入れません。" +
    "また、1 つの数字の長方形しか届かないマスは、その数字の長方形に入ります。" +
    "こうして数字どうしでマスを取り合うと、長方形の作り方が絞られます。",
  difficulty: 3,
  *find(problem, state) {
    const narrowed = allRects(problem, state);
    for (const k of clueCells(problem)) {
      const rects = narrowed.get(k)!;
      const all = rectsOf(problem, state, k);
      if (rects.length === 0 || rects.length === all.length) continue;
      const changes = consequences(problem, state, rects);
      if (changes.length === 0) continue;
      const size = problem.clues[k];
      const kept = rects.length === 1 ? "1 通りに絞られます" : `${rects.length} 通りに絞られ、どれでも B のマスを含みます`;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([k], "focus"), "枠で囲んだ数字の長方形が、まわりの数字とどうマスを取り合うか考えてみましょう。"),
        reasons: [...labeled("A", cellHighlights([k], "reason")), ...(rects.length === 1 ? [] : labeled("B", cellHighlights(common(rects), "reason")))],
        changes,
        guide: `A の ${size} を含む長方形の作り方から、ほかの数字の長方形と重なるものや、A の長方形にしか入れないマスを含まないものを除いて、? がどうなるか考えてみましょう`,
        message:
          `A の ${size} を含む長方形の作り方は ${all.length} 通りですが、ほかの数字の長方形に入るマスと重なるものや、A の長方形にしか入れないマスを含まないものを除くと、${kept}。` +
          (rects.length === 1 ? DECIDED : DECIDED.replace("長方形の中の辺", "B のマスどうしの間").replace("長方形のまわりの辺", "B とどの作り方でも届かないマスの間")),
      };
    }
  },
};

const ownersApart: ShikakuTechnique = {
  id: "shikaku.owners-apart",
  name: "入る長方形が違うマスの境目",
  kind: "rule",
  lookFor: "入る長方形の決まったマスが、別の数字の長方形に入るマスと隣り合っているところを探してみましょう。",
  description: "違う数字の長方形に入ることが決まった 2 つのマスが隣り合っていれば、その間には境界線を引きます。",
  difficulty: 3,
  *find(problem, state) {
    const { grid } = problem;
    const owner = new Map<number, number>();
    for (const [k, rects] of allRects(problem, state)) for (const x of common(rects)) owner.set(x, k);
    for (let e = 0; e < grid.edgeCount; e++) {
      const cells = grid.edgeCells[e];
      if (cells.length !== 2 || state.edges[e] !== UNKNOWN) continue;
      const [a, b] = cells.map((c) => owner.get(c));
      if (a === undefined || b === undefined || a === b) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(cells, "focus"), "枠で囲んだ 2 マスが、それぞれどの数字の長方形に入るか考えてみましょう。"),
        reasons: [...labeled("A", cellHighlights([a], "reason")), ...labeled("B", cellHighlights([b], "reason"))],
        changes: [{ layer: "edges", index: e, value: BORDER }],
        guide: "? の両側のマスが、A と B のどちらの数字の長方形に入るか考えてみましょう",
        message: "? の両側のマスは、片方が A の数字の長方形に、もう片方が B の数字の長方形に入ることが決まっているので、間には境界線が引かれます",
      };
    }
  },
};

const coveringRects: ShikakuTechnique = {
  id: "shikaku.covering-rects",
  name: "マスを含められる長方形",
  kind: "rule",
  lookFor: "数字から離れたマスで、そのマスを含められる長方形が限られているところを探してみましょう。",
  description:
    "どのマスもどれかの数字の長方形に入ります。あるマスを含められる長方形をすべて挙げて、" +
    "どれでも長方形の中になる辺には境界線を引けず、どれでも長方形のまわりになる辺には境界線を引きます。",
  difficulty: 3,
  *find(problem, state) {
    const { grid } = problem;
    const rects = new Map(clueCells(problem).map((k) => [k, rectsOf(problem, state, k)]));
    for (let x = 0; x < grid.cellCount; x++) {
      if (problem.clues[x] !== -1) continue;
      const covering = [...rects].flatMap(([k, list]) => list.filter((r) => r.cells.includes(x)).map((rect) => ({ k, rect })));
      if (covering.length === 0) continue;
      const sides = covering.map(({ rect }) => edgesOf(grid, rect));
      const pending = (e: number) => state.edges[e] === UNKNOWN;
      const open = sides[0].inside.filter((e) => pending(e) && sides.every((s) => s.inside.includes(e)));
      const border = sides[0].boundary.filter((e) => pending(e) && sides.every((s) => s.boundary.includes(e)));
      if (open.length + border.length === 0) continue;
      const clues = [...new Set(covering.map((c) => c.k))];
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([x], "focus"), "枠で囲んだマスを含められる長方形を考えてみましょう。"),
        reasons: [...labeled("A", cellHighlights([x], "reason")), ...labeled("B", cellHighlights(clues, "reason"))],
        changes: [...open.map((e): Change => ({ layer: "edges", index: e, value: OPEN })), ...border.map((e): Change => ({ layer: "edges", index: e, value: BORDER }))],
        guide: "A のマスは B のどれかの数字の長方形に入ります。A を含められる長方形をすべて挙げて、? がどうなるか比べてみましょう",
        message: `A のマスを含められるのは B の数字の長方形だけで、その作り方は ${covering.length} 通りです。どの作り方でも、${
          open.length > 0 && border.length > 0 ? "? のうち長方形の中になる辺には境界線が引けず、まわりになる辺には境界線が引かれます" : open.length > 0 ? "? は長方形の中になるので、境界線が引けません" : "? は長方形のまわりになるので、境界線が引かれます"
        }`,
      };
    }
  },
};

export const shikakuTechniques: ShikakuTechnique[] = [singleRect, sharedCells, coveringRects, claimedCells, ownersApart];
