import { Grid } from "../../core/grid.ts";
import { lettersAsRead } from "../../core/hint-presenter.ts";
import { boardOf, compiledTechnique, type RawDeduction } from "../../core/native.ts";
import { EvolminoEngine } from "../../native/tokihodoki_engine.js";
import type { BoardState, Contradiction, ContradictionCase, Deduction, Highlight, Side, Slide, SlideStop, Technique, TechniqueExample } from "../../core/types.ts";
import { FEW_WAYS, cellHighlights, labeled, letter, listed, pointTo, slideStops } from "../common.ts";
import { EMPTY, SQUARE, UNKNOWN, createEvolminoProblem, engineOf, type EvolminoProblem } from "./model.ts";

type EvolminoTechnique = Technique<EvolminoProblem>;

/**
 * An example board from rows of cells ("." open, "#" shaded, "S" a square given, "o" a square
 * placed, "x" marked empty) and arrows given as the cells they pass, as [row, column], from the start.
 */
export function evolminoExample(rows: string[], arrows: [number, number][][], open: Side[]): TechniqueExample<EvolminoProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const chars = rows.flatMap((row) => [...row]);
  const problem = createEvolminoProblem(
    grid,
    chars.map((ch) => ch === "#"),
    chars.map((ch) => ch === "S"),
    arrows.map((cells) => cells.map(([r, c]) => grid.cell(r, c))),
  );
  const state: BoardState = {
    cells: chars.map((ch) => (ch === "#" || ch === "x" ? EMPTY : ch === "S" || ch === "o" ? SQUARE : UNKNOWN)),
    edges: [],
    notes: [],
  };
  return { problem, state, open };
}

type Explained = Omit<Deduction, "techniqueId" | "changes">;

/**
 * Lettered as a step of an assumption is read, what introduces its cases, the cases and then its message,
 * so that a hint letters the places as that step does; the guide read before them lists its letters.
 */
function lettered(told: Explained): Explained {
  const cases = told.reasonCases;
  const intro = told.reasonCasesIntro;
  const lead = told.reasonCasesLead;
  // The slides come last, though shown before the message: they name no place it does not, and the letters stay as they are without them.
  const read = [...(intro === undefined ? [] : [intro]), ...(lead === undefined ? [] : [lead]), ...(cases ?? []).map((c) => c.message), ...(told.afterCases === undefined ? [] : [told.afterCases]), told.message, told.guide, ...(told.slides ?? []).map((slide) => slide.message)];
  const { retell, relabel } = lettersAsRead(read, [...told.reasons, ...(told.fills ?? []), ...(cases ?? []).flatMap((c) => c.highlights)], true);
  return {
    ...told,
    guide: retell(told.guide),
    message: retell(told.message),
    reasons: relabel(told.reasons),
    ...(told.fills ? { fills: relabel(told.fills) } : {}),
    ...(cases ? { reasonCases: cases.map((c) => ({ ...c, message: retell(c.message), highlights: relabel(c.highlights) })) } : {}),
    ...(intro === undefined ? {} : { reasonCasesIntro: retell(intro) }),
    ...(lead === undefined ? {} : { reasonCasesLead: retell(lead) }),
    ...(told.afterCases === undefined ? {} : { afterCases: retell(told.afterCases) }),
    ...(told.slides ? { slides: told.slides.map((slide) => ({ ...slide, message: retell(slide.message) })) } : {}),
  };
}

/** A technique whose deductions wasm/src/evolmino.rs finds. */
function compiled(technique: Omit<EvolminoTechnique, "find">, explain: (problem: EvolminoProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Explained): EvolminoTechnique {
  return compiledTechnique(engineOf, () => EvolminoEngine.techniqueIds(), technique, (...found) => lettered(explain(...found)));
}

/**
 * Such a technique that tells some of the blocks it makes apart from the others, by how far they
 * are to join, by what they would be one block with or by a shape slid over a room, when `apart`:
 * `sorted` tells whether it did. What it then tells differs from board to board where the reasoning does not, so that its
 * deductions are alike by what they tell without.
 */
function compiledApart(
  technique: Omit<EvolminoTechnique, "find">,
  explain: (problem: EvolminoProblem, raw: RawDeduction, lookFor: string, state: BoardState, apart: boolean) => { told: Explained; sorted: boolean },
): EvolminoTechnique {
  return compiledTechnique(engineOf, () => EvolminoEngine.techniqueIds(), technique, (...found) => {
    const { told, sorted } = explain(...found, true);
    return sorted ? { ...lettered(told), alike: lettered(explain(...found, false).told).message } : lettered(told);
  });
}

const cellsOfChanges = (raw: RawDeduction) => raw.changes.map((ch) => ch.index);

function maxOf(sizes: Uint8Array): number {
  for (let s = sizes.length - 1; s >= 0; s--) if (sizes[s]) return s;
  return -Infinity;
}

/** The sizes a block may have, from the list the facts give. */
function sizesOf(list: readonly number[]): Uint8Array {
  const sizes = new Uint8Array((list.at(-1) ?? 0) + 2);
  for (const s of list) sizes[s] = 1;
  return sizes;
}

/** Why two candidates cannot be blocks one right after the other, numbered as the facts tell it. */
type Mismatch = "touch" | "size" | "shape";
const MISMATCHES: Mismatch[] = ["touch", "size", "shape"];

/** What is known of the block an arrow cell holds, or would hold were it a square. */
interface Candidate {
  cell: number;
  /** Whether the square is on the board. */
  placed: boolean;
  core: number[];
  /** Per size, whether the block may have that many cells. */
  sizes: Uint8Array;
}

interface Partner {
  candidate: Candidate;
  /** Whether it comes after the candidate it is told of. */
  after: boolean;
  reason: Mismatch;
  /** Whether it has to be told that it and the candidate it is told of keep off each other. */
  keepsOff: boolean;
}

/** The partners the facts tell, two rows each, as `partner_rows` there. */
function partnersOf(rows: number[][]): Partner[] {
  const partners: Partner[] = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const [placed, after, reason, cell, keepsOff, ...core] = rows[i];
    partners.push({ candidate: { cell, placed: placed === 1, core, sizes: sizesOf(rows[i + 1]) }, after: after === 1, reason: MISMATCHES[reason], keepsOff: keepsOff === 1 });
  }
  return partners;
}

const oneAnchor = compiled(
  {
    id: "evolmino.one-anchor",
    name: "矢印のマスは 1 ブロックに 1 つ",
    kind: "rule",
    lookFor: "矢印のマスを含むブロックのまわりで、□ を置くと矢印のマスがもう 1 つつながってしまうマスを探してみましょう。",
    description:
      "1 つのブロックが含む矢印のマスはちょうど 1 つです。矢印のマスを含むブロックの隣にある矢印のマスや、矢印のマスを含む 2 つのブロックの間のマスに □ を置くと、1 つのブロックに矢印のマスが 2 つ入ってしまうので、□ は置けません。",
    difficulty: 1,
    mergesAfterMove: true,
    madeAtOnce: true,
  },
  // Both kinds are told in the same words, as those following one move make one hint.
  (_problem, { facts: [anchored] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(anchored, "focus"), "枠で囲んだブロックのまわりで、□ を置くとほかの矢印のマスとつながるマスを探してみましょう。"),
    reasons: labeled("A", cellHighlights(anchored, "reason")),
    guide: "矢印のマスを含むブロック A の隣の ? に □ を置くと、A に矢印のマスがもう 1 つつながらないか考えてみましょう",
    message: "? に □ を置くと、矢印のマスを含むブロック A に矢印のマスがもう 1 つつながって、1 つのブロックに矢印のマスが 2 つ入ってしまいます",
  }),
);

const unreachable = compiled(
  {
    id: "evolmino.unreachable",
    principles: ["evolmino.out-of-reach"],
    name: "矢印に届かないマス",
    kind: "rule",
    lookFor: "□ を置いても、そのブロックがどの矢印のマスにも届かないマスを探してみましょう。",
    description:
      "どのブロックも矢印のマスをちょうど 1 つ含みます。ブロックは □ を置けるマスを通って広がりますが、ほかの矢印のマスを通ったり、矢印のマスを含むほかのブロックに触れたりはできません。" +
      "そうやってどの矢印のマスからも届かないマスに □ を置くと、そのブロックは矢印の上に乗れないので、□ は置けません。",
    difficulty: 2,
  },
  (_problem, raw, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cellsOfChanges(raw), "focus"), "枠で囲んだマスから、□ を置けるマスを通って矢印のマスまで行けるか見てみましょう。"),
    reasons: [],
    guide: "? を含むブロックが、ほかの矢印のマスやブロックにぶつからずに矢印のマスまで広がれるか考えてみましょう",
    message: "? を含むブロックは、ほかの矢印のマスを通るか、矢印のマスを含むほかのブロックに触れなければ、どの矢印のマスにも届きません",
  }),
);

const onlyAnchor = compiled(
  {
    id: "evolmino.only-anchor",
    principles: ["evolmino.fitting-anchor"],
    name: "届く矢印のマスが 1 つ",
    kind: "rule",
    lookFor: "まだ矢印のマスを含まないブロックで、届く矢印のマスが 1 つしかないものを探してみましょう。",
    description:
      "矢印のマスを含まないブロックは、いずれ矢印のマスを 1 つ含むまで広がります。ほかの矢印のマスやブロックにぶつからずに届く矢印のマスが 1 つしかなければ、そのマスに □ を置き、そこまでの道で必ず通るマスにも □ を置きます。",
    difficulty: 3,
  },
  (_problem, { facts: [block, [anchor]], changes }, lookFor, state) => {
    // An arrow cell still to be decided is among what is decided, so it is not named apart.
    const open = state.cells[anchor] === UNKNOWN;
    return {
      pointers: pointTo(lookFor, cellHighlights(block, "focus"), "枠で囲んだブロックが、どの矢印のマスまで広がれるか見てみましょう。"),
      reasons: [...labeled("A", cellHighlights(block, "reason")), ...(open ? [] : labeled("B", cellHighlights([anchor], "reason")))],
      guide: `まだ矢印のマスを含まないブロック A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマス${open ? "" : " B "}を見つけて、? がどうなるか考えてみましょう`,
      message: open
        ? changes.length === 1
          ? "A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマスは ? だけです"
          : "A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマスは、? の中の 1 マスだけです。A をそのマスまでつなぐには、? をすべて通るしかありません"
        : "A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマスは B だけです。A を B までつなぐには、? を通るしかありません",
    };
  },
);

const twoOnArrow = compiled(
  {
    id: "evolmino.two-on-arrow",
    principles: ["evolmino.partner"],
    name: "矢印にはブロックが 2 つ以上",
    kind: "rule",
    lookFor: "□ を置けるマスが少なくなった矢印を探してみましょう。",
    description:
      "どの矢印の上にもブロックが 2 つ以上あります。1 つのブロックは矢印のマスを 1 つしか含まないので、矢印の上には、別々のブロックになる □ が 2 つ以上必要です。" +
      "隣り合うマスや、同じ □ のかたまりに接するマスは、どちらにも □ を置くと 1 つのブロックになってしまいます。" +
      "□ を置けるマスが限られていれば、置き場所が決まります。□ を置くと、矢印の上のほかのマスがどれも同じブロックになってしまうマスには、□ を置けません。",
    difficulty: 2,
  },
  (problem, { facts: [[arrow, plain]], changes }, lookFor) => {
    const cells = problem.arrows[arrow];
    const pointers = pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ矢印で、□ を置けるマスを数えてみましょう。");
    const reasons = labeled("A", cellHighlights(cells, "reason"));
    if (changes[0].value === SQUARE) {
      return {
        pointers,
        reasons,
        guide: `A の矢印の上で、${plain ? "隣り合わないように" : "別々のブロックになるように"} □ を 2 つ置ける場所を探して、? がどうなるか考えてみましょう`,
        message: plain
          ? "A の矢印の上には、隣り合わないマスに □ を 2 つ以上置く必要があります。□ を置けるマスのうち、そのように 2 つ選ぶには ? を選ぶしかありません"
          : "A の矢印の上には、別々のブロックになる □ を 2 つ以上置く必要があります。隣り合うマスや、同じ □ のかたまりに接するマスは 1 つのブロックになるので、□ を置けるマスのうち、そのように 2 つ選ぶには ? を選ぶしかありません",
      };
    }
    return {
      pointers,
      reasons,
      guide: "? に □ を置いたとき、A の矢印の上にもう 1 つ、別のブロックになる □ を置けるか考えてみましょう",
      message: "A の矢印の上には、別々のブロックになる □ を 2 つ以上置く必要があります。? に □ を置くと、矢印の上のほかのマスは、□ を置いても ? と同じブロックになってしまいます",
    };
  },
);

const onlyExit = compiled(
  {
    id: "evolmino.only-exit",
    name: "ブロックの出口が 1 つ",
    kind: "rule",
    lookFor: "まだ矢印のマスを含まないブロックで、広げられる先が 1 か所しかないものを探してみましょう。",
    description: "矢印のマスを含まないブロックは、矢印のマスに届くまで広げなければなりません。広げられる先が 1 か所しかなければ、そこに □ を置きます。",
    difficulty: 2,
  },
  (_problem, { facts: [block] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(block, "focus"), "枠で囲んだブロックを広げられる先を見てみましょう。"),
    reasons: labeled("A", cellHighlights(block, "reason")),
    guide: "まだ矢印のマスを含まないブロック A を広げられる先を探して、? がどうなるか考えてみましょう",
    message: "A はまだ矢印のマスを含まないので、広げなければなりません。広げられる先は ? しかありません",
  }),
);

const closedNext = compiled(
  {
    id: "evolmino.closed-next",
    principles: ["evolmino.overlay"],
    name: "閉じたブロックの前後",
    kind: "pattern",
    lookFor: "矢印の上で、まわりがすべて決まって形が確定したブロックを探してみましょう。",
    description:
      "矢印の上のブロックは、1 つ前のブロックに □ を 1 つ加えた形です。形が確定したブロックがあれば、矢印でその次のブロックはその形に □ を 1 つ加えた形、その前のブロックは □ を 1 つ除いた形になります。" +
      "その形を、そのブロックの □ を含むように置ける場所を探すと、どの置き方でも同じになるマスが決まります。",
    example: () =>
      evolminoExample(
        ["x....", "ox.x.", "oxxo.", "x....", "....."],
        [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]]],
        ["right", "bottom"],
      ),
    difficulty: 3,
  },
  (_problem, { facts: [[forward, ways], closed, open] }, lookFor) => {
    const relation = forward ? "A に □ を 1 つ加えた形" : "A から □ を 1 つ除いた形";
    const order = forward ? "次" : "前";
    return {
      pointers: pointTo(lookFor, cellHighlights(closed, "focus"), `枠で囲んだブロックの形と、矢印でその${order}のブロックを見てみましょう。`),
      reasons: [...labeled("A", cellHighlights(closed, "reason")), ...labeled("B", cellHighlights(open, "reason"))],
      guide: `A の形は確定しています。矢印でその${order}のブロック B が ${relation}になるように置ける場所を探して、? がどうなるか考えてみましょう`,
      message:
        ways === 1
          ? `矢印で A の${order}のブロック B は、${relation}です。B の □ を含むようにその形を置ける場所は 1 通りだけです`
          : `矢印で A の${order}のブロック B は、${relation}です。B の □ を含むようにその形を置ける場所は ${ways} 通りあり、? は${ways === 2 ? "どちらの" : "どの"}置き方でも同じになります`,
    };
  },
);

/** How the sizes technique tells a deduction, numbered as the facts tell it. */
const SIZE_TOLD = ["after-closing", "after", "before", "before-stopped", "after-stopped"] as const;

const sizes = compiled(
  {
    id: "evolmino.sizes",
    name: "前後のブロックの大きさ",
    kind: "rule",
    lookFor: "矢印の上にある 2 つのブロックの大きさと、それぞれが広がれるマスの数を比べてみましょう。",
    description:
      "矢印の上のブロックは、先へ進むごとにちょうど 1 マスずつ大きくなるので、後にあるブロックは前にあるブロックより必ず大きくなります。間にほかのブロックがあれば、その数だけ差も大きくなります。" +
      "後のブロックが広がれるマスが少なければ、前のブロックはそれより小さいところで止まります。前のブロックがすでに大きければ、後のブロックはそれより大きくなるまで広がります。" +
      "2 つのブロックの間の矢印のマスに、もう □ を置けるところがなければ、大きさの差はちょうど決まります。",
    difficulty: 3,
  },
  (_problem, { facts: [[told, gap, exact, value, hullBefore, hullAfter, maxBefore, maxAfter], before, after, cellsBetween] }, lookFor) => {
    const exactly = exact === 1;
    const [a, b] = [before.length, after.length];
    const apart = (gap: number) =>
      gap > 1
        ? `A と B の間の矢印の上にはブロックが ${gap - 1} つあり、ほかのマスにはもう □ を置けないので、B は A よりちょうど ${gap} マスだけ大きくなります`
        : "A と B の間の矢印のマスには □ を置けないので、B は A のすぐ次のブロックで、A よりちょうど 1 マスだけ大きくなります";
    const between = (gap: number) => (gap > 1 ? `A と B の間にはブロックが ${gap - 1} つあるので、` : "");
    const grown = (name: string, hull: number, value: number) =>
      hull === value ? `${name} が広がれるのはちょうど ${value} マスなので、? をすべて使います` : `${name} がそこまで大きくなるには、? を通って広がるしかありません`;
    const stopped = (core: number, value: number) => (core === value ? `もう ${value} マスあるので、これ以上大きくなれません` : "? に広がると、隣の □ とつながってそれを超えてしまいます");
    const messages: Record<(typeof SIZE_TOLD)[number], () => string> = {
      "after-closing": () =>
        `A はもう ${a} マスあるので、矢印でそれより後にあるブロック B は ${a + 1} マス以上になります。B が広がれるのはちょうど ${a + 1} マスなので、A はこれ以上大きくなれず、B は広がれるマスをすべて使います`,
      after: () => `A はもう ${a} マスあります。${between(gap)}矢印で A より後にあるブロック B は ${value} マス以上になります。${grown("B", hullAfter, value)}`,
      before: () => `${apart(gap)}。B はもう ${b} マスあるので、A は ${value} マス以上です。${grown("A", hullBefore, value)}`,
      "before-stopped": () =>
        `矢印で A より後にあるブロック B は、広がっても ${maxAfter} マスまでです。${gap > 1 ? between(gap) : "A は B より小さいので、"}A は ${value} マスまでで、${stopped(a, value)}`,
      "after-stopped": () => `${apart(gap)}。A は広がっても ${maxBefore} マスまでなので、B は ${value} マスまでで、${stopped(b, value)}`,
    };
    return {
      pointers: pointTo(lookFor, cellHighlights([...before, ...after], "focus"), "枠で囲んだ 2 つのブロックの大きさと、それぞれが広がれるマスを数えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(before, "reason")), ...labeled("B", cellHighlights(after, "reason")), ...(exactly ? cellHighlights(cellsBetween, "reason") : [])],
      guide: exactly
        ? `${apart(gap)}。A が広がれるマスの数と B の大きさを比べて、? がどうなるか考えてみましょう`
        : `矢印で A より後にあるブロック B は、${gap > 1 ? `間のブロックの分も合わせて、A より ${gap} マス以上` : "A より"}大きくなります。A の大きさと B が広がれるマスの数を比べて、? がどうなるか考えてみましょう`,
      message: messages[SIZE_TOLD[told]](),
    };
  },
);

const outOfReach = compiled(
  {
    id: "evolmino.out-of-reach",
    principles: ["evolmino.no-fit"],
    name: "大きさが足りず届かないマス",
    kind: "rule",
    lookFor: "矢印の上のブロックがどこまで大きくなれるかを考えて、どのブロックも広がってこられないマスを探してみましょう。",
    description:
      "□ を置いたマスは、矢印のマスを含むブロックの一部になります。矢印の上のブロックは 1 マスずつ大きくなるので、後にあるブロックが広がれるマスが少なければ、前にあるブロックの大きさも限られます。" +
      "まわりのブロックがそれぞれ大きくなれる限度まで広がっても届かないマスには、□ を置けません。" +
      "どのブロックも広がってこられないマスに □ を置けない「矢印に届かないマス」を、ブロックの大きさの限度まで考えに入れたものです。",
    difficulty: 4,
  },
  (_problem, { facts: [[count, first, gap, value, maxAfter, maxBefore], cores, other] }, lookFor) => {
    const single = count === 1;
    const all = count === 2 ? "どちら" : "どれ";
    const between = single && gap > 1 ? `ブロックが ${gap - 1} つあ` : "";
    const limited = single
      ? first
        ? `A は、矢印でそれより後にあるブロック B が広がっても ${maxAfter} マスまでで、${between ? `A と B の間には${between}るので、` : "B より小さいので、"}${value} マスまでです`
        : `A は、矢印でその前にあるブロック B が広がっても ${maxBefore} マスまでで、${between ? `B と A の間の矢印の上には${between}り、ほかのマスにはもう □ を置けないので、` : "B と A の間の矢印のマスには □ を置けないので、"}${value} マスまでです`
      : `A のブロックは${all}も、矢印でその前後にあるブロックより大きくなりすぎないように、大きさが限られています`;
    return {
      pointers: pointTo(lookFor, cellHighlights(cores, "focus"), "枠で囲んだブロックが、矢印の前後のブロックと比べてどこまで大きくなれるか考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(cores, "reason")), ...(single ? labeled("B", cellHighlights(other, "reason")) : [])],
      guide: `? に □ を置くと、そのブロックは矢印のマスを含むまで広がるので、A とつながります。A がどこまで大きくなれるかを${single ? "、矢印の上のブロック B と比べて" : ""}考えてみましょう`,
      message: `? に □ を置くと、そのブロックは矢印のマスを含むまで広がるので、${single ? "A " : `A の${all}か`}とつながります。${limited}。? まで広がると、それを超えてしまいます`,
    };
  },
);

/** The runs of sizes among those a block may have. */
function sizeRuns(sizes: Uint8Array): [number, number][] {
  const runs: [number, number][] = [];
  for (let s = 0; s < sizes.length; s++) {
    if (!sizes[s]) continue;
    let end = s;
    while (sizes[end + 1]) end++;
    runs.push([s, end]);
    s = end;
  }
  return runs;
}

/** The sizes in words; `open` tells the largest run only by where it starts, when how far it goes does not matter. */
function tellSizes(sizes: Uint8Array, open: boolean): string {
  const runs = sizeRuns(sizes);
  return runs.map(([from, to], i) => (from === to ? `${from} マス` : open && i === runs.length - 1 ? `${from} マス以上` : `${from}〜${to} マス`)).join("、または ");
}

/** Whether the sizes a block may have would go with the other block if they went on past its largest. */
function largerWouldDo(x: Candidate, other: Partner): boolean {
  return maxOf(other.candidate.sizes) >= maxOf(x.sizes) + (other.after ? 2 : 0);
}

/** What the block of an undecided arrow cell is told to be, were the cell a square. */
function tellBlock(x: Candidate, others: Partner[]): string {
  const open = !others.some((o) => o.reason === "size" && largerWouldDo(x, o));
  return `${x.core.length > 1 ? "隣の □ とつながって、" : ""}${tellSizes(x.sizes, open)}のブロック`;
}

/** On which side of a block a block is placed on its arrow, so that it has one right beside it there, numbered as the facts tell it after 0 for neither. */
const SIDES = [null, "before", "after"] as const;

/**
 * The block a block needs right beside it on its arrow, by the sides the cells that might hold it
 * lie on, or on the side where `placed` names a block placed on the arrow.
 */
function tellNeed(others: Partner[], side: (typeof SIDES)[number] = null, placed = ""): string {
  const [before, after] = side ? [side === "before", side === "after"] : [others.some((o) => !o.after && o.reason !== "touch"), others.some((o) => o.after && o.reason !== "touch")];
  const sides = [...(before ? ["すぐ前に 1 マス小さいブロック"] : []), ...(after ? ["すぐ後に 1 マス大きいブロック"] : [])];
  return side ? `矢印でそれより${before ? "前" : "後"}にブロック ${placed} があるので、その${sides[0]}が必要です` : `矢印の上で続くブロックは 1 マスずつ大きくなるので、その${sides.join("か、")}が必要です`;
}

/** The undecided arrow cell of a misfit no other cell of its arrow goes with, and those others, on the side it needs one on if on one alone, from the facts. */
function aloneOf(problem: EvolminoProblem, raw: RawDeduction): { cells: number[]; x: Candidate; others: Partner[]; side: (typeof SIDES)[number] } {
  const [[, arrow, side], core, sizes, ...rows] = raw.facts;
  const x: Candidate = { cell: raw.changes[0].index, placed: false, core, sizes: sizesOf(sizes) };
  return { cells: problem.arrows[arrow], x, others: partnersOf(rows), side: SIDES[side] };
}

const sizeMisfit = compiled(
  {
    id: "evolmino.size-misfit",
    name: "大きさの合わない矢印のマス",
    kind: "rule",
    lookFor: "矢印のマスのうち、□ を置くと、できるブロックの大きさが矢印の上のほかのブロックと合わなくなるものを探してみましょう。",
    description:
      "矢印の上のブロックは、先へ進むごとにちょうど 1 マスずつ大きくなります。矢印のマスに □ を置くと、隣の □ とつながったブロックができます。" +
      "そのブロックが、矢印で前にあるブロックより大きくなれなかったり、後にあるブロックより小さくなれなかったりすれば、そのマスに □ は置けません。" +
      "また、矢印の上にはブロックが 2 つ以上あるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックがあります。" +
      "矢印でそれより前にブロックがあればすぐ前に、後にブロックがあればすぐ後に、そのようなブロックが必要です。" +
      "矢印の上のほかのどのマスに □ を置いてもそのようなブロックにならなければ、やはりそのマスに □ は置けません。" +
      "2 つのブロックの間に置けるブロックの数も、間の矢印のマスの数までです。1 つ進むごとに 1 マスしか大きくならないので、間に置けるブロックが少なくて大きさの差を埋められなければ、やはりそのマスに □ は置けません。",
    difficulty: 4,
  },
  (problem, raw, lookFor) => {
    const [[told]] = raw.facts;
    if (told === 0) {
      const [[, after, keepsOff], placed, between, core, sizes, placedSizes] = raw.facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの大きさと、矢印でそのすぐ${after ? "前" : "後"}のマスに □ を置いてできるブロックの大きさを比べてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed, "reason")), ...cellHighlights(between, "reason")],
        guide: `? に □ を置いてできるブロックの大きさを、矢印でそのすぐ${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message:
          `? と A の間の矢印のマスには □ を置けないので、? に □ を置くと、そのブロックは A のすぐ${after ? "前" : "次"}のブロックになり、A よりちょうど 1 マスだけ${after ? "小さく" : "大きく"}なるはずです。` +
          `しかし、? のブロックは${core.length > 1 ? "隣の □ とつながって " : " "}${tellSizes(sizesOf(sizes), false)}になり、${keepsOff ? "その隣を避けると、" : ""}A は ${tellSizes(sizesOf(placedSizes), false)}なので、そうなりません`,
      };
    }
    if (told === 1) {
      const [[, after, between, least, most, joins], placed] = raw.facts;
      const joined = joins ? "隣の □ とつながって、" : "";
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの大きさと、矢印でその${after ? "前" : "後"}のマスに □ を置いてできるブロックの大きさを比べてみましょう。`),
        reasons: labeled("A", cellHighlights(placed, "reason")),
        guide: `? に □ を置いてできるブロックの大きさを、矢印でそれより${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message: after
          ? `? に □ を置くと、${joined}${least} マス以上のブロックになります。そのとき、矢印でそれより後にあるブロック A は、広がっても ${most} マスまでなので、${between > 0 ? `? と A の間のブロック ${between} つの分も合わせて、? のブロックより ${between + 1} マス以上大きくはなれません` : "? のブロックより大きくなれません"}`
          : `矢印で ? より前にあるブロック A は、もう ${least} マスあります。? に □ を置いても、そのブロックは ${most} マスまでしか広がれないので、${between > 0 ? `A と ? の間のブロック ${between} つの分も合わせて、A より ${between + 1} マス以上大きくはなれません` : "A より大きくなれません"}`,
      };
    }
    if (told === 3) {
      const [, head, first, second, between] = raw.facts;
      const [, most, , , later] = head;
      const made: Subject = { full: "? に □ を置いてできるブロック", again: "そのブロック" };
      const block: Subject = { full: "ブロック A ", again: "A " };
      const placed = later ? first : second;
      const places = new Places(1);
      const { text } = tellFar([head, first, second, between], later ? block : made, later ? made : block, places, first.length === most, later === 1);
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックと、矢印でその${later ? "後" : "前"}のマスに □ を置いてできるブロックの間に、ブロックをいくつ置けるか数えてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed, "reason")), ...places.highlights()],
        guide: `? に □ を置いてできるブロックと、矢印でそれより${later ? "前" : "後"}にあるブロック A の大きさの差を、間の矢印のマス${between.length > 0 ? " B " : ""}に置けるブロックの数と比べてみましょう`,
        message: spaced(text),
      };
    }
    const alone = aloneOf(problem, raw);
    const { x, side } = alone;
    const others = alone.others.filter((o) => o.reason === "size");
    const placed = others.filter((o) => o.candidate.placed);
    const open = others.filter((o) => !o.candidate.placed).map((o) => o.candidate.cell);
    const [blocks, cells] = [placed.length > 0, open.length > 0];
    const letter = blocks ? "B" : "A";
    const told2 = [
      ...(blocks ? [placed.length === 1 ? `ブロック A は${placed[0].keepsOff ? "、? のブロックの隣を避けると" : ""} ${tellSizes(placed[0].candidate.sizes, false)}で、その大きさになりません` : `ブロック A は${placed.some((o) => o.keepsOff) ? "、? のブロックの隣を避けると、" : ""}どちらもその大きさになりません`] : []),
      ...(cells ? [`${side ? "A との間のマス" : "ほかのマス"} ${letter} に □ を置いても、${others.some((o) => !o.candidate.placed && o.keepsOff) ? "互いの隣を避けると、" : ""}その大きさのブロックにはなりません`] : []),
    ];
    const beside = side === "before" ? "すぐ前" : side === "after" ? "すぐ後" : "すぐ前やすぐ後";
    return {
      pointers: pointTo(lookFor, cellHighlights(alone.cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、□ を置いてできるブロックの大きさを考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(placed.flatMap((o) => o.candidate.core), "reason")), ...labeled(letter, cellHighlights(open, "reason"))],
      guide: `? に □ を置いてできるブロックの大きさを数えて、矢印の上でその${beside}に置けるブロックがあるか、${[...(blocks ? ["ブロック A "] : []), ...(cells ? [`${side ? "間のマス" : "ほかのマス"} ${letter} `] : [])].join("と")}で確かめてみましょう`,
      message: `? に □ を置くと、${tellBlock(x, others)}になります。${tellNeed(others, side, "A")}。しかし、${told2.join("。")}`,
    };
  },
);

const shapeMisfit = compiled(
  {
    id: "evolmino.shape-misfit",
    name: "形の合わない矢印のマス",
    kind: "rule",
    lookFor: "矢印のマスのうち、□ を置くと、できるブロックの形が矢印の上のほかのブロックと合わなくなるものを探してみましょう。",
    description:
      "矢印の上のブロックは、1 つ前のブロックをそのままずらして □ を 1 つ加えた形です。そのため、後にあるブロックは、前にあるブロックの形をそのまま含みます。" +
      "矢印のマスに □ を置いてできるブロックの形が、後にあるブロックの広がれるマスに収まらなかったり、前にあるブロックの形が、そのブロックの広がれるマスに収まらなかったりすれば、そのマスに □ は置けません。" +
      "矢印の上にまだほかのブロックがないときも、ほかのどのマスに □ を置いても大きさか形が合わなければ、ブロックを 2 つ以上置けないので、そのマスに □ は置けません。",
    difficulty: 5,
  },
  (problem, raw, lookFor) => {
    const [[told]] = raw.facts;
    if (told === 0) {
      const [[, after], placed, between] = raw.facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの形と、矢印でそのすぐ${after ? "前" : "後"}のマスに □ を置いてできるブロックの形を比べてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed, "reason")), ...cellHighlights(between, "reason")],
        guide: `? に □ を置いてできるブロックの形を、矢印でそのすぐ${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message:
          `? と A の間の矢印のマスには □ を置けないので、? に □ を置くと、そのブロックは A のすぐ${after ? "前" : "次"}のブロックになり、${after ? "そのままずらして □ を足すと A の形になる" : "A をそのままずらして □ を足した形になる"}はずです。` +
          "しかし、大きさが合っても、片方をずらしてもう片方に重ねられる形になりません",
      };
    }
    if (told === 1) {
      const [[, after], placed] = raw.facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの形と、矢印でその${after ? "前" : "後"}のマスに □ を置いてできるブロックの形を比べてみましょう。`),
        reasons: labeled("A", cellHighlights(placed, "reason")),
        guide: `矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に □ を置いてできるブロックの形を、矢印でそれより${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message: after
          ? "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に □ を置くと隣の □ とつながりますが、そのブロックの形は、矢印でそれより後にあるブロック A が広がれるマスに収まりません"
          : "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に □ を置いても、そのブロックが広がれるマスに、矢印でそれより前にあるブロック A の形は収まりません",
      };
    }
    const alone = aloneOf(problem, raw);
    const { x } = alone;
    const others = alone.others.filter((o) => o.reason !== "touch");
    const sized = others.filter((o) => o.reason === "size").map((o) => o.candidate);
    const shaped = others.filter((o) => o.reason === "shape").map((o) => o.candidate);
    const letter = sized.length > 0 ? "B" : "A";
    const cellsOf = (candidates: Candidate[]) => candidates.flatMap((c) => (c.placed ? c.core : [c.cell]));
    return {
      pointers: pointTo(lookFor, cellHighlights(alone.cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、□ を置いてできるブロックの大きさと形を考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(cellsOf(sized), "reason")), ...labeled(letter, cellHighlights(cellsOf(shaped), "reason"))],
      guide: `? に □ を置いてできるブロックの大きさと形を考えて、矢印の上でそのすぐ前やすぐ後に置けるブロックがあるか、${sized.length > 0 ? "A と B" : "A"} で確かめてみましょう`,
      message:
        `? に □ を置くと、${tellBlock(x, others)}になります。矢印の上で続くブロックは、前のブロックをそのままずらして □ を足した形になるので、すぐ前かすぐ後に、そのようなブロックが必要です。しかし、` +
        `${sized.length > 0 ? "A では大きさが合わず、" : ""}${letter} では、大きさが合っても、片方をずらしてもう片方に重ねられる形になりません`,
    };
  },
);

interface Move {
  dr: number;
  dc: number;
}

/** How a block is moved, in words. */
function tellMove({ dr, dc }: Move): string {
  return [...(dc !== 0 ? [`${dc > 0 ? "右" : "左"}に ${Math.abs(dc)} マス`] : []), ...(dr !== 0 ? [`${dr > 0 ? "下" : "上"}に ${Math.abs(dr)} マス`] : [])].join("・");
}

/** The cells moved, without those that leave the board. */
function movedCells(grid: Grid, cells: number[], dr: number, dc: number): number[] {
  return cells.flatMap((cell) => {
    const { r, c } = grid.cellPosition(cell);
    return r + dr >= 0 && r + dr < grid.rows && c + dc >= 0 && c + dc < grid.cols ? [grid.cell(r + dr, c + dc)] : [];
  });
}

/** How a hint tells that two blocks lie over each other in no other way, numbered as `PLACED_FIT` and the like of the compiled engine. */
const PLACED = ["fit", "beside", "cases", "back", "untold", "both"] as const;

const overlay = compiled(
  {
    id: "evolmino.overlay",
    name: "前後のブロックを重ねる",
    kind: "pattern",
    lookFor: "矢印の上で続く 2 つのブロックで、どちらにも □ がいくつか決まっているものを探してみましょう。",
    description:
      "矢印の上で続く 2 つのブロックは、前のブロックをそのままずらして □ を 1 つ加えると、後のブロックになります。" +
      "そこで、前のブロックの □ がすべて後のブロックの広がれるマスに重なり、後のブロックの □ が、加えた 1 つを除いて前のブロックの広がれるマスに重なるような、ずらし方を探します。" +
      "ずらし方は、前のブロックの □ がそのまま収まる場所を後のブロックの広がれるマスの中で探したり、後のブロックの □ に重なるか接する場所を探したりして絞り込みます。前のブロックに縦か横に長く並ぶ □ があれば、それが収まる場所から探すと早く見つかります。" +
      "ずらし方が限られていれば、片方の □ に重なるマスはもう片方でも □ になり、片方で □ を置けないマスに重なるマスには、もう片方でも □ を置けません。" +
      "片方のブロックの形がすでに確定していて、もう片方をその形から決める場合が「閉じたブロックの前後」です。",
    example: () =>
      evolminoExample(
        ["####.##", "oo.#..#", ".o.#.o#", ".oxxxo."],
        [[[3, 1], [3, 2], [3, 3], [3, 4], [3, 5]]],
        [],
      ),
    difficulty: 6,
  },
  ({ grid }, { facts: [before, after, between, offsets, [placed, near, along, length, grows, plain, whole], room, ruled, spread, ...reaches], changes }, lookFor) => {
    const moves: Move[] = [];
    for (let i = 0; i + 1 < offsets.length; i += 2) moves.push({ dr: offsets[i], dc: offsets[i + 1] });
    const others: (Move & { why: number; told: number[]; reach: number[] })[] = [];
    for (let i = 0; i + 4 < ruled.length; i += 5) others.push({ dr: ruled[i], dc: ruled[i + 1], why: ruled[i + 2], told: ruled.slice(i + 3, i + 5).filter((c) => c >= 0), reach: reaches[i / 5] });
    const kind = PLACED[placed];
    const spreads = kind === "beside" && grows === 1;
    // Cells all decided by the hint carry its `?` already.
    const spreadNamed = spreads && spread.some((c) => !changes.some((ch) => ch.index === c));
    const [one] = moves;
    const single = moves.length === 1;
    const told = moves.map(tellMove).join("と、");
    const all = moves.length === 2 ? "どちらの" : "どの";
    const laid = "矢印で A のすぐ次のブロック B は、A をそのままずらして □ を 1 つ足した形です。";
    const space = "B の □ と B が広がれるマス";
    // The fills are drawn where one move is left; several are each laid on the board as a case.
    const [cyan, roomOfA] = single ? [`${space}（水色）`, "A の □ と A が広がれるマス（水色）"] : [space, "A の □ と A が広がれるマス"];
    const run = along > 0 ? `${along === 1 ? "横" : "縦"}に ${length} マス並` : "";
    // The square of B that A is brought onto or beside is lettered where B has others, and is B itself otherwise.
    const square = after.length > 1 ? "B の □ C " : "B の □ ";
    const fills = kind === "back" ? "盤面では、B の □ を逆にずらした先を黄色、A の □ と A が広がれるマスを水色で塗っています" : `盤面では、A の □ をずらした先を黄色、${space}を水色で塗っています`;
    const only = single ? "黄色で塗った 1 か所だけ" : `A を${told}ずらした ${moves.length} か所だけ`;
    const laidBoth = `A の □ がすべて ${cyan}に重なり、B の □ も、足した 1 つを除いて、A の □ か A が広がれるマスをずらした先に重なる`;
    const elsewhere = `しかし、${single ? "黄色で塗った 1 か所" : `A を${told}ずらした ${moves.length} か所`}のほかでは、A と B をどう広げても、1 マス違いの同じ形にできません`;
    const where: Record<(typeof PLACED)[number], () => string> = {
      fit: () =>
        run && whole
          ? `A は${run}んでいます。${cyan}で${run}ぶところは、${only}です`
          : run
            ? `A の □ には${run}ぶところがあります。${cyan}で${run}ぶところは、${single ? "黄色で塗ったところにある 1 か所だけ" : only}です`
            : `A の □ をそのままずらして、${cyan}にすべて収められる場所は、${only}です`,
      beside: () =>
        `${square}は、ずらした A に重なるか、足した 1 つとしてそれに接します。` +
        (run
          ? `A は${run}んでいます。${cyan}で${run}び、${square}に重なるか接するところは、${only}です`
          : `A の □ をそのままずらして、${cyan}にすべて収め、${square}に重なるか接するようにできる場所は、${only}です`) +
        (spreads ? `。ほかの場所では、A が広がれるマス${spreadNamed ? " D " : ""}をいっしょにずらし、${single ? "水色" : space}に重なるところだけを通って A をどう広げても、${square}に重なりも接しもしません` : ""),
      cases: () => `A の □ をそのままずらして、${cyan}にすべて収められる場所は ${moves.length + others.length} か所あります。${elsewhere}`,
      both: () => `${laidBoth}場所は ${moves.length + others.length} か所あります。${elsewhere}`,
      back: () =>
        `B の □ は、足した 1 つを除いて、ずらした A に含まれます。そこで、B の □ をそのまま逆にずらして A に重ねると、1 つを除いて、${roomOfA}に収まるはずです。` +
        `${plain ? "" : `A の □ が ${space}に重なるずらし方のうち、`}そうなるのは、${single ? "B の □ を黄色で塗った場所に重ねるときだけ" : `A を${told}ずらす ${moves.length} 通りだけ`}です`,
      untold: () =>
        `${laidBoth}ずらし方は、${single ? `A の □ を黄色で塗った場所に重ねる${told}だけ` : `${told}の ${moves.length} 通りだけ`}です`,
    };
    const same = "重なるマスどうしは、B に足した □ を除いて、□ があるかないかが同じにな";
    const decided = !single ? `${same}るので、? は${all}ずらし方でも同じに決まります` : kind === "untold" ? `そのとき${same}ります` : `A を${tellMove(one)}ずらして重ねるので、${same}ります`;
    const message = `${laid}${where[kind]()}。${decided}`;
    const laidOver = ({ dr, dc }: Move): Highlight[] => [...cellHighlights(room, "room"), ...cellHighlights(kind === "back" ? movedCells(grid, after, -dr, -dc) : movedCells(grid, before, dr, dc), "shape")];
    const tried = (move: Move, first: boolean, why: string, framed: number[] = [], reached: number[] = []): ContradictionCase => ({
      changes: [],
      message: `A を${tellMove(move)}ずらす場合です。${first ? `${fills}。` : ""}${why}`,
      highlights: [...laidOver(move), ...cellHighlights(reached, "way"), ...cellHighlights(framed, "focus")],
    });
    // A way ruled out is told by the cells A moved so may hold, filled lighter where they go beyond its squares.
    const ruledOutBy = (o: (typeof others)[number], first: boolean): ContradictionCase => {
      const image = movedCells(grid, before, o.dr, o.dc);
      const beyond = o.reach.filter((c) => !image.includes(c));
      const reach = beyond.length > 0 ? "ずらした A が広がれるのは、A が広がれるマスをずらした先のうち、B も広がれる薄い黄色のマスまでです。" : "A が広がれるマスをずらした先には B も広がれるマスがないので、ずらした A は黄色のマスから広がれません。";
      const within = beyond.length > 0 ? "黄色のマスにも薄い黄色のマスにも" : "黄色のマスに";
      const whysNot = [
        () => `${reach}点線で囲んだ B の □ は、どちらも${within}ありません。足した □ は 1 つだけなので、この重ね方はできません`,
        () => `${reach}点線で囲んだ B の □ は、${within}なく、接してもいないので、足した □ にもなれません。この重ね方はできません`,
        () => `${reach}B の □ は${after.every((c) => o.reach.includes(c)) ? "すべて" : "足した 1 つを除いて"}${beyond.length > 0 ? "黄色か薄い黄色のマスに" : "黄色のマスに"}ありますが、そこから A と B をどう広げても、1 マス違いの同じ形にできません`,
        () =>
          o.told.length > 1
            ? "A の □ をずらした先は B の □ に、B の □ を逆にずらした先は、足した 1 つを除いて A の □ になります。そうすると、点線で囲んだ 2 マスの片方が A の □ に、もう片方が B の □ になります。隣り合う □ は同じブロックになるので、この重ね方はできません"
            : "A の □ をずらした先は B の □ に、B の □ を逆にずらした先は、足した 1 つを除いて A の □ になります。そうすると、点線で囲んだマスが A の □ にも B の □ にもなるので、この重ね方はできません",
      ];
      return tried(o, first, whysNot[o.why](), o.told, o.why === 3 ? [] : beyond);
    };
    const ruledOut = others.map((o, i) => ruledOutBy(o, i === 0));
    const possible = single ? [] : moves.map((move, i) => tried(move, ruledOut.length === 0 && i === 0, kind === "back" ? "黄色のマスは、1 つを除いて水色のマスに収まるので、この重ね方はできます" : "B の □ は、足した 1 つを除いて、ずらした A の □ か A が広がれるマスに重なるので、この重ね方はできます"));
    const reasonCases = [...ruledOut, ...possible];
    const count = reasonCases.length;
    const numbered = (from: number, to: number) => (to - from > 1 ? `ケース ${from + 1}〜${to}` : `ケース ${to}`);
    const concluded =
      (ruledOut.length > 0 ? `${numbered(0, ruledOut.length)} の重ね方は${ruledOut.length === 1 ? "" : ruledOut.length === 2 ? "どちらも" : "どれも"}できないので、残るのは、${single ? `A の □ を黄色で塗った場所に重ねる${told}` : `${numbered(ruledOut.length, count)} の ${moves.length} 通り`}だけです。` : `できる重ね方は、${numbered(0, count)} の ${moves.length} 通りです。`) +
      (single ? `そのとき${same}ります` : decided);
    return {
      pointers: pointTo(lookFor, cellHighlights([...before, ...after], "focus"), "枠で囲んだ 2 つのブロックで、前のブロックをそのままずらして後のブロックに重ねられる場所を探してみましょう。"),
      fills: [...(single ? laidOver(one) : []), ...(spreadNamed ? roomLabeled("D", spread) : [])],
      reasons: [
        ...labeled("A", cellHighlights(before, "reason")),
        ...labeled("B", cellHighlights(after, "reason")),
        ...(kind === "beside" && after.length > 1 ? labeled("C", cellHighlights([near], "reason")) : []),
        ...cellHighlights(between, "reason"),
      ],
      guide:
        `${laid}A の □ が ${space}に、B の □ が、足した 1 つを除いて A の □ と A が広がれるマスに重なるずらし方を` +
        `${kind === "beside" && after.length > 1 ? `、${square}に重なるか接するところから` : ""}探して、? がどうなるか考えてみましょう`,
      message,
      ...(count > 0
        ? {
            reasonCases,
            reasonCasesIntro:
              `${laid}${kind === "cases" || kind === "both" ? where[kind]().split("。")[0].replace("（水色）", "") : where[kind]()}。` +
              `${single ? `そのうち、重ねられない ${count} か所を、` : ""}${count > 1 ? `${count} つのケースに分けて、順に` : ""}盤面に置いて確かめます`,
            reasonCasesLead: `A をどうずらせば B に重なるか、${count > 1 ? `${count} つのケースに分けて` : "盤面に置いて"}確かめます`,
            afterCases: concluded,
          }
        : {}),
    };
  },
);

const partner = compiled(
  {
    id: "evolmino.partner",
    name: "合うブロックを置ける矢印のマス",
    kind: "rule",
    lookFor: "矢印の上で、大きさと形の合うブロックを置けるマスが限られているものを探してみましょう。",
    description:
      "どの矢印の上にもブロックが 2 つ以上あり、続くブロックは、前のブロックをそのままずらして □ を 1 つ加えた形です。そのため、どのブロックにも、すぐ前かすぐ後に、大きさが 1 マスだけ違って形の合うブロックがあります。" +
      "矢印の上のブロックについて、そのようなブロックを置けるマスが 1 つしかなければ、そのマスに □ を置きます。" +
      "まだブロックのない矢印でも、隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法が限られていれば、どう選んでも入るマスに □ を置きます。" +
      "大きさや形を比べるまでもなく、別々のブロックになるマスの選び方だけで決まる場合が「矢印にはブロックが 2 つ以上」です。",
    difficulty: 5,
  },
  (problem, { facts }, lookFor) => {
    const [[told, arrow, ways]] = facts;
    if (told === 0) {
      const [, block] = facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(block, "focus"), "枠で囲んだブロックのすぐ前かすぐ後に、大きさと形の合うブロックを置けるマスを探してみましょう。"),
        reasons: labeled("A", cellHighlights(block, "reason")),
        guide: "ブロック A のすぐ前かすぐ後に、大きさが 1 マスだけ違って形の合うブロックを置ける矢印のマスを探して、? がどうなるか考えてみましょう",
        message: "矢印の上にはブロックが 2 つ以上あるので、ブロック A のすぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックがあり、片方をそのままずらすともう片方に重なります。矢印の上のマスのうち、□ を置いてそのようなブロックにできるのは ? だけです",
      };
    }
    const cells = problem.arrows[arrow];
    return {
      pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、□ を置いてできるブロックの大きさと形を考えてみましょう。"),
      reasons: labeled("A", cellHighlights(cells, "reason")),
      guide: "A の矢印の上で、隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法を探して、? がどうなるか考えてみましょう",
      message:
        "A の矢印の上にはブロックが 2 つ以上あり、続くブロックは、前のブロックをそのままずらして □ を足した形になります。" +
        (ways === 1 ? "隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法は、? を選ぶ 1 通りだけです" : "隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶと、どう選んでも ? が入ります"),
    };
  },
);

/** Why a block cannot take further cells, numbered as `Refusal` of the compiled engine tells it. */
const REFUSALS = ["too-large", "outgrown", "no-room", "not-next-size", "not-next-shape", "no-partner", "untold"] as const;

/** By what measure a room does not hold a block, numbered as `Yardstick` of the compiled engine tells it. */
const YARDSTICKS = ["rows", "columns", "row-run", "column-run", "apart", "row-run-placed", "column-run-placed", "row-run-beside", "column-run-beside", "row-count", "column-count"] as const;

/** By what measure the room of a block does not hold the block right after it less a square, numbered after the yardsticks. */
const LESS_ONE = ["rows", "columns", "top", "bottom", "left", "right"] as const;

/** The measure of a case telling that the later block cannot outgrow the earlier, numbered after those. */
const OUTSIZED = YARDSTICKS.length + LESS_ONE.length;

/**
 * One of the cases that together cover every way a block may hold its cells in one piece: the
 * cells it takes and leaves out, the cells it then surely holds, how many of those nothing but
 * being in one piece makes it hold, and the measure by which the other block does not go with them.
 */
interface RefusalCase {
  taken: number[];
  left: number[];
  held: number[];
  forced: number;
  yardstick: number[];
  /** The room the measure is of. */
  room: number[];
  /** Whether the cells held leave the other block less room than the refusal tells. */
  narrowed: boolean;
  /** The cells the measure speaks of. */
  marks: number[];
  /** For a count of cells, a shortest way joining the cells held, by the cells it takes beyond them. */
  way: number[];
}

interface Refusal {
  kind: (typeof REFUSALS)[number];
  numbers: number[];
  /** The other block it is told by. */
  other: number[];
  /** For "no-room", the cells the later of the two blocks may spread over; for "not-next-shape" told by cases, those of the earlier; for "not-next-size", the sizes the block may have. */
  room: number[];
  /** The cells its measure speaks of; for "not-next-size", the sizes the other block may have. */
  marks: number[];
  /** For a block tried in every way it may hold its cells in one piece, the cases telling them all, when a few do. */
  cases: RefusalCase[];
}

function refusalOf([kind, ...row]: number[]): Refusal {
  const numbers = row.splice(0, 7);
  const [others, rooms, marked, count] = row.splice(0, 4);
  const [other, room, marks] = [row.splice(0, others), row.splice(0, rooms), row.splice(0, marked)];
  const cases = Array.from({ length: count }, () => {
    const [takens, lefts, helds, forced, ownRooms, ownMarks, ways] = row.splice(0, 7);
    const yardstick = row.splice(0, 5);
    const [taken, left, held, ownRoom, marks, way] = [row.splice(0, takens), row.splice(0, lefts), row.splice(0, helds), row.splice(0, ownRooms), row.splice(0, ownMarks), row.splice(0, ways)];
    return { taken, left, held, forced, yardstick, room: ownRoom.length > 0 ? ownRoom : room, narrowed: ownRoom.length > 0, marks, way };
  });
  return { kind: REFUSALS[kind], numbers, other, room, marks, cases };
}

/**
 * The refusal with the cases that tell it, where it holds whichever way the block on an arrow
 * holding `anchor` takes the cells `taken` without `avoid`. The compiled engine works them out
 * for the hint telling the refusal, not for every one it finds.
 */
export function toldRefusal(problem: EvolminoProblem, state: BoardState, refusal: Refusal, anchor: number, taken: number[], avoid = -1, untold = false): Refusal {
  if (!(refusal.kind === "no-room" && refusal.numbers[1]) && refusal.kind !== "not-next-shape" && !(untold && refusal.kind === "untold")) return refusal;
  const row = engineOf(problem).refusalTold(...boardOf(state), anchor, Uint32Array.from(taken), avoid);
  return row.length > 0 ? refusalOf([...row]) : refusal;
}

/** A block that breaks a rule, lettered on the cell at `at` alone. */
function letteredOnce(cells: number[], label: string, at: number): Deduction["reasons"] {
  const rest = cells.filter((_, i) => i !== at);
  return cellHighlights(cells, "error").map((h, i) => (i === at ? { ...h, label, ...(rest.length > 0 ? { rest } : {}) } : h));
}

/** The cells a block may spread over, lettered as one place: its squares may part them. */
function roomLabeled(label: string, cells: number[]): Highlight[] {
  return labeled(label, cellHighlights(cells, "reason")).map((h) => ({ ...h, whole: true }));
}

/** Letters for the places a hint names, one per place, in the order they are first named. */
class Places {
  private readonly named: { key: string; label: string; cells: number[]; role: Highlight["role"]; whole: boolean; aside: boolean }[] = [];
  private readonly skipped: number;
  private asides = false;

  /** `skipped` letters go to places the hint names by itself. */
  constructor(skipped = 0) {
    this.skipped = skipped;
  }

  /** `whole` for cells that are one place though they may lie apart, as the room of a block. */
  name(cells: readonly number[], role: Highlight["role"] = "reason", whole = false, aside = false): string {
    const key = [...cells].sort((a, b) => a - b).join(",");
    const known = this.named.find((place) => place.key === key);
    if (known) {
      known.aside &&= aside || this.asides;
      return known.label;
    }
    const label = letter(this.skipped + this.named.length);
    this.named.push({ key, label, cells: [...cells], role, whole, aside: aside || this.asides });
    return label;
  }

  /** What `tell` tells, or null, with the places it names forgotten, when it does not tell what `holds` asks. */
  onlyIf<T>(tell: () => T, holds: (told: T) => boolean): T | null {
    const before = this.named.length;
    const told = tell();
    if (holds(told)) return told;
    this.named.length = before;
    return null;
  }

  /** Names the places `tell` names as places the message alone speaks of, as `nameAside` does. */
  asideWhile<T>(tell: () => T): T {
    const before = this.asides;
    this.asides = true;
    try {
      return tell();
    } finally {
      this.asides = before;
    }
  }

  /**
   * Names a place the message alone speaks of, which is drawn with it and is no reason of the
   * hint, unless it has a name already: a reason more would change which hint follows a move.
   */
  nameAside(cells: readonly number[]): string {
    return this.name(cells, "reason", false, true);
  }

  /** Names cells the message alone speaks of: each by the name it has as a place of its own, and the others together. */
  nameApart(cells: readonly number[]): string {
    const own = (cell: number) => this.named.find((place) => place.cells.length === 1 && place.cells[0] === cell)?.label;
    const rest = cells.filter((cell) => own(cell) === undefined);
    return listed([...cells.flatMap((cell) => own(cell) ?? []), ...(rest.length > 0 ? [this.nameAside(rest)] : [])]);
  }

  /** A block drawn as what breaks a rule carries its letter on one cell, as the cells beside it are plainly of it. */
  highlights(): Deduction["reasons"] {
    return this.named.flatMap(({ label, cells, role, whole, aside }) => (aside ? [] : role === "error" ? letteredOnce(cells, label, 0) : whole ? roomLabeled(label, cells) : labeled(label, cellHighlights(cells, role))));
  }

  /** The places the message alone speaks of, for `Deduction.fills`. */
  aside(): Highlight[] {
    return this.named.flatMap(({ label, cells, role, whole, aside }) => (!aside ? [] : whole ? roomLabeled(label, cells) : labeled(label, cellHighlights(cells, role))));
  }

  /**
   * Names for single cells that the cases of a hint speak of, each shown with its case alone: the
   * letter of the cell where the hint has one, or else one after the hint's own.
   */
  forCases(): CaseMarks {
    const known = new Map(this.named.filter((place) => place.cells.length === 1 && !place.aside).map((place) => [place.cells[0], place.label]));
    return new CaseMarks(known, this.skipped + this.named.length);
  }
}

class CaseMarks {
  private readonly own = new Map<number, string>();
  private readonly known: Map<number, string>;
  private readonly skipped: number;

  constructor(known: Map<number, string>, skipped: number) {
    this.known = known;
    this.skipped = skipped;
  }

  /** The name of the cell, with the highlight drawing it when the hint draws none. */
  name(cell: number): { label: string; highlights: Deduction["reasons"] } {
    const known = this.known.get(cell);
    if (known) return { label: known, highlights: [] };
    const label = this.own.get(cell) ?? letter(this.skipped + this.own.size);
    this.own.set(cell, label);
    return { label, highlights: labeled(label, cellHighlights([cell], "reason")) };
  }
}

/** Names the cells a measure speaks of, all of them or none. */
type Mark = (cells: number[]) => string[];

/**
 * The name of a cell that carries a label of the hint which is no letter, when that label names
 * the cell alone, or that it has no name of its own; nothing for a cell to give a letter.
 */
type Fixed = (cell: number) => string | null | undefined;

/** What the hint decides, named by `?` when it is one cell. */
function decidedCells(targets: readonly number[]): Fixed {
  return (cell) => (!targets.includes(cell) ? undefined : targets.length === 1 ? "?" : null);
}

/** The mark naming each cell by its label that is no letter, or else by `letter`. */
function markBy(fixed: Fixed, letter: (cell: number) => string): Mark {
  return (cells) => (cells.some((cell) => fixed(cell) === null) ? [] : cells.map((cell) => fixed(cell) ?? letter(cell)));
}

/** Whether the reason names nothing a player can check on the board. */
function vague({ kind }: Refusal): boolean {
  return kind === "no-partner" || kind === "untold";
}

/** Whether the reasons are few and each tells what a player can check on the board, so that the hint tells them one by one. */
function concrete(refusals: Refusal[]): boolean {
  return refusals.length <= FEW_WAYS && !refusals.some(vague);
}

/** Whether the reason tells a count or a measure of its own, with no cases to go through. */
function measuredAlone({ kind, numbers }: Refusal): boolean {
  return kind === "too-large" || kind === "outgrown" || kind === "not-next-size" || (kind === "no-room" && !numbers[1] && numbers[2] > 0);
}

/**
 * What two reasons alike but for their counts tell of the blocks made as one reason: the counts
 * that hold of both, as the fewest cells either has at least, where those still tell it. Null
 * when they differ by more.
 */
function toldOfBoth(a: Refusal, b: Refusal): Refusal | null {
  const same = (x: number[], y: number[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  if (a.kind !== b.kind || a.cases.length + b.cases.length > 0 || !same(a.other, b.other) || !same(a.room, b.room) || !same(a.marks, b.marks)) return null;
  const [, tried, measure] = a.numbers;
  // The numbers that may differ: of the first the smaller holds of both, and of the second the larger.
  const [least, most] =
    a.kind === "outgrown"
      ? [2, 3]
      : a.kind === "no-room" && !tried && measure > 0
        ? YARDSTICKS[measure - 1] === "row-count" || YARDSTICKS[measure - 1] === "column-count"
          ? [4, -1]
          : [measure <= 4 ? 3 : -1, -1]
        : [null, -1];
  if (least === null || !a.numbers.every((n, i) => i === least || i === most || n === b.numbers[i])) return null;
  const numbers = a.numbers.map((n, i) => (i === least ? Math.min(n, b.numbers[i]) : i === most ? Math.max(n, b.numbers[i]) : n));
  // The later of two blocks told by their sizes still cannot outgrow the earlier.
  return a.kind === "outgrown" && numbers[2] + 1 + numbers[1] <= numbers[3] ? null : { ...a, numbers };
}

/**
 * What a hint says of the blocks given, each by its reason, those whose reasons are alike but
 * for a count by one: `one` tells a block alone, and `several` those of one reason.
 */
function toldTogether(among: number[], why: (i: number) => Refusal | null, one: (i: number) => Told, several: (among: number[], refusal: Refusal) => Told): Told[] {
  const groups: { among: number[]; refusal: Refusal | null }[] = [];
  for (const i of among) {
    const refusal = why(i);
    const group = groups.find((g) => refusal && g.refusal && toldOfBoth(g.refusal, refusal));
    if (group) {
      group.among.push(i);
      group.refusal = toldOfBoth(group.refusal!, refusal!);
    } else {
      groups.push({ among: [i], refusal });
    }
  }
  return groups.map(({ among, refusal }) => (among.length === 1 ? one(among[0]) : several(among, refusal!)));
}

/** The rooms a hint has lettered: per block the cells of its room, and all of their cells. */
interface Rooms {
  of: Map<string, string>;
  cells: Set<number>;
}

function outsized({ yardstick }: RefusalCase): boolean {
  return yardstick[0] === OUTSIZED;
}

/**
 * The room of a refusal as the hint names it: the cells the later block may still take, lettered
 * once per block, and only where no room lettered before lies, as letters over the same cells
 * read as one place. The room of the earlier block that the cases of a "not-next-shape" are told
 * by has no letter, as the hint names it only while it goes through them, filled.
 */
function roomName(places: Places, rooms: Rooms, refusal: Refusal, later: string): string {
  if (refusal.kind !== "no-room" || (refusal.cases.length > 0 && refusal.cases.every(outsized))) return "";
  const cells = refusal.room.filter((c) => !refusal.other.includes(c));
  const key = cells.join(",");
  if (cells.length === 0) return "";
  if (rooms.of.get(later) !== key) {
    if (rooms.of.has(later) || cells.some((c) => rooms.cells.has(c))) return "";
    rooms.of.set(later, key);
    for (const c of cells) rooms.cells.add(c);
  }
  return ` ${places.name(cells, "reason", true)} `;
}

/**
 * Why the block made cannot be, in a sentence without its full stop. `block` tells the block made,
 * `self` names the block on the arrow that it grows from, `other` the block it is compared with
 * and `room`, when lettered, the cells the later of the two may spread over. `said` keeps what a
 * hint telling several has said already, to say it once, and `mark` names the cells a measure speaks of.
 */
function tellRefusal({ kind, numbers, cases, room: cells, marks }: Refusal, block: string, self: string, other: string, room: string, said: Set<string>, mark: Mark): string {
  const [after] = numbers;
  const once = (text: string) => (said.has(text) ? "" : (said.add(text), text));
  switch (kind) {
    case "too-large":
      return `${block}は ${numbers[0]} マス以上になりますが、${self} が広がれるのは ${numbers[1]} マスまでです`;
    case "outgrown": {
      const [, between, least, most] = numbers;
      const counted = between > 0 ? `間のブロック ${between} つの分も合わせて、` : "";
      return after
        ? `${block}は ${least} マス以上になるので、矢印でそれより後にあるブロック ${other} は、${counted}${least + 1 + between} マス以上になるはずです。しかし、そうしてできるブロックの隣を避けると、${other} は広がっても ${most} マスまでです`
        : `矢印でそれより前にあるブロック ${other} は ${least} マス以上あるので、${block}は、${counted}${least + 1 + between} マス以上になるはずです。しかし、広がっても ${most} マスまでです`;
    }
    case "no-room": {
      const [, , measure, ...measured] = numbers;
      const [shape, space] = after ? [block, `後にあるブロック ${other} が広がれるマス${room}`] : [`前にあるブロック ${other} `, `${block}が広がれるマス${room}`];
      const sized = cases.filter(outsized).length;
      if (sized > 0 && sized === cases.length) return `${block}は、どうつないでも、後にあるブロック ${other} が必要な大きさまで広がれません`;
      const contains = once(CONTAINS);
      if (measure > 0) return `${contains}${tellMeasure([measure - 1, ...measured], shape, space, mark(marks))}`;
      if (sized > 0) return `${contains}${block}は、どうつないでも、後にあるブロック ${other} が必要な大きさまで広がれないか、その形が ${other} の広がれるマス${room}に収まりません`;
      return after
        ? `${contains}${block}の形は、${numbers[1] ? "どうつないでも、" : ""}後にあるブロック ${other} が広がれるマス${room}に収まりません`
        : `${contains}${block}が広がれるマス${room}に、前にあるブロック ${other} の形は収まりません`;
    }
    case "not-next-size": {
      const [, keepsOff] = numbers;
      const [sizes, otherSizes] = [cells, marks].map((sizes) => tellSizes(sizesOf(sizes), false));
      return `${block}は ${other} のすぐ${after ? "前" : "次"}のブロックになり、${other} よりちょうど 1 マスだけ${after ? "小さく" : "大きく"}なるはずです。しかし、${block}は ${sizes}${keepsOff ? "で、その隣を避けると" : ""}、${other} は ${otherSizes}です`;
    }
    case "not-next-shape":
      return after
        ? `${block}は ${other} のすぐ前のブロックになりますが、そのままずらして □ を 1 つ足しても、${other} の形にできません`
        : `${block}は ${other} のすぐ次のブロックになりますが、${other} をそのままずらして □ を 1 つ足した形にできません`;
    default:
      return `${block}の${MISFIT}`;
  }
}

/**
 * By what measure the room `space` does not hold `shape`, in a sentence without its full stop.
 * `marks` names the cells the measure speaks of, when they have names.
 */
function tellMeasure([measure, a, b, c, d]: number[], shape: string, space: string, marks: string[] = []): string {
  const [from, to] = marks;
  const [upDown, leftRight] = [`${Math.abs(b)} つ${b < 0 ? "上" : "下"}の行`, `${Math.abs(b)} つ${b < 0 ? "左" : "右"}の列`];
  const placed = (along: string) => `${shape}は${along}に ${a} マス並びます。${space}で${along}に ${a} マス並ぶところは ${b} か所だけですが、${b === 1 ? "そこ" : b === 2 ? "どちら" : "どこ"}に重ねても、残りの □ がはみ出します`;
  const counted = (size: string, slide: string, line: string) =>
    `${shape}は少なくとも${size}があり、${space}の${size.slice(size.indexOf("分の") + 2)}もちょうど ${d} マス分なので、${slide}にずらして重ねることはできません。そのまま重ねると、${line}に □ が ${b} つ以上入りますが、${space}の${line}には ${c} マスしかありません`;
  const told: Record<(typeof YARDSTICKS)[number], () => string> = {
    rows: () => `${shape}は少なくとも縦に ${a} マス分の高さがありますが、${space}の高さは ${b} マス分しかありません`,
    columns: () => `${shape}は少なくとも横に ${a} マス分の幅がありますが、${space}の幅は ${b} マス分しかありません`,
    "row-run": () => `${shape}は横に ${a} マス並びますが、${space}で横に並ぶのは ${b} マスまでです`,
    "column-run": () => `${shape}は縦に ${a} マス並びますが、${space}で縦に並ぶのは ${b} マスまでです`,
    apart: () =>
      marks.length === 2
        ? `${shape}は ${from} と ${to} を含みます。${to} は ${from} ${a === 0 ? `と同じ行で、右に ${b} マス` : b === 0 ? `と同じ列で、下に ${a} マス` : `から${c > 0 ? "下" : "上"}に ${a} マス・右に ${b} マス`}ずれたマスです。しかし、${space}には、同じ向きにそれだけずれた 2 マスがありません`
        : `${shape}は、${a === 0 ? `同じ行で横に ${b} マスずれた 2 マス` : b === 0 ? `同じ列で縦に ${a} マスずれた 2 マス` : `あるマスと、そこから${c > 0 ? "下" : "上"}に ${a} マス・右に ${b} マスずれたマス`}を含みますが、${space}には、同じ向きにそれだけずれた 2 マスがありません`,
    "row-run-placed": () => placed("横"),
    "column-run-placed": () => placed("縦"),
    "row-run-beside": () => `${shape}は横に ${a} マス並び、その ${upDown}にも □ があります。しかし、${space}で横に ${a} マス並ぶ行の ${upDown}には、広がれるマスがありません`,
    "column-run-beside": () => `${shape}は縦に ${a} マス並び、その ${leftRight}にも □ があります。しかし、${space}で縦に ${a} マス並ぶ列の ${leftRight}には、広がれるマスがありません`,
    "row-count": () => counted(`縦に ${d} マス分の高さ`, "上下", a === 1 ? "いちばん上の行" : a === d ? "いちばん下の行" : `上から ${a} 行目`),
    "column-count": () => counted(`横に ${d} マス分の幅`, "左右", a === 1 ? "いちばん左の列" : a === d ? "いちばん右の列" : `左から ${a} 列目`),
  };
  return told[YARDSTICKS[measure]]();
}

/**
 * By what measure the room `space` of the block `earlier` does not hold the block `later`, which
 * goes right after it, less a square, in a sentence without its full stop.
 */
function tellLessOne([measure, a, b, c]: number[], later: string, earlier: string, space: string): string {
  const kind = LESS_ONE[measure - YARDSTICKS.length];
  const less = `${earlier}はそのすぐ前のブロックで、それから □ を 1 つ除いた形`;
  const spaced = /^[A-Z]/.test(earlier) ? " " : "";
  if (kind === "rows" || kind === "columns") {
    const [along, size] = kind === "rows" ? ["縦", "高さ"] : ["横", "幅"];
    return `${later}は少なくとも${along}に ${a} マス分の${size}があり、□ を 1 つ除いても${a === b ? `その${size}は変わりません` : ` ${b} マス分の${size}が残ります`}。${less}ですが、${space}の${size}は ${c} マス分しかありません`;
  }
  const [beyond, line, side] = { top: ["上", "行", "いちばん上の行"], bottom: ["下", "行", "いちばん下の行"], left: ["左", "列", "いちばん左の列"], right: ["右", "列", "いちばん右の列"] }[kind];
  return `${later}は、それより${beyond}には広がれない${line}に □ が ${a} つ以上あるので、${side}に □ が ${a} つ以上あります。${less}なので、${side}に □ が ${a - 1} つ以上あるはずです。しかし、${space}の${side}は${spaced}${earlier}の □ がある${line}で、そこには ${b} マスしかありません`;
}

/** What the hints say once of two blocks on an arrow, before telling that the shape of one has no room in the other. */
const CONTAINS = "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。";

/**
 * The cases a refusal is checked by, as the steps of a hint: each put on the board, the cells
 * taken as squares and those left out as empty, both framed, with the block made filled as the
 * shape and the room of the later block as the room. The first tells `legend`, what the fills
 * are, once it has told what it supposes. A case telling how many cells the block has
 * at least fills a shortest way joining them too, as the cells it surely holds may be fewer. `joining` tells what is joined, as 「A を C につなぐとき」.
 */
function refusalCases(refusal: Refusal, joining: string, other: string, room: string, names: CaseMarks, fixed: Fixed, legend: string): ContradictionCase[] {
  const made = "そうしてできるブロック";
  const [after] = refusal.numbers;
  return refusal.cases.map(({ taken, left, held, forced, yardstick, room: space, narrowed, marks, way }, index) => {
    const which =
      taken.length > 0 && left.length > 0
        ? "点線で囲んだマスのうち、□ を置いたマスは通り、・ を置いたマスは通らない場合を考えます。"
        : taken.length > 0
          ? "点線で囲んだマスを通る場合を考えます。"
          : left.length > 0
            ? "点線で囲んだマスを通らない場合を考えます。"
            : "";
    const through = forced > 0 ? `${which ? "その場合、" : ""}ひとつながりのブロックにするには、盤面に □ を置いたマスをすべて通るしかありません。` : "";
    const drawn: Deduction["reasons"] = [];
    const mark = markBy(fixed, (cell) => {
      const { label, highlights } = names.name(cell);
      drawn.push(...highlights);
      return label;
    });
    const kept = `${other} は、${made}の □ の隣のマスを通れないので、広がれるのは${room ? `${room}のうち` : ""}水色で塗ったマスだけ`;
    const measured = () => {
      if (yardstick[0] === OUTSIZED) {
        const [, least, between, most] = yardstick;
        const counted = between > 0 ? `間のブロック ${between} つの分も合わせて、` : "";
        const counts =
          way.length > 0
            ? `、黄色の ${held.length} マスをつなぐのに、薄い黄色で示したように最短でもあと ${way.length} マスが必要なので、${least} マス以上になります。すると`
            : `黄色の ${least} マスを含むので`;
        return `${made}は${counts}、矢印でそれより後にあるブロック ${other} は${counted ? `、${counted}` : " "}${least + 1 + between} マス以上になるはずですが、${narrowed ? `${kept}で、` : ""}広がっても ${most} マスまでです`;
      }
      if (yardstick[0] >= YARDSTICKS.length) {
        return after ? tellLessOne(yardstick, `そのすぐ次のブロック ${other} `, made, `${made}が広がれるマス${room}`) : tellLessOne(yardstick, made, `${other} `, `${other} が広がれるマス${room}`);
      }
      return narrowed
        ? `後にあるブロック ${kept}です。${tellMeasure(yardstick, made, "水色のマス", mark(marks))}`
        : tellMeasure(yardstick, made, `後にあるブロック ${other} が広がれるマス${room}`, mark(marks));
    };
    const shown = index === 0 ? legend : "";
    const message = which || through ? `${joining}、${which}${through}${shown}${measured()}` : `${shown}${joining}、${measured()}`;
    return {
      changes: [...held.map((index) => ({ layer: "cells" as const, index, value: SQUARE })), ...left.map((index) => ({ layer: "cells" as const, index, value: EMPTY }))],
      message,
      highlights: [
        ...cellHighlights(space, "room"),
        ...cellHighlights(yardstick[0] >= YARDSTICKS.length && yardstick[0] !== OUTSIZED && after ? refusal.other : held, "shape"),
        ...cellHighlights(way, "way"),
        ...cellHighlights([...taken, ...left], "focus"),
        ...drawn,
      ],
    };
  });
}

/**
 * The cases of the reasons of a hint, which tells its reasons before the cells they speak of can
 * be named: the letters of those come after the hint's own.
 */
class ReasonCases {
  private readonly told: { joining: string; from: number; count: number; tell: (names: CaseMarks, legend: string) => ContradictionCase[] }[] = [];
  private shapes = false;
  count = 0;

  /** Adds the cases of a refusal, and tells whether it has any. */
  add(refusal: Refusal, joining: string, other: string, room: string, fixed: Fixed): boolean {
    const from = this.count;
    this.count += refusal.cases.length;
    this.shapes ||= refusal.cases.some((c) => !outsized(c));
    this.told.push({ joining, from, count: refusal.cases.length, tell: (names, legend) => refusalCases(refusal, joining, other, room, names, fixed, legend) });
    return refusal.cases.length > 0;
  }

  /**
   * What the hint says of the cases numbered after `from` up to `to` once it has gone through
   * them, up to the stem of its verb, as 「ケース 1〜2 のつなぎ方はどちらもでき」; `also` after a
   * reason told without cases.
   */
  ruledOut(also: boolean, from = 0, to = this.count): string {
    const count = to - from;
    const all = count === 1 ? "" : count === 2 ? "どちらも" : "どれも";
    return `ケース ${count > 1 ? `${from + 1}〜${to}` : to} のつなぎ方${also ? (all ? "も、" : "も") : "は"}${all}でき`;
  }

  /**
   * The cases as a hint goes through them before its message, the first telling of the fills,
   * and what introduces them: `premise`, what the hint says before its reasons, in full
   * sentences, and which ways to join the cases cover. `after` is what the hint says once it has
   * gone through them, without what it has said before them.
   */
  /** `subject` is what is joined, as 「A」, for what going through the cases does. */
  led(places: Places, premise: string, after: string, subject: string): Pick<Deduction, "reasonCases" | "reasonCasesIntro" | "reasonCasesLead" | "afterCases"> {
    const names = places.forCases();
    const groups = this.told.filter((group) => group.count > 0);
    if (groups.length === 0) return {};
    const reasonCases = groups.flatMap((group, i) => group.tell(names, i === 0 ? `${FILLS}。` : ""));
    const numbered = ({ from, count }: { from: number; count: number }) => (count > 1 ? `ケース ${from + 1}〜${from + count}` : `ケース ${from + 1}`);
    const covered =
      groups.length > 1
        ? `つなぎ方を ${this.count} つのケースに分けて、順に確かめます。${groups.map((group) => `${numbered(group)} は ${group.joining}`).join("、")}です`
        : this.count > 1
          ? `${groups[0].joining}にどうなるかを、${this.count} つのケースに分けて順に確かめます`
          : `${groups[0].joining}にどうなるかを、盤面に置いて確かめます`;
    const lead = `${subject}をどの矢印のマスにつなげるか、${this.count > 1 ? `${this.count} つのケースに分けて` : "盤面に置いて"}確かめます`;
    return { reasonCases, reasonCasesIntro: `${premise}${this.shapes ? CONTAINS : ""}${covered}`, reasonCasesLead: lead, afterCases: this.shapes ? after.replace(CONTAINS, "") : after };
  }
}

/** A reason as a hint tells it, without its full stop, and whether the hint goes through cases for it. */
interface Told {
  text: string;
  cased: boolean;
  /** The room it names by a letter, spaced as it goes after 「広がれるマス」. */
  room?: string;
}

/** The reasons a hint goes through no cases for, in full sentences. */
function uncased(reasons: Told[]): string {
  return reasons.flatMap(({ text, cased }) => (cased ? [] : [`${text}。`])).join("");
}

const MISFIT = "大きさや形が、同じ矢印の上のほかのブロックと合わなくなります";

/**
 * The most stops a hint moves a shape through. A stop takes a second or so to look at, and a
 * player follows about twice as many as a text asks to try by hand (`FEW_WAYS`); past that, the
 * stops in the middle are watched no more than a claim is read.
 */
const MOST_SLIDE_STOPS = 2 * FEW_WAYS;

/** A shape in one piece that a block made surely holds and that lies nowhere in the room of the block placed later on its arrow. */
interface Slid {
  /** Whether the shape holds cells the block made holds only as it is in one piece no other way. */
  forced: boolean;
  /** Whether the room is less than its block may spread over, as it keeps off the shape. */
  narrowed: boolean;
  shape: number[];
  room: number[];
  other: number[];
  stops: SlideStop[];
}

/**
 * The shape and the room that tell alone, the one laid over the other at each stop, that the
 * block on an arrow holding `anchor` cannot take the cells `taken`: of those the compiled engine
 * finds, the one told in the fewest words, and of those the one with the fewest stops. None when
 * each makes more stops than a hint moves a shape through, or none, as a room too low or too
 * narrow for the shape is told by that.
 */
function slidOf(problem: EvolminoProblem, state: BoardState, anchor: number, taken: number[]): Slid | null {
  const rows = engineOf(problem).joinedSlides(...boardOf(state), anchor, Uint32Array.from(taken)) as number[][];
  let best: Slid | null = null;
  const rank = ({ forced, narrowed, stops }: Slid) => (Number(forced) + Number(narrowed)) * (MOST_SLIDE_STOPS + 1) + stops.length;
  for (let i = 0; i + 3 < rows.length; i += 4) {
    const [[forced, narrowed], shape, room, other] = rows.slice(i, i + 4);
    const stops = slideStops(problem.grid, shape, room);
    if (stops.length === 0 || stops.length > MOST_SLIDE_STOPS || stops.some(({ off }) => off.length === 0)) continue;
    const found: Slid = { forced: forced === 1, narrowed: narrowed === 1, shape, room, other, stops };
    if (!best || rank(found) < rank(best)) best = found;
  }
  return best;
}

/**
 * What the slide of a block made says beside its stops, in full sentences: what the shape is and
 * why the room has to hold it, in as few words as tell both, as the movement shows the rest.
 * `joined` tells how the block is made, as 「? を B とつなぐ」, and `other` names the block placed.
 * The stops counted are those within the rows and columns the room spans, told as its extent.
 */
function tellSlide({ narrowed, shape, room, stops }: Slid, joined: string, other: string): Slide {
  const within = `${other} が${narrowed ? "黄色の隣を避けて" : ""}広がれる水色の範囲`;
  const laid = stops.length === 1 ? `${within}に置けるのは 1 か所だけで、そこでも × がはみ出します` : `${within}でどうずらしても、× がはみ出します（${stops.length} 通り）`;
  return { message: spaced(`黄色は、${joined}とブロックに必ず入る形で、後にあるブロック ${other} もこの形を含みます。${laid}。`), shape, room, stops };
}

/** A block made that a slide tells of: the block placed later, as the hint names it, and its room where the hint letters it. */
interface SlidBy {
  other: string;
  room: string;
}

/**
 * The blocks made that slides tell of, among those given, each with the sentence telling it:
 * those told by the room of one block share a sentence, where `several` names them together,
 * as 「B と C のどちらとつないでも、できるブロック」, and `one` names a block alone.
 */
function slidTogether(among: number[], slid: (i: number) => SlidBy | null, one: (i: number) => string, several: (among: number[]) => string): { told: Told[]; left: number[] } {
  const groups: (SlidBy & { among: number[] })[] = [];
  const left: number[] = [];
  for (const i of among) {
    const by = slid(i);
    const group = by && groups.find((g) => g.other === by.other && g.room === by.room);
    if (group) group.among.push(i);
    else if (by) groups.push({ ...by, among: [i] });
    else left.push(i);
  }
  return { told: groups.map(({ among, other, room }) => ({ cased: false, text: tellSlid(among.length === 1 ? one(among[0]) : several(among), other, room) })), left };
}

/** What the message of a hint says of the blocks made, named by `made`, that slides tell of by the room of the block `other`, lettered `room` where the hint letters it: a sentence without its full stop. */
function tellSlid(made: string, other: string, room: string): string {
  return spaced(`${made}の形は、どうずらしても、矢印で後にあるブロック ${other} が広がれるマス${room}に収まりません`);
}

/** What a hint filling a shape and a room says of the fills. */
const FILLS = "盤面では、比べるブロックの □ を黄色、広がれるマスを水色で塗っています";

/**
 * The fills for the first of the reasons telling that a shape has no room: the cells known of the
 * earlier block, and the room of the later one. `made` gives per reason the cells known of the
 * block made.
 */
function comparedFills(refusals: Refusal[], made: (i: number) => number[]): Deduction["reasons"] {
  const first = refusals.findIndex(({ kind, numbers }) => kind === "no-room" && !numbers[1]);
  if (first < 0) return [];
  const { numbers, other, room } = refusals[first];
  return [...cellHighlights(room, "room"), ...cellHighlights(numbers[0] ? made(first) : other, "shape")];
}

/** What a guide asks to compare the block made with: the places its reasons name beyond the blocks it may join. */
function comparing(names: string[]): string {
  return names.length > 0 ? `矢印の上のブロックやその広がれるマス（${names.join("、")}）と比べて` : "広がれるマスの数と比べて";
}

/** Why a block cannot be one of its arrow, numbered as `explained_rows` of the compiled engine tells it. */
const WHYS = ["order", "beside", "far", "window", "unbridged", "blocks"] as const;

/** A block as a reason names it: in full where it is first named, and after that. */
interface Subject {
  full: string;
  again: string;
}

const KANA = "[\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Han}]";

/** The text with its labels spaced from the words around them, for texts put together of names that are letters or words. */
function spaced(text: string): string {
  return text
    .replace(new RegExp(`(${KANA})([A-Z?!])(?![A-Za-z])`, "gu"), "$1 $2")
    .replace(new RegExp(`(?<![A-Za-z])([A-Z?!])(${KANA})`, "gu"), "$1 $2")
    .replace(new RegExp(`(${KANA}) (?=${KANA})`, "gu"), "$1")
    .replace(/ {2,}/g, " ");
}

function sizeRange(from: number, to: number): string {
  return from === to ? `${from} マス` : `${from}〜${to} マス`;
}

/** What is told of a block, in sentences without the last full stop, with the fills it speaks of. */
interface ToldWhy {
  text: string;
  fills: Highlight[];
}

/**
 * The clash of two blocks as `tellClash` tells it, of the earlier and the later block as the hint
 * names them, the places it names beyond them lettered by the hint.
 */
function adoptClash(row: number[], places: Places, earlier: Subject, later: Subject): ToldWhy | null {
  const told = tellClash(row);
  if (!told) return null;
  const blocks: Record<string, Subject> = { A: earlier, B: later };
  const letters = [...new Set(told.highlights.flatMap((h) => (h.label && !blocks[h.label] ? [h.label] : [])))];
  const names = new Map(letters.map((l) => [l, places.name(told.highlights.filter((h) => h.label === l).map((h) => h.index))]));
  const text = told.message.replace(/ブロック ([AB])(?![A-Za-z])|(?<![A-Za-z])([A-Z])(?![A-Za-z])/g, (_, block: string, letter: string) => (block ? blocks[block].full : (blocks[letter]?.again ?? names.get(letter) ?? letter)));
  return { text: text.replace(/。$/, ""), fills: told.highlights.filter((h) => !h.label && (h.role === "room" || h.role === "shape")) };
}

/** A candidate that might go right beside a block, with why two such blocks cannot both be where its shape tells it, as `clash_row` of the compiled engine tells it, or nothing. */
type Neighbor = Partner & { clash: number[] };

/** The candidates that might go right beside a block, from the rows `joinedWhy` of the compiled engine gives after its first three. */
function neighborsOf(rest: number[][]): Neighbor[] {
  const others: Neighbor[] = [];
  for (let i = 0; i + 2 < rest.length; i += 3) others.push({ ...partnersOf([rest[i], rest[i + 1]])[0], clash: rest[i + 2] });
  return others;
}

/** What a contradiction says of the blocks of an arrow, before telling that a block has none beside it: a hint of a technique leaves it to the description of the technique. */
const NEIGHBORED = "矢印の上にはブロックが 2 つ以上あり、続くブロックは 1 マスずつ大きくなるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックが必要です。";

/**
 * A block with no block right beside it where it has to have one: on the side a block is placed
 * on, or on either side as an arrow has two blocks. The blocks it names are drawn as `role`, and
 * a shape is filled against a room only when `fills` are free for it. `said` keeps what a hint
 * telling several has said already. With `aside`, the blocks are named as places the message alone
 * speaks of. `ruled` for a hint of a technique whose description tells that a block has one right
 * beside it, one cell smaller or larger, which is then not told again.
 */
function tellBeside(rows: number[][], x: Subject, places: Places, role: Highlight["role"], fillsFree: boolean, said: Set<string>, aside = false, ruled = false): ToldWhy {
  const [[, side, ...own], , nearest, ...rest] = rows;
  const name = (cells: readonly number[]) => (aside ? places.nameAside(cells) : places.name(cells, role));
  const nameCells = (cells: readonly number[]) => (aside ? places.nameApart(cells) : places.name(cells));
  const others = neighborsOf(rest);
  const once = (text: string) => (said.has(text) ? "" : (said.add(text), text));
  const thatSize = side === 0 && ruled ? "1 マス違いの大きさ" : "その大きさ";
  const sizes = tellSizes(sizesOf(own), false);
  const sizesBeside = (more: number) => tellSizes(sizesOf(own.map((size) => size + more).filter((size) => size > 0)), false);
  const lead =
    side === 0
      ? `${ruled ? "" : once(NEIGHBORED)}${x.full}は ${sizes}です`
      : side === 2
        ? `矢印で${x.full}より後にブロック ${name(nearest)} があるので、${x.again}のすぐ後に、${x.again}に □ を 1 つ加えた形のブロックが必要です。${x.again}は ${sizes}なので、すぐ後のブロックは ${sizesBeside(1)}です`
        : `矢印で${x.full}より前にブロック ${name(nearest)} があるので、${x.again}のすぐ前に、${x.again}から □ を 1 つ除いた形のブロックが必要です。${x.again}は ${sizes}なので、すぐ前のブロックは ${sizesBeside(-1)}です`;
  // What the counts tell, each up to the stem of its verb, with how that goes on and how it ends.
  const counts: [stem: string, on: string, end: string][] = [];
  let fills: Highlight[] = [];
  const all = (count: number) => (count === 2 ? "どちらも" : "どれも");
  if (others.some((o) => o.reason === "touch")) counts.push([`□ を置くと${x.again}とつながるマスには、別のブロックを置け`, "ず", "ません"]);
  const blockName = (o: Partner) => name(o.candidate.core);
  const sizedBlocks = others.filter((o) => o.reason === "size" && o.candidate.placed);
  if (sizedBlocks.length === 1) counts.push([`ブロック ${blockName(sizedBlocks[0])} は${sizedBlocks[0].keepsOff ? `、${x.again}の隣を避けると` : ""} ${tellSizes(sizedBlocks[0].candidate.sizes, false)}で、${thatSize}にな`, "らず", "りません"]);
  else if (sizedBlocks.length > 1) counts.push([`ブロック ${listed(sizedBlocks.map(blockName))} は、${sizedBlocks.some((o) => o.keepsOff) ? `${x.again}の隣を避けると` : ""}${all(sizedBlocks.length)}${thatSize}にな`, "らず", "りません"]);
  const sizedCells = others.filter((o) => o.reason === "size" && !o.candidate.placed);
  if (sizedCells.length > 0) counts.push([`矢印のマス ${nameCells(sizedCells.map((o) => o.candidate.cell))} に □ を置いても、${sizedCells.some((o) => o.keepsOff) ? "互いの隣を避けると、" : ""}${thatSize}のブロックにはな`, "らず", "りません"]);
  // A hint of a technique tells them in one sentence with the size of the block.
  const brief = side === 0 && ruled;
  const parts = brief ? (counts.length > 0 ? [counts.map(([stem, on, end], k) => `${stem}${k < counts.length - 1 ? on : end}`).join("、")] : []) : counts.map(([stem, , end]) => `${stem}${end}`);
  const shaped = others.filter((o) => o.reason === "shape");
  const [one] = shaped;
  const subject = (o: Partner): Subject => {
    const made = o.candidate.placed ? `ブロック ${blockName(o)}` : `${nameCells([o.candidate.cell])} に □ を置いてできるブロック`;
    return { full: made, again: o.candidate.placed ? blockName(o) : made };
  };
  const self: Subject = /^[A-Z]$/.test(x.again) ? x : { full: x.again, again: x.again };
  const adopted = shaped.length === 1 && one.clash.length > 0 && fillsFree ? adoptClash(one.clash, places, one.after ? self : subject(one), one.after ? subject(one) : self) : null;
  if (adopted) {
    parts.push(`${one.candidate.placed ? "" : "矢印のマス "}${subject(one).full}は、大きさが合っても、形が合いません。${adopted.text}`);
    fills = adopted.fills;
  } else if (shaped.length > 0) {
    const blocks = shaped.filter((o) => o.candidate.placed).map(blockName);
    const cells = shaped.filter((o) => !o.candidate.placed).map((o) => o.candidate.cell);
    const named = [...(blocks.length > 0 ? [`ブロック ${listed(blocks)} `] : []), ...(cells.length > 0 ? [`矢印のマス ${nameCells(cells)} に □ を置いてできるブロック`] : [])];
    parts.push(`${named.join("や、")}は、大きさが合っても、${x.again}とは、片方をそのままずらしてもう片方に重ねられる形になりません`);
  }
  if (parts.length === 0) parts.push("矢印の上のほかのマスには、別のブロックを置けません");
  return { text: brief && counts.length > 0 ? `${lead.replace(/です$/, "ですが")}、${parts.join("。")}` : `${lead}。しかし、${parts.join("。")}`, fills };
}

/**
 * A later block too large for the blocks that may lie between it and an earlier one. The arrow
 * cells between them that a square would join to one of the two hold no block of their own, and
 * are told as left out by that.
 */
function tellFar(rows: number[][], first: Subject, second: Subject, places: Places, closed: boolean, keepsOff: boolean): ToldWhy {
  const [[, most, room, least, secondIsMade, joins, how], , , between] = rows;
  const joined = [first.again, second.again, "そのどちらか"][joins - 1];
  const apart = joined ? `で、□ を置いても${joined}とつながらない矢印のマスは` : "で □ を置ける矢印のマスは";
  const cells = between.length > 0 ? places.name(between) : "";
  const counted =
    between.length === 0
      ? `${apart}ないので、間にブロックは置けません`
      : `${apart} ${cells} ${how === 0 ? `の ${room} マスだけな` : `だけで、${how === 1 ? "隣り合うマス" : "隣り合うマスや、同じ □ に接するマス"}は 1 つのブロックになる`}ので、間に置けるブロックは多くても ${room} つです`;
  return {
    text:
      `${keepsOff ? `${second.full}の隣を避けると、` : ""}${first.full}は${closed ? ` ${most} マスで、これ以上広がれません` : `広がっても ${most} マスまでです`}。${first.again}と${keepsOff ? second.again : second.full}の間${counted}。` +
      `続くブロックは 1 マスずつ大きくなるので、${second.again}は ${most + 1 + room} マス以下になるはずです。しかし、${second.again}は${secondIsMade ? ` ${least} マス以上になります` : `すでに ${least} マスあります`}`,
    fills: [],
  };
}

/**
 * Two blocks one right after the other whose shapes go together only at sizes one of them cannot
 * have; `by` is the block that tells its bound, when another does, and `made` whether that block
 * is yet to be made.
 */
function tellWindow(rows: number[][], first: Subject, second: Subject, by: Subject | null, made: boolean): ToldWhy {
  const [[, ofSecond, low, limit, told, bound, between, own, , keepsOff]] = rows;
  const block = ofSecond ? second : first;
  const counted = between > 0 ? `間のブロック ${between} つの分も合わせて、` : "";
  const bounded =
    told === 2 && by
      ? low
        ? `${by.full}は ${bound} マス以上${made ? "になる" : "ある"}ので、そのすぐ前の${block.full}は ${own} マス以上になります`
        : `${by.full}は広がっても ${bound} マスまでなので、そのすぐ次の${block.full}は ${own} マス以下になります`
      : told && by
        ? `${keepsOff ? `${block.full}の隣を避けると、` : ""}${by.full}は${low ? ` ${bound} マス以上${keepsOff ? "になる" : "ある"}` : `広がっても ${bound} マスまでな`}ので、` +
          `矢印でそれより${low ? "後" : "前"}にある${keepsOff ? block.again : block.full}は、${counted}${own} マス${low ? "以上" : "以下"}になります`
        : low
          ? `${block.full}は ${own} マス以上${made ? "になります" : "あります"}`
          : `${block.full}は広がっても ${own} マスまでです`;
  const when = `${block.again}が ${limit} マス${low ? "以下" : "以上"}のときだけです`;
  const fitted = ofSecond
    ? `${second.again}を、そのすぐ前の${first.full}に □ を 1 つ加えた形にできるのは、${when}`
    : `${first.again}のすぐ次の${second.full}を、${first.again}に □ を 1 つ加えた形にできるのは、${when}`;
  return { text: `${bounded}。しかし、${fitted}`, fills: [] };
}

/**
 * Why the block made by joining squares to an arrow cell or a block on an arrow, named in `full`,
 * cannot be a block of its arrow, from the rows `joinedWhy` of the compiled engine gives; null
 * when they tell nothing a hint can say of that block.
 */
function tellJoined(rows: number[][], full: string, places: Places, fillsFree: boolean, said: Set<string>, aside = false, ruled = false): ToldWhy | null {
  if (rows.length === 0) return null;
  const made: Subject = { full, again: "そのブロック" };
  const block = (cells: number[]): Subject => {
    const label = places.name(cells);
    return { full: `ブロック ${label}`, again: label };
  };
  switch (WHYS[rows[0][0]]) {
    case "beside":
      return tellBeside(rows, made, places, "reason", fillsFree, said, aside, ruled);
    case "far": {
      const secondIsMade = rows[0][4] === 1;
      return tellFar(rows, secondIsMade ? block(rows[1]) : made, secondIsMade ? made : block(rows[2]), places, false, secondIsMade);
    }
    case "window": {
      const of = (role: number, cells: number[]) => (rows[0][8] === role ? made : cells.length > 0 ? block(cells) : null);
      const by = of(2, rows[3]);
      return tellWindow(rows, of(0, rows[1])!, of(1, rows[2])!, by, rows[0][8] === (rows[0][4] === 0 ? rows[0][1] : 2));
    }
    default:
      return null;
  }
}

/**
 * From how many cells more than the two it joins a block is told as far to join: by that count,
 * with a way that short filled, in place of the shape it does not go with.
 */
// Not lower: a player judging 62 such blocks wanted none of 5 cells more or over checked, but 19 of the 32 with fewer. Provisional, as one player's judgement.
const FAR_JOIN = 5;

/**
 * A block a hint makes by joining cells to the block of the arrow cell `anchor`, or of the block on
 * an arrow that holds it: per cell the hint decides alike, the cells joined, the first of which
 * is the one to reach.
 */
interface Join {
  anchor: number;
  taken: number[][];
}

/**
 * The blocks made, among those of which a hint has no reason a player checks, that it tells
 * without their shapes: those that would be one block with any block right before or right after
 * them on their arrow, those far to join, with the cells the nearest of them has at least beyond
 * the two it joins and which that is, and of the others those that go with none of these blocks
 * by its size where they keep apart. Of those a hint tells by one name, all or none.
 */
interface Sorted {
  touching: number[];
  far: number[];
  way: number[];
  /** Whether that way takes in squares already on the board. */
  takesIn: boolean;
  nearest: number;
  sized: number[];
  /** Per block of those, what is told of the blocks that might go right beside it. */
  beside: Map<number, Beside>;
}

/**
 * What holds of the blocks that might go right beside a block made, none of which does: whether
 * some would be one block with it, and whether a block on the arrow is among them, past which
 * the cells of the arrow are not looked at.
 */
interface Beside {
  touches: boolean;
  placed: boolean;
  /** Whether it has to be told of some that they and it keep off each other. */
  keepsOff: boolean;
}

const NONE_SORTED: Sorted = { touching: [], far: [], way: [], takesIn: false, nearest: -1, sized: [], beside: new Map() };

function sortedJoins(problem: EvolminoProblem, state: BoardState, joins: Join[], among: number[], oneName: number[] = []): Sorted {
  const engine = engineOf(problem);
  const board = boardOf(state);
  const beside = ({ anchor, taken }: Join): (Beside & { sized: boolean }) | null => {
    const told = { touches: false, placed: false, keepsOff: false, sized: false };
    for (const cells of taken) {
      const [head, , , ...others] = engine.joinedWhy(...board, anchor, Uint32Array.from(cells)) as number[][];
      if (!head || WHYS[head[0]] !== "beside" || head[1] !== 0 || others.length === 0) return null;
      const partners = others.filter((_, i) => i % 3 === 0);
      const reasons = partners.map((row) => MISMATCHES[row[2]]);
      if (reasons.includes("shape")) return null;
      told.touches ||= reasons.includes("touch");
      told.sized ||= reasons.includes("size");
      told.placed ||= partners.some((row) => row[0] === 1);
      told.keepsOff ||= partners.some((row) => row[4] === 1);
    }
    return told;
  };
  const shortest = ({ anchor, taken }: Join): number[] => {
    let way: number[] | null = null;
    for (const cells of taken) {
      const [known, ...found] = engine.joinedWay(...board, anchor, Uint32Array.from(cells));
      if (!known) return [];
      if (!way || found.length < way.length) way = found;
    }
    return way ?? [];
  };
  // Those told by one name are told apart from the others only all together.
  const whole = (found: number[]) => (oneName.every((i) => found.includes(i)) ? found : found.filter((i) => !oneName.includes(i)));
  const besides = new Map(among.map((i) => [i, beside(joins[i])]));
  const touching = whole(among.filter((i) => besides.get(i)?.sized === false));
  const ways = new Map(among.filter((i) => !touching.includes(i)).map((i) => [i, shortest(joins[i])]));
  const far = whole(among.filter((i) => (ways.get(i)?.length ?? 0) >= FAR_JOIN));
  const nearest = far.reduce((best, i) => (best < 0 || ways.get(i)!.length < ways.get(best)!.length ? i : best), -1);
  const sized = whole(among.filter((i) => besides.get(i)?.sized && !far.includes(i)));
  const way = ways.get(nearest) ?? [];
  return { touching, far, way, takesIn: way.some((cell) => state.cells[cell] === SQUARE), nearest, sized, beside: new Map([...touching, ...sized].map((i) => [i, besides.get(i)!])) };
}

/**
 * What a hint says of the blocks far to join, in sentences without the last full stop: `names`
 * tells them, `nearest` the nearest when they are several with names of their own, `joining`
 * that they are joined, as 「A とつなぐと」, `joined` that they are once more, as 「A を B までつなぐと」,
 * and `beside` the blocks that then have to go with them. The cells of the way filled are those the
 * block made has beyond the two joined, the squares the way takes in among them (`takesIn`), which
 * are not to place. That none goes with them is told as what holds, not as what their being far shows.
 */
function tellFarJoins(names: string, count: number, nearest: string | null, { way, takesIn }: Sorted, joining: string, joined: string, beside = "同じ矢印の上で前後に並ぶブロック"): string {
  const least = count === 1 ? "" : `いちばん近い${nearest === null ? "もの" : ` ${nearest} `}でも、`;
  return spaced(`${names}は、${joining}、${least}薄い黄色で示したように、${takesIn ? "すでにある □ も含めて" : ""}少なくとも ${way.length} マス増えます。${joined}、${beside}にも、それに合わせた大きさと形が要りますが、合うものはありません`);
}

/**
 * What a hint says of the blocks that leave none to go right beside them, each kind in a sentence
 * without its full stop: `joined` tells that those given are made in whichever way, as
 * 「A を B までどうつないでも」. The arrow cells that may hold a square are all told of where no block
 * on the arrow lies among those looked at, and only those up to such a block otherwise.
 */
function tellNoneBeside({ touching, sized, beside }: Sorted, joined: (among: number[], however: boolean) => string, left: number[] = []): Told[] {
  const told = (text: string) => ({ cased: false, text: spaced(text) });
  const bySize = sized.filter((i) => !left.includes(i));
  const some = (holds: (told: Beside) => boolean) => bySize.some((i) => holds(beside.get(i)!));
  const touches = some((b) => b.touches) ? "できるブロックに接するか、" : "";
  const apart = some((b) => b.keepsOff) ? "互いの隣を避けると " : "";
  const others = some((b) => b.placed)
    ? `同じ矢印でそのすぐ前やすぐ後に来るブロックや □ を置けるマスは、${touches}${apart}1 マス違いの大きさのブロックにならない`
    : `同じ矢印でほかに □ を置けるマスは、${touches}□ を置いても${apart ? `、${apart}` : " "}1 マス違いの大きさのブロックにならない`;
  return [
    ...(touching.length === 0 ? [] : [told(`${joined(touching, true)}、できるブロックは同じ矢印でほかに □ を置けるマスすべてに接するので、前後に続くブロックを置けません`)]),
    ...(bySize.length === 0 ? [] : [told(`${joined(bySize, true)}、${others}ので、前後に続くブロックを置けません`)]),
  ];
}

/** Whether the blocks made are told apart from the others. */
function sortsSome({ touching, far, sized }: Sorted): boolean {
  return touching.length + far.length + sized.length > 0;
}

/** Those told with the others. */
function unsorted(among: number[], { touching, far, sized }: Sorted): number[] {
  return among.filter((i) => !touching.includes(i) && !far.includes(i) && !sized.includes(i));
}

/** Whether the reason tells only that the shape of the block does not go with the block right beside it, with no cases to check it by. */
function unshaped({ kind, cases }: Refusal): boolean {
  return kind === "not-next-shape" && cases.length === 0;
}

/** Whether the reason tells of a shape that has no room in another or does not go with it, with neither a measure nor cases to check it by. */
function unmeasured({ kind, numbers, cases }: Refusal): boolean {
  return cases.length === 0 && (kind === "not-next-shape" || (kind === "no-room" && (numbers[1] !== 0 || numbers[2] === 0)));
}

/**
 * What `count` tells in place of what `tell` tells, when a count tells anything: `tell` goes
 * first, as the places it names are reasons of the hint either way. `missed` is told when none does.
 */
function countedInstead(said: Set<string>, tell: () => Told, count: (() => Told | null) | null, missed?: () => void): Told {
  const reset = (to: Set<string>) => {
    said.clear();
    for (const text of to) said.add(text);
  };
  const before = new Set(said);
  const told = tell();
  if (!count) return told;
  const after = new Set(said);
  reset(before);
  const counted = count();
  if (counted) return counted;
  reset(after);
  missed?.();
  return told;
}

/** Whether the reason names the block that goes right beside the block made. */
function namesNext({ kind, other }: Refusal): boolean {
  return kind === "not-next-shape" && other.length > 0;
}

/** That something holds of any of several blocks just named, as 「どちらにつないでも」, with the particle of what they are joined by: in whichever way, with `however`. */
function whicheverOf(count: number, by: string, however = false): string {
  return `${count === 2 ? "どちら" : "どれ"}${by}${however ? "どう" : ""}つないでも`;
}

/**
 * What goes right beside the blocks far to join, where the reason of each names it: the block
 * for one, and for several a sentence telling first which go with which. `name` letters a block.
 */
function nextToFar(far: number[], why: Refusal[], names: string[], name: (cells: number[]) => string): { pairs: Told[]; beside?: string } {
  if (far.length === 0 || !far.every((i) => namesNext(why[i]))) return { pairs: [] };
  if (far.length === 1) return { pairs: [], beside: `矢印でそのすぐ${why[far[0]].numbers[0] ? "次" : "前"}のブロック ${name(why[far[0]].other)} ` };
  const pairs = [...new Set(far.map((i) => [names[i], name(why[i].other)].sort().join(" と ")))];
  return { pairs: [{ cased: false, text: `${pairs.join("、")} は、${pairs.length > 1 ? "それぞれ" : ""}同じ矢印の上で前後に続きます` }], beside: "前後に続く相手" };
}

/** Whether the rows `joinedWhy` gives tell of a block by the sizes of those that might go right beside it and by those it would be one block with, none by its shape. */
function besideByCounts(rows: number[][]): boolean {
  const [head, , , ...others] = rows;
  return !!head && WHYS[head[0]] === "beside" && others.every((row, i) => i % 3 !== 0 || MISMATCHES[row[2]] !== "shape");
}

/**
 * The contradiction of an arrow that cannot hold its blocks, where no two of them tell it, from
 * the rows `arrowWhy` of the compiled engine gives: by one block and what would go beside it,
 * or else by the two blocks no blocks lead between, or by the blocks of the arrow alone.
 */
export function tellArrow(problem: EvolminoProblem, rows: number[][]): Pick<Contradiction, "message" | "highlights"> | null {
  if (rows.length === 0) return null;
  const places = new Places();
  const block = (cells: number[]): Subject => {
    const label = places.name(cells, "error");
    return { full: `ブロック ${label}`, again: label };
  };
  const tell = (): ToldWhy | null => {
    switch (WHYS[rows[0][0]]) {
      case "beside":
        return tellBeside(rows, block(rows[1]), places, "error", true, new Set());
      case "far":
        return tellFar(rows, block(rows[1]), block(rows[2]), places, rows[0][1] === rows[1].length, false);
      case "window":
        return tellWindow(rows, block(rows[1]), block(rows[2]), rows[3].length > 0 ? block(rows[3]) : null, false);
      case "unbridged": {
        const [[, fewest, , a, a2, b, b2], first, second, between] = rows;
        const [x, y] = [block(first), block(second)];
        if (between.length === 0) return { text: `矢印で${x.full}のすぐ次の${y.full}を、${x.again}に □ を 1 つ加えた形にできません`, fills: [] };
        const cells = places.name(between);
        const count = b - a - 1;
        if (a === a2 && b === b2 && count >= 1) {
          const needed = count === 1 ? `${a + 1} マスのブロックがちょうど 1 つ` : `${a + 1} マスから ${b - 1} マスまで 1 マスずつ大きくなるブロックがちょうど ${count} つ`;
          return {
            text:
              `${x.full}は ${a} マス、${y.full}は ${b} マスで、どちらもこれ以上広がれません。矢印の上で続くブロックは 1 マスずつ大きくなるので、${x.again}と${y.again}の間に、${needed}必要です。` +
              `しかし、間の矢印のマス ${cells} に □ をどう置いても、前のブロックに □ を 1 つ加えた形で${x.again}から${y.again}まで続くようにはできません`,
            fills: [],
          };
        }
        const gap = fewest >= 1 ? `。${y.again}は${x.again}より ${fewest + 1} マス以上大きいので、間に少なくとも ${fewest} つのブロックが必要です` : "";
        return {
          text:
            `矢印の上で続くブロックは、前のブロックに □ を 1 つ加えた形になります。${x.full}は ${sizeRange(a, a2)}、${y.full}は ${sizeRange(b, b2)}です${gap}。` +
            `しかし、${x.again}と${y.again}の間の矢印のマス ${cells} に □ をどう置いても${fewest >= 1 ? "" : "、置かなくても"}、${x.again}から${y.again}までそのように続くようにはできません`,
          fills: [],
        };
      }
      case "blocks": {
        const [[, arrow], ...cores] = rows;
        if (cores.length === 0) return { text: "矢印 A の上には、大きさと形の合うブロックを 2 つ置けません", fills: labeled("A", cellHighlights(problem.arrows[arrow], "error")) };
        const names = cores.map((core) => block(core).again);
        return {
          text:
            cores.length === 1
              ? `矢印の上のブロック ${names[0]} のすぐ前にもすぐ後にも、大きさと形の合うブロックを続けて置けません`
              : `矢印の上のブロック ${listed(names)} の間やその前後に □ をどう置いても、前のブロックに □ を 1 つ加えた形で続くように並べられません`,
          fills: [],
        };
      }
      default:
        return null;
    }
  };
  if (WHYS[rows[0][0]] === "order") return tellClash(rows[1]);
  const told = tell();
  if (!told) return null;
  const message = spaced(`${told.text}。`);
  const { retell, relabel } = lettersAsRead([message], places.highlights(), true);
  return { message: retell(message), highlights: [...told.fills, ...relabel(places.highlights())] };
}

/**
 * The contradiction of a block off the arrows that no arrow cell takes, told by why each arrow cell
 * it reaches does not, from the rows `noFitWhy` of the compiled engine gives: one by one where
 * they are few, the block made by each named where no reason is told of it; null when it reaches none.
 */
export function tellNoFit(
  problem: EvolminoProblem,
  state: BoardState,
  piece: number[],
  [[count], ...rows]: number[][],
): Pick<Contradiction, "message" | "highlights" | "reasonCases" | "reasonCasesIntro" | "afterCases"> | null {
  const reached = rows.slice(0, count).map(([placed, ...cells]) => ({ placed: placed === 1, cells }));
  const found = rows.slice(count).map(refusalOf);
  if (reached.length === 0) return null;
  const kinds = reached.every((x) => x.placed) ? "矢印のマスを含むブロック" : reached.some((x) => x.placed) ? "矢印のマスや、それを含むブロック" : "矢印のマス";
  const marked = cellHighlights(piece, "error").map((h, i) => (i === 0 ? { ...h, label: "!" } : h));
  const joined = reached.map((x) => ({ anchor: x.cells[0], taken: [piece] }));
  const all = reached.map((_, i) => i);
  if (reached.length > FEW_WAYS) {
    // Too many to tell one by one, those told alike share a letter.
    const sorted = sortedJoins(problem, state, joined, all);
    const { far, touching, sized, way } = sorted;
    const groups = [far, touching, sized, unsorted(all, sorted)].map((among, kind) => ({ among, kind })).filter(({ among }) => among.length > 0);
    const letters = groups.map((_, k) => String.fromCharCode("A".charCodeAt(0) + k));
    const told = groups.map(({ among, kind }, k) => {
      const joined = (however: boolean) => (among.length === 1 ? `${letters[k]} と${however ? "どうつないでも" : "つなぐと"}` : `${groups.length === 1 ? "" : `${letters[k]} の`}${whicheverOf(among.length, "と", however)}`);
      const any = joined(false);
      const text =
        kind === 0
          ? tellFarJoins(`${letters[k]} `, among.length, null, sorted, "! のブロックとつなぐと", any)
          : kind === 3
            ? `${any}、できるブロックの${MISFIT}`
            : tellNoneBeside({ ...sorted, touching: kind === 1 ? among : [], sized: kind === 2 ? among : [] }, (_, however) => joined(however))[0].text;
      return k === 0 ? `しかし、${text}` : text;
    });
    // Told apart, each block carries its letter once: on all its cells, the letter would name the cell assumed with the block it is of.
    const drawn = (k: number, cells: number[]) =>
      groups.length === 1 ? labeled(letters[k], cellHighlights(cells, "reason")) : cellHighlights(cells, "reason").map((h, i) => (i > 0 ? h : { ...h, label: letters[k], ...(cells.length > 1 ? { rest: cells.slice(1) } : {}) }));
    return {
      message: spaced(`! のブロックは、矢印のマスを含むまで広がるので、${kinds} ${listed(letters)} のどれかとつながります。${told.join("。")}。`),
      highlights: [...cellHighlights(way, "way"), ...marked, ...groups.flatMap(({ among }, k) => among.flatMap((i) => drawn(k, reached[i].cells)))],
    };
  }
  const refusals = found.map((refusal, i) => toldRefusal(problem, state, refusal, reached[i].cells[0], piece, -1, true));
  const places = new Places();
  const rooms: Rooms = { of: new Map(), cells: new Set() };
  const said = new Set<string>();
  const names = reached.map((x) => places.name(x.cells));
  const cases = new ReasonCases();
  // ! is drawn on the first cell of the block.
  const fixed: Fixed = (cell) => (cell !== piece[0] ? undefined : piece.length === 1 ? "!" : null);
  const fills: Highlight[] = comparedFills(refusals, (i) => [...piece, ...reached[i].cells]);
  const compared = fills.length > 0;
  const besides = refusals.map((refusal, i) => (vague(refusal) ? (engineOf(problem).joinedWhy(...boardOf(state), reached[i].cells[0], Uint32Array.from(piece)) as number[][]) : []));
  const toldBeside = (i: number) => besides[i].length > 0 && ["beside", "far", "window"].includes(WHYS[besides[i][0][0]]);
  const sorted = sortedJoins(problem, state, joined, all.filter((i) => (vague(refusals[i]) ? !toldBeside(i) : unshaped(refusals[i]))));
  const next = nextToFar(sorted.far, refusals, names, (cells) => places.name(cells));
  const any = (among: number[], however = false) =>
    among.length === 1
      ? `! のブロックを ${names[among[0]]} と${however ? "どうつないでも" : "つなぐと"}`
      : among.length === reached.length
        ? whicheverOf(among.length, "と", however)
        : `${listed(among.map((i) => names[i]))} の${whicheverOf(among.length, "と", however)}`;
  const dismissed: Told[] = [
    ...next.pairs,
    ...(sorted.far.length > 0
      ? [{ cased: false, text: tellFarJoins(`${listed(sorted.far.map((i) => names[i]))} `, sorted.far.length, names[sorted.nearest], sorted, "! のブロックとつなぐと", sorted.far.length === 1 ? any(sorted.far) : whicheverOf(sorted.far.length, "と"), next.beside) }]
      : []),
    ...tellNoneBeside(sorted, any),
  ];
  const counts = new Counts(problem, state, places, rooms, said);
  const each = unsorted(all, sorted).map((i): Told => {
    const refusal = refusals[i];
    const counted =
      vague(refusal) || unmeasured(refusal)
        ? counts.tell(reached[i].cells[0], piece, found[i], { full: `${names[i]} とつないだブロック`, joins: `! のブロックを ${names[i]} とつなぐと` }, names[i], fixed)
        : null;
    if (counted) return counted;
    if (vague(refusal)) {
      const told = tellJoined(besides[i], `${names[i]} とつないだブロック`, places, fills.length === 0, said);
      if (told) fills.push(...told.fills);
      return { cased: false, text: spaced(told ? told.text : `${names[i]} とつないだブロックは、同じ矢印の上のほかのブロックと、前のブロックに □ を 1 つ加えた形で続くように並べられません`) };
    }
    const other = refusal.other.length > 0 ? places.name(refusal.other) : "";
    const room = roomName(places, rooms, refusal, refusal.numbers[0] ? other : names[i]);
    const cased = cases.add(refusal, `! のブロックを ${names[i]} とつなぐとき`, other, room, fixed);
    return { cased, text: tellRefusal(refusal, `${names[i]} とつないだブロック`, names[i], other, room, said, markBy(fixed, (cell) => places.name([cell]))) };
  });
  const why = [...dismissed, ...each];
  const joins = `! のブロックは、矢印のマスを含むまで広がるので、${kinds} ${listed(names)} ${reached.length === 1 ? "" : reached.length === 2 ? "のどちらか" : "のどれか"}とつながります。`;
  const message = `${joins}${why.map(({ text }) => text).join("。")}。${compared ? `${FILLS}。` : ""}`;
  const direct = uncased(why);
  const joinsNone = `! のブロックは ${reached.length === 1 ? `${names[0]} とつなげません` : `${listed(names)} の${reached.length === 2 ? "どちら" : "どれ"}ともつなげません`}`;
  const { reasonCases, reasonCasesIntro, reasonCasesLead, afterCases } = cases.led(places, joins, `${direct}${cases.ruledOut(direct !== "")}ないので、${joinsNone}。`, "! のブロック");
  const read = [...(reasonCasesIntro === undefined ? [] : [reasonCasesIntro]), ...(reasonCasesLead === undefined ? [] : [reasonCasesLead]), ...(reasonCases ?? []).map((c) => c.message), ...(afterCases === undefined ? [] : [afterCases]), message];
  const { retell, relabel } = lettersAsRead(read, [...places.highlights(), ...places.aside(), ...(reasonCases ?? []).flatMap((c) => c.highlights)], true);
  return {
    message: retell(message),
    highlights: [...fills, ...cellHighlights(sorted.way, "way"), ...marked, ...relabel([...places.highlights(), ...places.aside()])],
    reasonCases: reasonCases?.map((c) => ({ ...c, message: retell(c.message), highlights: relabel(c.highlights) })),
    ...(reasonCasesIntro === undefined ? {} : { reasonCasesIntro: retell(reasonCasesIntro) }),
    ...(reasonCasesLead === undefined ? {} : { reasonCasesLead: retell(reasonCasesLead) }),
    ...(afterCases === undefined ? {} : { afterCases: retell(afterCases) }),
  };
}

/** Why two blocks on an arrow cannot both be, numbered as `Clash` of the compiled engine tells it. */
const CLASHES = ["outgrown", "overgrown", "no-room", "less-one", "untold", "gap"] as const;

/**
 * The contradiction of two blocks on an arrow whose sizes or shapes do not go together, told by
 * what a player checks on the board, from the row `brokenWhy` of the compiled engine gives: the
 * earlier block is A and the later B, and where a shape is laid in a room, the shape and the room
 * are filled. Null when the row names no two blocks, or tells no reason for two blocks apart.
 */
export function tellClash(row: number[]): Pick<Contradiction, "message" | "highlights"> | null {
  if (row.length === 0) return null;
  const [told, next, ...rest] = row;
  const numbers = rest.splice(0, 5);
  const [earliers, laters, rooms, marked] = rest.splice(0, 4);
  const [earlier, later, room, marks] = [rest.splice(0, earliers), rest.splice(0, laters), rest.splice(0, rooms), rest.splice(0, marked)];
  const kind = CLASHES[told];
  if (kind === "gap") {
    return {
      message: `B は A のすぐ次のブロックなので、A よりちょうど 1 マスだけ大きくなるはずです。しかし、A は ${tellSizes(sizesOf(room), false)}、B は ${tellSizes(sizesOf(marks), false)}にしかなりません。`,
      highlights: [...letteredOnce(earlier, "A", 0), ...letteredOnce(later, "B", 0)],
    };
  }
  // The block the room is of, and the block whose shape is laid in it.
  const [owner, ownerName, shape, shapeName] = kind === "less-one" ? [earlier, "A", later, "B"] : [later, "B", earlier, "A"];
  const spread = room.filter((c) => !owner.includes(c));
  const closed = spread.length === 0;
  // The cells a measure speaks of are lettered while the block they are of keeps a cell for its own letter.
  const named = shape.some((c) => !marks.includes(c)) ? marks.map((_, i) => String.fromCharCode("C".charCodeAt(0) + (closed ? 0 : 1) + i)) : [];
  const space = closed ? `これ以上広がれないブロック ${ownerName} ` : `${ownerName} が広がれるマス C `;
  const legend = `盤面では、${shapeName} の □ を黄色、${closed ? `${ownerName} の □ ` : `${ownerName} が広がれるマス C `}を水色で塗っています。`;
  const tell = (): string | null => {
    switch (kind) {
      case "outgrown": {
        const [between, least, most] = numbers;
        const counted = between > 0 ? `間のブロック ${between} つの分も合わせて、` : "";
        const limit = most === later.length ? `B は ${most} マスで、これ以上広がれません` : `B は広がっても ${most} マスまでです`;
        return `A は ${least} マス以上あるので、矢印でそれより後にあるブロック B は、${counted}${least + 1 + between} マス以上になるはずです。しかし、${limit}。`;
      }
      case "overgrown": {
        const [most, least] = numbers;
        return most === earlier.length
          ? `A は ${most} マスで、これ以上広がれないので、矢印でそのすぐ次のブロック B は、ちょうど ${most + 1} マスになるはずです。しかし、B はすでに ${least} マスあります。`
          : `A は広がっても ${most} マスまでなので、矢印でそのすぐ次のブロック B は、${most + 1} マス以下になるはずです。しかし、B はすでに ${least} マスあります。`;
      }
      case "no-room":
        return numbers[0] < 0
          ? `${CONTAINS}しかし、後にあるブロック B ${closed ? "はこれ以上広がれず、その中" : "が広がれるマス C "}には、前にあるブロック A の形をそのままずらして収める場所がありません。${legend}`
          : `${CONTAINS}${tellMeasure(numbers, "前にあるブロック A ", closed ? space : `後にあるブロック ${space}`, named).replace("には、広がれるマスがありません", closed ? "には、□ がありません" : "$&")}。${legend}`;
      case "less-one":
        return numbers[0] < 0
          ? `B は A のすぐ次のブロックなので、B の □ は、1 つを除いて、A をそのままずらした形に含まれます。しかし、${space}には、B の □ からどの 1 つを除いても、残りをそのままずらして収める場所がありません。${legend}`
          : `${tellLessOne(numbers, "B ", "A ", space)}。${legend}`;
      default:
        return next ? "矢印で A のすぐ次のブロック B を、A に □ を 1 つ加えた形にできません。" : null;
    }
  };
  const message = tell();
  if (message === null) return null;
  const filled = kind === "no-room" || kind === "less-one";
  const block = (cells: number[], label: string) => letteredOnce(cells, label, Math.max(0, cells.findIndex((c) => !marks.includes(c))));
  return {
    message,
    highlights: [
      ...(filled ? [...cellHighlights(room, "room"), ...cellHighlights(shape, "shape"), ...(closed ? [] : roomLabeled("C", spread))] : []),
      ...block(earlier, "A"),
      ...block(later, "B"),
      ...named.flatMap((label, i) => labeled(label, cellHighlights([marks[i]], "reason"))),
    ],
  };
}


/**
 * By what count a room does not hold a shape: how many rows or columns the shape spans against
 * those of the room, or how many cells each has on end; `less` for the shape of a block less a
 * square, laid in the room of the block right before it.
 */
interface Span {
  kind: "rows" | "columns" | "row-run" | "column-run";
  less: boolean;
  needs: number;
  has: number;
}

/** The count by which two blocks cannot both be, where a clash as `clash_row` of the compiled engine gives it is told by one. */
function spanOf(row: number[]): Span | null {
  if (row.length === 0) return null;
  const [told, , measure, a, b, c] = row;
  if (CLASHES[told] === "no-room" && measure >= 0 && measure < 4) return { kind: YARDSTICKS[measure] as Span["kind"], less: false, needs: a, has: b };
  const lessOne = LESS_ONE[measure - YARDSTICKS.length];
  if (CLASHES[told] === "less-one" && (lessOne === "rows" || lessOne === "columns")) return { kind: lessOne, less: true, needs: b, has: c };
  return null;
}

function spanWords({ kind }: Span): { along: string; size: string; run: boolean } {
  const rows = kind === "rows" || kind === "column-run";
  return { along: rows ? "縦" : "横", size: rows ? "高さ" : "幅", run: kind === "row-run" || kind === "column-run" };
}

/** How far the shape reaches at least, as what is said of it: ending the sentence, or going on. */
function tellNeeds(span: Span, ends: boolean): string {
  const { along, size, run } = spanWords(span);
  if (run) return `${along}に ${span.needs} マス並${ends ? "びます" : "び"}`;
  return `${span.less ? "、□ を 1 つ除いても" : "少なくとも"}${along}に ${span.needs} マス分の${size}があ${ends ? "ります" : "り"}`;
}

/** How far a block spreads at most, as what is said of it or of the cell it is placed on: ending the sentence, or going on. */
function tellHas(span: Span, ends: boolean): string {
  const { along, run } = spanWords(span);
  if (run) return `${along}に並ぶのは ${span.has} マスまで${ends ? "です" : "で"}`;
  return `${along}に ${span.has} マス分までしか広がれ${ends ? "ません" : "ず"}`;
}

/**
 * A block made, as a reason telling it by a count names it: in full, as 「A を B までつないだブロック」,
 * and that it is made, as 「A を B までつなぐと」.
 */
interface Made {
  full: string;
  joins: string;
}

/**
 * What a count tells of a block made. `beside` where it is told by the arrow cells that might
 * hold the block right beside it: what is said of the block made, and the sentence after it,
 * for a hint to tell the blocks of which both are the same together.
 */
type Counted = Told & { beside?: [needs: string, others: string]; refused?: { refusal: Refusal; other: string; room: string } };

/**
 * Tells blocks a hint makes, of which it has no one reason to tell, by a count where one tells
 * of them: how many cells they have, or how many rows or columns they span against those the
 * block right beside them may spread over. The places it names are those the message alone
 * speaks of, so that the hint rests on the same reasons with or without it.
 */
class Counts {
  private readonly problem: EvolminoProblem;
  private readonly state: BoardState;
  private readonly places: Places;
  private readonly rooms: Rooms;
  private readonly said: Set<string>;
  /** How many blocks it has told. */
  count = 0;

  constructor(problem: EvolminoProblem, state: BoardState, places: Places, rooms: Rooms, said: Set<string>) {
    this.problem = problem;
    this.state = state;
    this.places = places;
    this.rooms = rooms;
    this.said = said;
  }

  /**
   * What the hint says of the block made by the block of the arrow cell `anchor` taking `taken`,
   * or null when no count tells of it. `found` is why it cannot be as the facts tell it, and
   * `self` names the block on the arrow that it grows from.
   */
  tell(anchor: number, taken: number[], found: Refusal, made: Made, self: string, fixed: Fixed): Counted | null {
    const told = this.places.asideWhile(() => this.find(anchor, taken, found, made, self, fixed));
    if (told) this.count++;
    return told;
  }

  private find(anchor: number, taken: number[], found: Refusal, made: Made, self: string, fixed: Fixed): Counted | null {
    const { problem, state, places, rooms, said } = this;
    const refusal = toldRefusal(problem, state, found, anchor, taken, -1, true);
    if (measuredAlone(refusal) && (refusal.kind !== "no-room" || refusal.numbers[2] <= 4)) {
      const other = refusal.other.length > 0 ? places.name(refusal.other) : "";
      const room = roomName(places, rooms, refusal, refusal.numbers[0] ? other : self);
      return { cased: false, text: tellRefusal(refusal, made.full, self, other, room, said, markBy(fixed, (cell) => places.name([cell]))), refused: { refusal, other, room } };
    }
    const rows = engineOf(problem).joinedWhy(...boardOf(state), anchor, Uint32Array.from(taken)) as number[][];
    if (rows.length === 0) return null;
    if (WHYS[rows[0][0]] === "order") {
      const [[, after], row] = rows;
      const span = spanOf(row);
      if (!span) return null;
      const [next, earliers, laters] = [row[1] === 1, row[7], row[8]];
      const cells = after ? row.slice(11 + earliers, 11 + earliers + laters) : row.slice(11, 11 + earliers);
      const other = `矢印で${next ? (after ? "すぐ次の" : "すぐ前の") : after ? "後にある" : "前にある"}ブロック ${places.name(cells)} `;
      // The shape laid is that of the earlier block, or of the later less a square.
      const [shape, room] = (after === 1) !== span.less ? [made.full, other] : [other, made.full];
      const spreads = spanWords(span).run ? `${room}が広がれるマスで${tellHas(span, true)}` : `${room}は${tellHas(span, true)}`;
      return { cased: false, text: spaced(`${shape}は${tellNeeds(span, true)}が、${spreads}`) };
    }
    if (WHYS[rows[0][0]] !== "beside" || rows[0][1] !== 0) return null;
    const others = neighborsOf(rows.slice(3));
    const shaped = others.filter((o) => o.reason === "shape");
    if (shaped.length === 0 || others.some((o) => o.candidate.placed)) return null;
    // Those told by the same count, on the same side of the block made.
    const groups: { after: boolean; span: Span; cells: number[] }[] = [];
    for (const { candidate, after, clash } of shaped) {
      const span = spanOf(clash);
      // Of a cell after the block made, its room is told against the block; of one before, the block less a square against its room.
      if (!span || span.less === after || fixed(candidate.cell) === null) return null;
      const group = groups.find((g) => g.after === after && g.span.kind === span.kind);
      if (!group) {
        groups.push({ after, span, cells: [candidate.cell] });
        continue;
      }
      group.span = { ...span, needs: Math.min(group.span.needs, span.needs), has: Math.max(group.span.has, span.has) };
      group.cells.push(candidate.cell);
    }
    if (groups.length > 2 || groups.some(({ span }) => span.has >= span.needs)) return null;
    const named = groups.map(({ cells }) => (cells.length > FEW_WAYS ? [places.nameAside(cells)] : cells.map((cell) => fixed(cell) ?? places.nameAside([cell]))));
    const where = groups.map(({ after }, k) => `${k === 0 ? "それより" : ""}${after ? "後" : "前"}にある ${listed(named[k])} `);
    const any = (k: number) => (groups[k].cells.length === 1 ? "" : groups[k].cells.length === 2 ? "のどちら" : "のどれ");
    const needs = groups.map(({ span }, k) => tellNeeds(span, k === groups.length - 1).replace(/^、/, k === 0 ? "、" : "")).join("、");
    const candidates = "前後に続くブロックを置ける矢印のマスは、";
    const [first] = groups;
    const beside =
      groups.length === 1
        ? `${candidates}${where[0]}だけですが、${first.cells.length === 1 ? "そこ" : first.cells.length === 2 ? "どちら" : named[0].length === 1 ? "そのどれ" : "どれ"}に置いても${tellHas(first.span, true)}`
        : `${candidates}${where.join("と、")}だけですが、${groups.map(({ span }, k) => `${listed(named[k])} ${any(k)}に置いても${tellHas(span, k === 1)}`).join("、")}`;
    return { cased: false, text: spaced(`${made.joins}、できるブロックは${needs}。${beside}`), beside: [needs, spaced(beside)] };
  }
}

/**
 * The reasons told by a count, those alike but for a count, or told by the same cells beside the
 * block made, told once: `joined` tells that the blocks given are made, as 「A を B、C のどちらにつないでも」.
 */
function countedTogether(counted: Map<number, Counted>, joined: (among: number[]) => string): Told[] {
  const made = (among: number[]) => `${joined(among)}、できるブロック`;
  const groups: { among: number[]; told: Counted }[] = [];
  for (const [i, told] of counted) {
    const same = told.beside && groups.find((g) => g.told.beside?.join() === told.beside!.join());
    if (same) same.among.push(i);
    else groups.push({ among: [i], told });
  }
  return groups.flatMap(({ among, told }) => {
    if (among.length > 1) return [{ cased: false, text: spaced(`${made(among)}は${told.beside![0]}。${told.beside![1]}`) }];
    if (!told.refused) return [told];
    return [];
  }).concat(
    toldTogether(
      [...counted].flatMap(([i, told]) => (told.refused ? [i] : [])),
      (i) => counted.get(i)!.refused!.refusal,
      (i) => counted.get(i)!,
      (among, refusal) => {
        const [first] = among.map((i) => counted.get(i)!);
        // What is said once of two blocks stays where the first of them told it.
        return { cased: false, text: `${first.text.startsWith(CONTAINS) ? CONTAINS : ""}${tellRefusal(refusal, made(among), "", first.refused!.other, first.refused!.room, new Set([CONTAINS]), () => [])}` };
      },
    ),
  );
}

/** What a square on `?` does to an arrow cell the block may be joined to, numbered as the facts tell it. */
const BARS = ["no-square", "one-block", "no-match"] as const;

const fittingAnchor = compiledApart(
  {
    id: "evolmino.fitting-anchor",
    name: "ブロックをつなげる矢印のマス",
    kind: "rule",
    lookFor: "まだ矢印のマスを含まないブロックについて、届く矢印のマスのうち、つないでも大きさや形が合うものがどれか調べてみましょう。",
    description:
      "矢印のマスを含まないブロックは、いずれ矢印のマスを 1 つ含むまで広がります。届く矢印のマスがいくつかあっても、そこまで広げたブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなるなら、その矢印のマスにはつなげません。" +
      "大きくなりすぎて後のブロックがそれより大きくなれない場合や、できる形が後のブロックの広がれるマスに収まらない場合です。" +
      "また、矢印の上にはブロックが 2 つ以上あり、続くブロックは 1 マスずつ大きくなるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックが必要です。広げたブロックのすぐ前にもすぐ後にも、そのようなブロックを置けるマスがない場合も、その矢印のマスにはつなげません。" +
      "つなげる矢印のマスが限られていれば、どれにつなぐにも必ず通るマスに □ を置きます。" +
      "また、□ を置くと、つなげる矢印のマスがどれも使えなくなるマスには、□ を置けません。矢印のマスに □ を置いてできるブロックが、つなげる矢印のマスのどれとも並べられない場合や、ブロックの隣に □ を置くと大きさや形が合わなくなる場合です。" +
      "大きさや形を比べるまでもなく、届く矢印のマスが 1 つしかない場合が「届く矢印のマスが 1 つ」です。",
    difficulty: 5,
  },
  (problem, { facts: [[told, fittings, ruleds, ...bars], piece, ...rows], changes }, lookFor, state, apart) => {
    const candidates = rows.slice(0, fittings + ruleds).map(([placed, ...cells]) => ({ placed: placed === 1, cells }));
    const refusals = rows.slice(fittings + ruleds).map(refusalOf);
    const fitting = candidates.slice(0, fittings);
    const ruled = candidates.slice(fittings);
    const target = changes.length === 1 ? changes[0].index : -1;
    const one = fitting.length === 1 ? fitting[0] : null;
    const places = new Places();
    const rooms: Rooms = { of: new Map(), cells: new Set() };
    const said = new Set<string>();
    places.name(piece);
    // The only arrow cell left, with no square on it yet, is what a hint of the cells to pass decides.
    const fittingNames = one && !one.placed && told === 0 ? [] : fitting.map((x) => places.name(x.cells));
    const decided = decidedCells(changes.map((ch) => ch.index));
    // An arrow cell the hint decides is named as what it decides, not by a letter of its own too.
    const ruledNames = ruled.map((x) => {
      const name = x.placed ? undefined : decided(x.cells[0]);
      return name === undefined ? places.name(x.cells) : name;
    });
    const ruledNamed = ruledNames.filter((name) => name !== null);
    const ruledList = ruledNamed.length < ruled.length ? `${ruledNamed.length > 0 ? `${listed(ruledNamed)} や、` : ""}? のうち A から届く矢印のマス` : `${listed(ruledNamed)} `;
    const whichever = (count: number, however = false) => `の${whicheverOf(count, "に", however)}`;
    const joinedTo = (x: { placed: boolean }, name: string) => `${name} ${x.placed ? "につないだ" : "までつないだ"}ブロック`;
    const joining = (x: { placed: boolean }, name: string) => `${name} ${x.placed ? "に" : "まで"}つなぐとき`;
    const cases = new ReasonCases();
    const counts = new Counts(problem, state, places, rooms, said);
    // The blocks ruled out by a shape with nothing told of it that a player checks on the board.
    let bare = 0;
    const slides: Slide[] = [];
    // A block made that a shape lying nowhere in a room tells of, as the hint then tells it.
    const slid = (anchor: number, taken: number[], joined: string, room = ""): SlidBy | null => {
      const found = apart ? slidOf(problem, state, anchor, taken) : null;
      if (!found) return null;
      const other = places.nameAside(found.other);
      slides.push(tellSlide(found, joined, other));
      return { other, room };
    };
    // What a count tells in place of `tell`, or a slide where no count does: `made` tells how the block is made, and names it as the message does.
    const countedOrSlid = (tell: () => Told, count: (() => Told | null) | null, anchor: number, taken: number[] | null, made: [joined: string, told: string]): Told => {
      let missed = false;
      const told = countedInstead(said, tell, count, () => {
        bare++;
        missed = true;
      });
      const by = missed && taken ? slid(anchor, taken, made[0], told.room) : null;
      return by ? { cased: false, text: tellSlid(made[1], by.other, by.room) } : told;
    };
    // The block of each of several cells decided alike has cells of its own, which go unnamed.
    const ofOne: Fixed = target < 0 ? () => null : decided;
    const tell = (refusal: Refusal, block: string, self: string, joins: string, fixed: Fixed): Told => {
      const other = refusal.other.length > 0 ? places.name(refusal.other) : "";
      const room = roomName(places, rooms, refusal, refusal.numbers[0] ? other : self);
      const cased = cases.add(refusal, joins, other, room, fixed);
      return { cased, room, text: tellRefusal(refusal, block, self, other, room, said, markBy(fixed, (cell) => places.name([cell]))) };
    };
    const [ruledFound, grownFound] = [refusals.slice(0, ruleds), refusals.slice(ruleds)];
    // Arrow cells among several decided alike have no names to tell each one's reason by.
    const ruledTold = ruledNamed.length === ruled.length && concrete(ruledFound);
    const ruledWhy = ruledTold ? ruledFound.map((refusal, i) => toldRefusal(problem, state, refusal, ruled[i].cells[0], piece)) : ruledFound;
    // Each of several cells decided alike is of a block of its own, which no cases of one tell.
    const grownWhy =
      target < 0 || !concrete(grownFound)
        ? grownFound
        : grownFound.map((refusal, i) => (told === 4 ? toldRefusal(problem, state, refusal, fitting[i].cells[0], piece, target) : toldRefusal(problem, state, refusal, fitting[i].cells[0], [target])));
    const indices = ruled.map((_, i) => i);
    const allNamed = ruledNamed.length === ruled.length;
    const measured = indices.filter((i) => measuredAlone(ruledFound[i]));
    const alone = allNamed && measured.length <= FEW_WAYS ? measured : [];
    // Arrow cells without names have none to be told apart by; a reason told of one alone keeps the places it names, as a hint is chosen by them.
    const unchecked = !apart ? [] : ruledTold ? indices.filter((i) => unshaped(ruledWhy[i])) : indices.filter((i) => !alone.includes(i));
    // Arrow cells among several decided alike have one name between them.
    const unnamed = indices.filter((i) => ruledNames[i] === null);
    const sorted = unchecked.length > 0 ? sortedJoins(problem, state, ruled.map((x) => ({ anchor: x.cells[0], taken: [piece] })), unchecked, unnamed) : NONE_SORTED;
    const listedRuled = (among: number[]) => {
      const named = among.flatMap((i) => ruledNames[i] ?? []);
      return named.length < among.length ? `${named.length > 0 ? `${listed(named)} や、` : ""}? のうち A から届く矢印のマス` : `${listed(named)} `;
    };
    const joinedAll = (among: number[], however = false) =>
      among.length === 1 ? `A を ${listedRuled(among)}${ruled[among[0]].placed ? "に" : "まで"}${however ? "どうつないでも" : "つなぐと"}` : `A を ${listedRuled(among)}${whichever(among.length, however)}`;
    const nextOf = (why: Refusal[]) => (i: number) => namesNext(why[i]);
    // The block right beside one told alone is a reason of the hint, as that reason names it.
    const nextTo = (i: number) => (ruledTold ? places.name(ruledWhy[i].other) : places.nameAside(ruledWhy[i].other));
    const paired = (among: number[]) => {
      const pairs = [...new Set(among.map((i) => [ruledNames[i]!, nextTo(i)].sort().join(" と ")))];
      return `${pairs.join("、")} は、${pairs.length > 1 ? "それぞれ" : ""}同じ矢印の上で前後に続きます`;
    };
    const farPaired = allNamed && sorted.far.length > 1 && sorted.far.every(nextOf(ruledWhy));
    const shapedFound = allNamed && !ruledTold ? indices.filter((i) => !sorted.far.includes(i) && nextOf(ruledWhy)(i)) : [];
    const farTold = (): Told[] => {
      const { far, nearest } = sorted;
      if (far.length === 0) return [];
      const [only] = far;
      const beside = farPaired ? "前後に続く相手" : far.length === 1 && nextOf(ruledWhy)(only) ? `矢印でそのすぐ${ruledWhy[only].numbers[0] ? "次" : "前"}のブロック ${nextTo(only)} ` : undefined;
      return [{ cased: false, text: tellFarJoins(listedRuled(far), far.length, ruledNames[nearest], sorted, "A とつなぐと", far.length === 1 ? joinedAll(far) : whicheverOf(far.length, "に"), beside) }];
    };
    const told1 = (i: number) => tell(ruledWhy[i], `A を ${joinedTo(ruled[i], ruledNames[i]!)}`, ruledNames[i]!, `A を ${joining(ruled[i], ruledNames[i]!)}`, decided);
    const toldOfAll = (among: number[], refusal: Refusal) => tell(refusal, `${joinedAll(among)}、できるブロック`, "", "", decided);
    const counted1 = (i: number) =>
      counts.tell(ruled[i].cells[0], piece, ruledFound[i], { full: `A を ${joinedTo(ruled[i], ruledNames[i]!)}`, joins: joinedAll([i]) }, ruledNames[i]!, decided);
    const left = indices.filter((i) => !sorted.far.includes(i) && !sorted.touching.includes(i));
    // Those that the blocks which might go right beside them tell of by counts of cells, one by one where they are few.
    // A cell the hint decides has a name that is no letter, which none naming those blocks gives.
    const counted = unchecked
      .filter((i) => !ruledTold && ruledNames[i] !== null && left.includes(i) && !shapedFound.includes(i))
      .map((i): [number, number[][]] => [i, engineOf(problem).joinedWhy(...boardOf(state), ruled[i].cells[0], Uint32Array.from(piece))])
      .filter(([, rows]) => besideByCounts(rows) && rows.slice(3).every((row, k) => k % 3 !== 0 || decided(row[3]) === undefined));
    const beside = counted.length <= FEW_WAYS ? counted : [];
    const besideOnes = beside.map(([i]) => i);
    // Those of which nothing a player checks is told, but for the ones a count tells of.
    const untold = left.filter((i) => !alone.includes(i) && !sorted.sized.includes(i) && !besideOnes.includes(i));
    const countedOf = new Map<number, Counted>();
    if (apart && !ruledTold) {
      for (const i of untold) {
        const told = ruledNames[i] === null ? null : counted1(i);
        if (told) countedOf.set(i, told);
      }
    }
    const shaped = shapedFound.filter((i) => !countedOf.has(i));
    const pairedFirst = farPaired ? [...sorted.far, ...(shaped.length > 1 ? shaped : [])].sort((a, b) => a - b) : [];
    const dismissed: Told[] = [
      ...(pairedFirst.length > 0 ? [{ cased: false, text: paired(pairedFirst) }] : []),
      ...farTold(),
      ...tellNoneBeside(sorted, joinedAll, besideOnes),
    ];
    const ruledMade = (i: number) => `A を ${joinedTo(ruled[i], ruledNames[i]!)}`;
    const ruledJoined = (i: number) => `A を ${ruledNames[i]} ${ruled[i].placed ? "に" : "まで"}つなぐ`;
    const together = (): Told[] => {
      const unshaped = untold.filter((i) => !shaped.includes(i) && !countedOf.has(i));
      bare += shaped.length + unshaped.length;
      const { told: slidOnes, left: rest } = slidTogether(
        unshaped,
        (i) => (ruledNames[i] === null ? null : slid(ruled[i].cells[0], piece, ruledJoined(i))),
        ruledMade,
        (among) => `${joinedAll(among)}、できるブロック`,
      );
      return [
        ...toldTogether(alone, (i) => ruledWhy[i], told1, toldOfAll),
        ...beside.map(([i, rows]) => ({ cased: false, text: spaced(tellJoined(rows, `A を ${joinedTo(ruled[i], ruledNames[i]!)}`, places, false, said, true, true)!.text) })),
        ...countedTogether(countedOf, joinedAll),
        ...(shaped.length === 1
          ? [{ cased: false, text: `A を ${joinedTo(ruled[shaped[0]], ruledNames[shaped[0]]!)}は、矢印でそのすぐ${ruledFound[shaped[0]].numbers[0] ? "次" : "前"}のブロック ${nextTo(shaped[0])} と、1 マス違いの同じ形にできません` }]
          : shaped.length > 1
            ? [{ cased: false, text: `${pairedFirst.length > 0 ? "" : `${paired(shaped)}。`}A を ${listedRuled(shaped)}${whichever(shaped.length)}、できるブロックは、前後に続く相手と 1 マス違いの同じ形にできません` }]
            : []),
        ...slidOnes,
        ...(rest.length === 0
          ? []
          : rest.length < ruled.length
            ? [
                {
                  cased: false,
                  text:
                    rest.length > 1
                      ? `A を ${listedRuled(rest)}${whichever(rest.length)}、できるブロックの${MISFIT}`
                      : ruledNames[rest[0]] === null
                        ? `${listedRuled(rest)}までつなぐと、できるブロックの${MISFIT}`
                        : `A を ${joinedTo(ruled[rest[0]], ruledNames[rest[0]]!)}の${MISFIT}`,
                },
              ]
            : [{ cased: false, text: ruled.length === 1 ? `${ruledList}までつなぐと、できるブロックの${MISFIT}` : `${ruledList}${whichever(ruled.length)}、できるブロックの${MISFIT}` }]),
      ];
    };
    const toldOrCounted = (i: number) =>
      countedOrSlid(() => told1(i), apart && unmeasured(ruledWhy[i]) ? () => counted1(i) : null, ruled[i].cells[0], ruledNames[i] === null ? null : piece, [ruledJoined(i), ruledMade(i)]);
    const misfits: Told[] = [...dismissed, ...(ruledTold ? toldTogether(indices.filter((i) => !sorted.far.includes(i)), (i) => ruledWhy[i], toldOrCounted, toldOfAll) : together())];
    const ruledCases = cases.count;
    const names = listed(fittingNames);
    const grownAll = fitting.map((_, i) => i);
    // One way is filled, of the blocks the hint tells first.
    const grownUnchecked = !apart || told !== 3 || sorted.far.length > 0 ? [] : concrete(grownWhy) ? grownAll.filter((i) => unshaped(grownWhy[i])) : grownAll;
    const grownSorted = grownUnchecked.length > 0 ? sortedJoins(problem, state, fitting.map((x) => ({ anchor: x.cells[0], taken: changes.map((ch) => [ch.index]) })), grownUnchecked) : NONE_SORTED;
    const grownTo = (among: number[], however = false, block = "それ") =>
      among.length === 1
        ? `${block}を ${fittingNames[among[0]]} ${fitting[among[0]].placed ? "に" : "まで"}${however ? "どうつないでも" : "つなぐと"}`
        : `${block}を ${listed(among.map((i) => fittingNames[i]))} ${whichever(among.length, however)}`;
    const grownFar = (): Told[] => {
      const { far, nearest } = grownSorted;
      if (far.length === 0) return [];
      const { pairs, beside } = nextToFar(far, grownWhy, fittingNames, (cells) => (concrete(grownWhy) ? places.name(cells) : places.nameAside(cells)));
      return [...pairs, { cased: false, text: tellFarJoins(`${listed(far.map((i) => fittingNames[i]))} `, far.length, fittingNames[nearest], grownSorted, "そのブロックとつなぐと", far.length === 1 ? grownTo(far) : whicheverOf(far.length, "に"), beside) }];
    };
    const grownLeft = unsorted(grownAll, grownSorted);
    const grownDismissed: Told[] = [...grownFar(), ...tellNoneBeside(grownSorted, grownTo)];
    const grownTold = (i: number) => tell(grownWhy[i], `それを ${joinedTo(fitting[i], fittingNames[i])}`, fittingNames[i], `? に □ を置いて A とつなげ、それを ${joining(fitting[i], fittingNames[i])}`, ofOne);
    const grownCounted = (i: number) =>
      !apart || told !== 3 || target < 0
        ? null
        : counts.tell(fitting[i].cells[0], [target], grownFound[i], { full: `それを ${joinedTo(fitting[i], fittingNames[i])}`, joins: grownTo([i]) }, fittingNames[i], ofOne);
    const grownCountedOf = new Map<number, Counted>();
    if (!concrete(grownWhy)) {
      for (const i of grownLeft) {
        const told = grownCounted(i);
        if (told) grownCountedOf.set(i, told);
      }
    }
    const grownRest = grownLeft.filter((i) => !grownCountedOf.has(i));
    if (told === 3 && !concrete(grownWhy)) bare += grownRest.length;
    const grown: Told[] =
      told === 4
        ? [tell(grownWhy[0], `? を通らずに A を ${joinedTo(fitting[0], names)}`, names, `? を通らずに A を ${joining(fitting[0], names)}`, ofOne)]
        : told !== 3
          ? []
          : concrete(grownWhy)
            ? [
                ...grownDismissed,
                ...toldTogether(
                  grownLeft,
                  (i) => grownWhy[i],
                  (i) =>
                    countedOrSlid(
                      () => grownTold(i),
                      apart && unmeasured(grownWhy[i]) ? () => grownCounted(i) : null,
                      fitting[i].cells[0],
                      target < 0 ? null : [target],
                      [`? を加えた A を ${fittingNames[i]} ${fitting[i].placed ? "に" : "まで"}つなぐ`, `それを ${joinedTo(fitting[i], fittingNames[i])}`],
                    ),
                  (among, refusal) => tell(refusal, `${grownTo(among)}、できるブロック`, "", "", ofOne),
                ),
              ]
            : [
                ...grownDismissed,
                ...countedTogether(grownCountedOf, grownTo),
                ...(grownRest.length === 0
                  ? []
                  : [{ cased: false, text: grownRest.length === 1 ? `それを ${fittingNames[grownRest[0]]} までつないだブロックの${MISFIT}` : `それを ${listed(grownRest.map((i) => fittingNames[i]))} ${whichever(grownRest.length)}、できるブロックの${MISFIT}` }]),
              ];
    const pointers = pointTo(lookFor, cellHighlights(piece, "focus"), "枠で囲んだブロックが届く矢印のマスそれぞれについて、そこまで広げたブロックの大きさと形を考えてみましょう。");
    const grows = "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。";
    const others = ruled.length > 0 ? "ほかに届く矢印のマス" : "届く矢印のマス";
    const allPlaced = fitting.every((z) => z.placed);
    const only = allPlaced ? `${names} のブロックのものだけ` : `${names} だけ`;
    const any = fitting.length === 2 ? "どちら" : "どれ";
    const told3 = `${others}は ${only}です。? に □ を置くと A とつながります。`;
    const barred = () => {
      const [closed, joined, misfit] = BARS.map((bar) => grownAll.filter((i) => BARS[bars[i]] === bar));
      const made = misfit.length === 1 ? `A を ${joinedTo(fitting[misfit[0]], fittingNames[misfit[0]])}` : `${grownTo(misfit, false, "A ")}、できるブロック`;
      return [
        ...(closed.length > 0 ? [`${listed(closed.map((i) => fittingNames[i]))} には □ を置けなくなり`] : []),
        ...(misfit.length > 0 ? [`${made}の大きさや形が ? のブロックと合わなくなり`] : []),
        `${grownTo(joined, true, "A ")}、できるブロックは ? のブロックとつながってしまいます`,
      ].join("、");
    };
    const messages = [
      () =>
        one
          ? one.placed
            ? `${others}は ${only}で、A を ${names} につなぐには ? を通るしかありません`
            : changes.length === 1
              ? `${others}は ? だけです`
              : `${others}は ? の中の 1 マスだけで、A をそのマスまでつなぐには ? をすべて通るしかありません`
          : `${others}は ${only}で、${any}につなぐにも ? を通るしかありません`,
      () => `${others}は ${only}です。? に □ を置くと、${names} には □ を置けなくなります`,
      () => `${others}は ${only}です。? に □ を置くと、${allPlaced ? "" : `${listed(fittingNames.filter((_, i) => !fitting[i].placed))} に □ を置けなくなるか、`}A を ${names} までつないだブロックの大きさや形が、? のブロックと合わなくなります`,
      () => `${told3}${grown.map(({ text }) => text).join("。")}`,
      () => `${others}は ${only}です。${grown[0].text}`,
      () => `${others}は ${only}です。? に □ を置くと、${barred()}`,
    ];
    const rest = messages[told]();
    const ruledDirect = uncased(misfits);
    const ruledOut = ruledCases > 0 ? `${cases.ruledOut(ruledDirect !== "", 0, ruledCases)}ません。` : "";
    const grownDirect = uncased(grown);
    const grownOut = (then: string) => `${cases.ruledOut(grownDirect !== "", ruledCases)}ないので、${then}`;
    const after =
      cases.count === ruledCases
        ? `${ruledDirect}${ruledOut}${rest}`
        : told === 3
          ? `${ruledDirect}${ruledOut}${told3}${grownDirect}${grownOut("? に □ を置くと、A をつなげる矢印のマスがなくなります")}`
          : `${ruledDirect}${cases.ruledOut(ruledDirect !== "")}ません。A が届く矢印のマスはほかにないので、A を ${names} ${fitting[0].placed ? "に" : "まで"}つなぐには ? を通るしかありません`;
    const concreteRuled = ruledTold ? ruledWhy : [];
    const targets = changes.length === 1 ? [changes[0].index] : [];
    const fills =
      comparedFills(concreteRuled, (i) => [...piece, ...ruled[i].cells]).length > 0
        ? comparedFills(concreteRuled, (i) => [...piece, ...ruled[i].cells])
        : told >= 3 && concrete(grownWhy)
          ? comparedFills(grownWhy, (i) => [...piece, ...(told === 3 ? targets : []), ...fitting[i].cells])
          : [];
    const message = `${grows}${misfits.map(({ text }) => `${text}。`).join("")}${rest}${fills.length > 0 ? `。${FILLS}` : ""}`;
    const reasons = [...fills, ...places.highlights()];
    const labels = [...new Set(places.highlights().map((h) => h.label!))];
    const lettered = fittingNames.length + ruledNamed.filter((name) => name !== "?").length;
    const reached = listed(labels.slice(1, 1 + lettered));
    const compared = labels.slice(1 + lettered);
    const guide =
      `まだ矢印のマスを含まないブロック A を${reached ? ` ${reached} ${lettered > 1 ? "のそれぞれ" : ""}` : "矢印のマス"}までつないだとき、できるブロックの大きさや形が同じ矢印の上のほかのブロックと合うか` +
      `${compared.length > 0 ? `、${comparing(compared)}` : ""}確かめて、? ${told === 5 ? "に □ を置いてもつなげるか" : "がどうなるか"}考えてみましょう`;
    const shown = [...places.aside(), ...cellHighlights([...sorted.way, ...grownSorted.way], "way")];
    return {
      told: {
        pointers,
        reasons,
        guide,
        message,
        ...(shown.length > 0 ? { fills: shown } : {}),
        ...(bare > 0 ? { unchecked: bare } : {}),
        ...(slides.length > 0 ? { slides } : {}),
        ...cases.led(places, grows, after, told === 3 ? "? に □ を置いたブロック" : "A "),
      },
      sorted: sortsSome(sorted) || sortsSome(grownSorted) || beside.length > 0 || counts.count > 0 || slides.length > 0,
    };
  },
);

const noFit = compiledApart(
  {
    id: "evolmino.no-fit",
    name: "どの矢印にもつなげないマス",
    kind: "rule",
    lookFor: "□ を置くと、そのブロックをどの矢印のマスまで広げても、矢印の上のほかのブロックと大きさや形が合わなくなるマスを探してみましょう。",
    description:
      "□ を置いたマスは、矢印のマスをちょうど 1 つ含むブロックの一部になります。そのブロックは、同じ矢印の上のほかのブロックと、先へ進むごとに □ を 1 つ加えた形で並ばなければなりません。" +
      "□ を置いてできるブロックを、届く矢印のマスのどれまで広げても、大きくなりすぎて後のブロックがそれより大きくなれなかったり、できる形が後のブロックの広がれるマスに収まらなかったりするなら、そのマスに □ は置けません。" +
      "矢印の上にはブロックが 2 つ以上あるので、できるブロックのすぐ前にもすぐ後にも、1 マス違いの大きさのブロックを置けるマスがない場合も同じです。" +
      "矢印のマスを含むブロックの隣のマスも、□ を置いてつながったブロックがそうなるなら同じです。" +
      "ブロックの大きさの限度だけで分かる場合が「大きさが足りず届かないマス」です。",
    difficulty: 6,
  },
  (problem, { facts: [[beside, count], ...rows], changes }, lookFor, state, apart) => {
    const reached = rows.slice(0, count).map(([placed, ...cells]) => ({ placed: placed === 1, cells }));
    const found = rows.slice(count).map(refusalOf);
    // Each of several cells decided alike is of a block of its own, which no cases of one tell.
    const one = changes.length === 1 && reached.length <= FEW_WAYS;
    const refusals = one ? found.map((refusal, i) => toldRefusal(problem, state, refusal, reached[i].cells[0], [changes[0].index], -1, true)) : found;
    const places = new Places();
    const rooms: Rooms = { of: new Map(), cells: new Set() };
    const said = new Set<string>();
    const names = reached.map((x) => places.name(x.cells));
    const cases = new ReasonCases();
    // The block of each of several cells decided alike has cells of its own, which go unnamed.
    const decided: Fixed = changes.length === 1 ? decidedCells([changes[0].index]) : () => null;
    const made = (i: number) => (beside ? "そうしてできるブロック" : `${names[i]} とつないだブロック`);
    // A block no one reason tells of against another is told by what would go beside it on its arrow, where that tells it.
    const whole = one && concrete(refusals.filter((refusal) => !vague(refusal)));
    const besides = places.onlyIf(
      () =>
        refusals.map((refusal, i) =>
          whole && vague(refusal) ? tellJoined(engineOf(problem).joinedWhy(...boardOf(state), reached[i].cells[0], Uint32Array.from([changes[0].index])), made(i), places, false, said, false, true) : null,
        ),
      (told) => whole && refusals.every((refusal, i) => !vague(refusal) || told[i]),
    );
    const tellable = besides !== null || concrete(refusals);
    const tell = (i: number, block: string): Told => {
      const beside = besides?.[i];
      if (beside) return { cased: false, text: spaced(beside.text) };
      const other = refusals[i].other.length > 0 ? places.name(refusals[i].other) : "";
      const room = roomName(places, rooms, refusals[i], refusals[i].numbers[0] ? other : names[i]);
      const cased = cases.add(refusals[i], `? に □ を置いて ${names[i]} とつなぐとき`, other, room, decided);
      return { cased, room, text: tellRefusal(refusals[i], block, names[i], other, room, said, markBy(decided, (cell) => places.name([cell]))) };
    };
    const cells = reached.flatMap((x) => x.cells);
    const joins = beside
      ? "? に □ を置くと、矢印のマスを含むブロック A とつながります"
      : `? に □ を置くと、そのブロックは矢印のマスを含むまで広がるので、${reached.every((x) => x.placed) ? "矢印のマスを含むブロック" : reached.some((x) => x.placed) ? "矢印のマスや、それを含むブロック" : "矢印のマス"} ${listed(names)} ${reached.length === 1 ? "" : reached.length === 2 ? "のどちらか" : "のどれか"}とつながります`;
    const all = reached.map((_, i) => i);
    const unchecked = !apart ? [] : tellable ? all.filter((i) => !besides?.[i] && unshaped(refusals[i])) : all;
    const sorted = unchecked.length > 0 ? sortedJoins(problem, state, reached.map((x) => ({ anchor: x.cells[0], taken: changes.map((ch) => [ch.index]) })), unchecked) : NONE_SORTED;
    const left = unsorted(all, sorted);
    const joinedAll = (among: number[], however = false) =>
      beside
        ? `そうすると${however ? "、どう広がっても" : ""}`
        : among.length === 1
          ? `${names[among[0]]} と${however ? "どうつないでも" : "つなぐと"}`
          : among.length === reached.length
            ? whicheverOf(among.length, "と", however)
            : `${listed(among.map((i) => names[i]))} の${whicheverOf(among.length, "と", however)}`;
    const farTold = (): Told[] => {
      const { far, nearest } = sorted;
      if (far.length === 0) return [];
      const { pairs, beside: next } = nextToFar(far, refusals, names, (cells) => (tellable ? places.name(cells) : places.nameAside(cells)));
      const from = changes.length === 1 ? "? とつなぐと" : "? のどのマスとつないでも";
      return [...pairs, { cased: false, text: tellFarJoins(`${listed(far.map((i) => names[i]))} `, far.length, names[nearest], sorted, from, far.length === 1 ? joinedAll(far) : whicheverOf(far.length, "と"), next) }];
    };
    const dismissed: Told[] = [...farTold(), ...tellNoneBeside(sorted, joinedAll)];
    const counts = new Counts(problem, state, places, rooms, said);
    const counted = (i: number) =>
      !apart || changes.length > 1 || beside ? null : counts.tell(reached[i].cells[0], [changes[0].index], found[i], { full: made(i), joins: joinedAll([i]) }, names[i], decided);
    let bare = 0;
    const slides: Slide[] = [];
    // A block made that a shape lying nowhere in a room tells of, as the hint then tells it: of a cell decided alone, as each of several makes a block of its own.
    const slid = (i: number, room = ""): SlidBy | null => {
      const found = apart && changes.length === 1 ? slidOf(problem, state, reached[i].cells[0], [changes[0].index]) : null;
      if (!found) return null;
      const other = places.nameAside(found.other);
      slides.push(tellSlide(found, beside ? "? に □ を置く" : `? を ${names[i]} とつなぐ`, other));
      return { other, room };
    };
    const toldOrCounted = (i: number) => {
      let missed = false;
      const told = countedInstead(
        said,
        () => tell(i, made(i)),
        apart && !besides?.[i] && unmeasured(refusals[i]) ? () => counted(i) : null,
        () => {
          bare++;
          missed = true;
        },
      );
      const by = missed ? slid(i, told.room) : null;
      return by ? { cased: false, text: tellSlid(made(i), by.other, by.room) } : told;
    };
    // Those told together, but for the ones a count tells of.
    const countedOf = new Map<number, Counted>();
    if (!tellable) {
      for (const i of left) {
        const told = counted(i);
        if (told) countedOf.set(i, told);
      }
    }
    const uncounted = left.filter((i) => !countedOf.has(i));
    if (!tellable) bare += uncounted.length;
    const { told: slidOnes, left: rest } = tellable ? { told: [], left: uncounted } : slidTogether(uncounted, slid, made, (among) => `${joinedAll(among)}、できるブロック`);
    const misfit = beside
      ? `そうしてできるブロックは、${MISFIT}`
      : rest.length === reached.length
        ? `${reached.length === 1 ? `${names[0]} とつなぐと` : `${reached.length === 2 ? "どちら" : "どれ"}とつないでも`}、できるブロックの${MISFIT}`
        : `${joinedAll(rest)}、できるブロックの${MISFIT}`;
    const told: Told[] = tellable
      ? [...dismissed, ...left.map(toldOrCounted)]
      : [...dismissed, ...countedTogether(countedOf, joinedAll), ...slidOnes, ...(rest.length > 0 ? [{ cased: false, text: misfit }] : [])];
    const why = told.map(({ text }, i) => (i === 0 && !tellable && !beside ? `しかし、${text}` : text)).join("。");
    const fills = tellable ? comparedFills(refusals, (i) => [...(changes.length === 1 ? [changes[0].index] : []), ...reached[i].cells]) : [];
    const shown = [...places.aside(), ...cellHighlights(sorted.way, "way")];
    const reasons = [...fills, ...places.highlights()];
    const compared = [...new Set(places.highlights().map((h) => h.label!))].slice(names.length);
    const direct = uncased(told);
    const joinsNone = reached.length === 1 ? "ません" : `ないので、? に □ を置くと、${listed(names)} の${reached.length === 2 ? "どちら" : "どれ"}ともつなげません`;
    const explained: Explained = {
      pointers: pointTo(
        lookFor,
        cellHighlights(cells, "focus"),
        beside ? "枠で囲んだブロックの隣のマスに □ を置いたとき、つながったブロックの大きさと形を考えてみましょう。" : "枠で囲んだところまでつながるように、まわりのマスに □ を置くと、できるブロックがどんな大きさや形になるか考えてみましょう。",
      ),
      reasons,
      guide: `${joins}。そうしてできるブロックの大きさや形を、${comparing(compared)}、同じ矢印の上のほかのブロックと合うか考えてみましょう`,
      message: `${joins}。${why}${fills.length > 0 ? `。${FILLS}` : ""}`,
      ...(shown.length > 0 ? { fills: shown } : {}),
      ...(bare > 0 ? { unchecked: bare } : {}),
      ...(slides.length > 0 ? { slides } : {}),
      ...cases.led(places, `${joins}。`, `${direct}${cases.ruledOut(direct !== "")}${joinsNone}`, "? に □ を置いたブロック"),
    };
    return { told: explained, sorted: sortsSome(sorted) || counts.count > 0 || slides.length > 0 };
  },
);

export const evolminoTechniques: EvolminoTechnique[] = [
  oneAnchor,
  unreachable,
  twoOnArrow,
  onlyExit,
  onlyAnchor,
  sizes,
  closedNext,
  outOfReach,
  sizeMisfit,
  shapeMisfit,
  partner,
  fittingAnchor,
  overlay,
  noFit,
];
