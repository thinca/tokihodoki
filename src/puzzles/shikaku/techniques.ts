import { withoutEvidentMarks } from "../../core/evident-marks.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import type { BoardState, Deduction, Highlight, Technique } from "../../core/types.ts";
import { ShikakuEngine } from "../../native/tokihodoki_engine.js";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { OPEN, engineOf, insideFinished, type ShikakuProblem } from "./model.ts";

type ShikakuTechnique = Technique<ShikakuProblem>;

/** A technique whose deductions wasm/src/shikaku.rs finds. */
function compiled(
  technique: Omit<ShikakuTechnique, "find">,
  explain: (problem: ShikakuProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): ShikakuTechnique {
  return compiledTechnique(engineOf, () => ShikakuEngine.techniqueIds(), technique, explain);
}

/** The clue at `cell` and the rectangle it asks for, whose size a clue shown as ? leaves open. */
function rectOfClue(problem: ShikakuProblem, cell: number): { holding: string; made: string } {
  const size = problem.clues[cell];
  return size < 0 ? { holding: "数字を含む長方形", made: "数字を含む長方形" } : { holding: ` ${size} を含む長方形`, made: ` ${size} を含んで ${size} マスになる長方形` };
}

const AROUND_RECT = "? はその長方形のまわりの辺です";
/** What the ways a rectangle is left decide by the cells all of them hold: B, or the clue `A` alone where they share no other. */
function byShared(shared: number[], ways: number): { reasons: Highlight[]; lead: string; told: string } {
  const [any, each] = ways === 2 ? ["どちら", "どちらの"] : ["どれ", "どの"];
  return shared.length === 1
    ? { reasons: [], lead: `${each}作り方でも届かない隣のマスを探し、`, told: `${any}も ? の先のマスには届きません` }
    : {
        reasons: labeled("B", cellHighlights(shared, "reason")),
        lead: `${any}でも含まれるマス B から `,
        told: `${any}でも B のマスを含みます。? のうち、B のマスどうしの間には境界線が引けず、B と${each}作り方でも届かないマスの間には境界線が引かれます`,
      };
}

const singleRect = compiled(
  {
    id: "shikaku.single-rect",
    name: "長方形が 1 通り",
    kind: "rule",
    lookFor: "長方形の作り方が 1 通りしかない数字を探してみましょう。1 や、盤面の隅や境界線に囲まれた数字がねらい目です。",
    description: "数字を含んで、数字と同じ数のマスになる長方形を考えます。作り方が 1 通りしかなければ、その長方形のまわりに境界線を引きます。",
    difficulty: 1,
  },
  (problem, { facts: [[k]] }, lookFor) => {
    const { made } = rectOfClue(problem, k);
    return {
      pointers: pointTo(lookFor, cellHighlights([k], "focus"), "枠で囲んだ数字を含む長方形の作り方を考えてみましょう。"),
      reasons: labeled("A", cellHighlights([k], "reason")),
      guide: `A の${made}の作り方を数えて、? がどうなるか考えてみましょう`,
      message: `A の${made}の作り方は 1 通りしかありません。${AROUND_RECT}`,
    };
  },
);

const sharedCells = compiled(
  {
    id: "shikaku.shared-cells",
    name: "どの作り方でも重なるマス",
    kind: "rule",
    lookFor: "長方形の作り方が少ない数字を探して、どの作り方でも含まれるマスを見てみましょう。",
    description:
      "数字の長方形の作り方が何通りかあっても、どの作り方でも含まれるマスはその数字の長方形に入ります。" +
      "そうしたマスどうしの間には境界線を引けず、どの作り方でも届かないマスとの間には境界線を引きます。",
    difficulty: 2,
  },
  (problem, { facts: [[k, ways], shared] }, lookFor) => {
    const { made } = rectOfClue(problem, k);
    const { reasons, lead, told } = byShared(shared, ways);
    return {
      pointers: pointTo(lookFor, cellHighlights([k], "focus"), "枠で囲んだ数字を含む長方形の作り方を比べてみましょう。"),
      reasons: [...labeled("A", cellHighlights([k], "reason")), ...reasons],
      guide: `A の${made}の作り方を比べて、${lead}? がどうなるか考えてみましょう`,
      message: `A の${made}の作り方は ${ways} 通りありますが、${told}`,
    };
  },
);

const coveringRects = compiled(
  {
    id: "shikaku.covering-rects",
    name: "マスを含められる長方形",
    kind: "rule",
    lookFor: "数字から離れたマスで、そのマスを含められる長方形が限られているところを探してみましょう。",
    description:
      "どのマスもどれかの数字の長方形に入ります。あるマスを含められる長方形をすべて挙げて、" +
      "どれでも長方形の中になる辺には境界線を引けず、どれでも長方形のまわりになる辺には境界線を引きます。",
    difficulty: 3,
  },
  (problem, { facts: [[x, count], clues], changes: found }, lookFor, state) => {
    const changes = withoutEvidentMarks({ evidentMarks: insideFinished }, problem, state, found);
    const open = changes.some((ch) => ch.value === OPEN);
    const border = changes.some((ch) => ch.value !== OPEN);
    const ofClue = clues.length === 1 ? "の" : clues.length === 2 ? "のどちらかの" : "のどれかの";
    const whichever = count === 1 ? "" : `${count === 2 ? "どちらの" : "どの"}作り方でも、`;
    return {
      pointers: pointTo(lookFor, cellHighlights([x], "focus"), "枠で囲んだマスを含められる長方形を考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights([x], "reason")), ...labeled("B", cellHighlights(clues, "reason"))],
      guide: `A のマスは B ${ofClue}数字の長方形に入ります。A を含められる長方形をすべて挙げて、? がどうなるか比べてみましょう`,
      message: `A のマスを含められるのは B の数字の長方形だけで、その作り方は ${count} 通りです。${whichever}${
        open && border ? "? のうち長方形の中になる辺には境界線が引けず、まわりになる辺には境界線が引かれます" : open ? "? は長方形の中になるので、境界線が引けません" : "? は長方形のまわりになるので、境界線が引かれます"
      }`,
    };
  },
);

const claimedCells = compiled(
  {
    id: "shikaku.claimed-cells",
    name: "ほかの数字との取り合い",
    kind: "rule",
    lookFor: "近くの数字どうしで、どちらの長方形に入るかが決まっているマスを探してみましょう。",
    description:
      "ある数字の長方形がどの作り方でも含むマスは、ほかの数字の長方形には入れません。" +
      "また、1 つの数字の長方形しか届かないマスは、その数字の長方形に入ります。" +
      "こうして数字どうしでマスを取り合うと、長方形の作り方が絞られます。",
    difficulty: 3,
  },
  (problem, { facts: [[k, all, kept], shared] }, lookFor) => {
    const { holding } = rectOfClue(problem, k);
    const { reasons, lead, told } = kept === 1 ? { reasons: [], lead: "", told: `1 通りに絞られます。${AROUND_RECT}` } : byShared(shared, kept);
    return {
      pointers: pointTo(lookFor, cellHighlights([k], "focus"), "枠で囲んだ数字の長方形が、まわりの数字とどうマスを取り合うか考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights([k], "reason")), ...reasons],
      guide: `A の${holding}の作り方から、ほかの数字の長方形と重なるものや、A の長方形にしか入れないマスを含まないものを除いて、${lead}? がどうなるか考えてみましょう`,
      message:
        `A の${holding}の作り方は ${all} 通りですが、ほかの数字の長方形に入るマスと重なるものや、A の長方形にしか入れないマスを含まないものを除くと、` +
        `${kept === 1 ? "" : `${kept} 通りに絞られ、`}${told}`,
    };
  },
);

const ownersApart = compiled(
  {
    id: "shikaku.owners-apart",
    name: "入る長方形が違うマスの境目",
    kind: "rule",
    lookFor: "入る長方形の決まったマスが、別の数字の長方形に入るマスと隣り合っているところを探してみましょう。",
    description: "違う数字の長方形に入ることが決まった 2 つのマスが隣り合っていれば、その間には境界線を引きます。",
    difficulty: 3,
  },
  (problem, { facts: [[a, b]], changes: [border] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(problem.grid.edgeCells[border.index], "focus"), "枠で囲んだ 2 マスが、それぞれどの数字の長方形に入るか考えてみましょう。"),
    reasons: [...labeled("A", cellHighlights([a], "reason")), ...labeled("B", cellHighlights([b], "reason"))],
    guide: "? の両側のマスが、A と B のどちらの数字の長方形に入るか考えてみましょう",
    message: "? の両側のマスは、片方が A の数字の長方形に、もう片方が B の数字の長方形に入ることが決まっているので、間には境界線が引かれます",
  }),
);

export const shikakuTechniques: ShikakuTechnique[] = [singleRect, sharedCells, coveringRects, claimedCells, ownersApart];
