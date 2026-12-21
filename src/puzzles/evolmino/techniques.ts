import { Grid } from "../../core/grid.ts";
import { lettersAsRead } from "../../core/hint-presenter.ts";
import { boardOf, compiledTechnique, type RawDeduction } from "../../core/native.ts";
import { EvolminoEngine } from "../../native/tokihodoki_engine.js";
import type { BoardState, Contradiction, ContradictionCase, Deduction, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { FEW_WAYS, cellHighlights, labeled, pointTo } from "../common.ts";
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

/** A technique whose deductions wasm/src/evolmino.rs finds. */
function compiled(
  technique: Omit<EvolminoTechnique, "find">,
  explain: (problem: EvolminoProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): EvolminoTechnique {
  return compiledTechnique(engineOf, () => EvolminoEngine.techniqueIds(), technique, (...found) => {
    const told = explain(...found);
    const cases = told.reasonCases;
    const intro = told.reasonCasesIntro;
    const lead = told.reasonCasesLead;
    // Lettered as a step of an assumption is read, what introduces its cases, the cases and then its message,
    // so that a hint letters the places as that step does; the guide read before them lists its letters.
    const read = [...(intro === undefined ? [] : [intro]), ...(lead === undefined ? [] : [lead]), ...(cases ?? []).map((c) => c.message), ...(told.afterCases === undefined ? [] : [told.afterCases]), told.message, told.guide];
    const { retell, relabel } = lettersAsRead(read, [...told.reasons, ...(cases ?? []).flatMap((c) => c.highlights)], true);
    return {
      ...told,
      guide: retell(told.guide),
      message: retell(told.message),
      reasons: relabel(told.reasons),
      ...(cases ? { reasonCases: cases.map((c) => ({ ...c, message: retell(c.message), highlights: relabel(c.highlights) })) } : {}),
      ...(intro === undefined ? {} : { reasonCasesIntro: retell(intro) }),
      ...(lead === undefined ? {} : { reasonCasesLead: retell(lead) }),
      ...(told.afterCases === undefined ? {} : { afterCases: retell(told.afterCases) }),
    };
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
}

/** The partners the facts tell, two rows each, as `partner_rows` there. */
function partnersOf(rows: number[][]): Partner[] {
  const partners: Partner[] = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const [placed, after, reason, cell, ...core] = rows[i];
    partners.push({ candidate: { cell, placed: placed === 1, core, sizes: sizesOf(rows[i + 1]) }, after: after === 1, reason: MISMATCHES[reason] });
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

/** The block a block needs right beside it on its arrow, by the sides the cells that might hold it lie on. */
function tellNeed(others: Partner[]): string {
  const [before, after] = [others.some((o) => !o.after && o.reason !== "touch"), others.some((o) => o.after && o.reason !== "touch")];
  const sides = [...(before ? ["すぐ前に 1 マス小さいブロック"] : []), ...(after ? ["すぐ後に 1 マス大きいブロック"] : [])];
  return `矢印の上で続くブロックは 1 マスずつ大きくなるので、その${sides.join("か、")}が必要です`;
}

/** The undecided arrow cell of a misfit no other cell of its arrow goes with, and those others, from the facts. */
function aloneOf(problem: EvolminoProblem, raw: RawDeduction): { cells: number[]; x: Candidate; others: Partner[] } {
  const [[, arrow], core, sizes, ...rows] = raw.facts;
  const x: Candidate = { cell: raw.changes[0].index, placed: false, core, sizes: sizesOf(sizes) };
  return { cells: problem.arrows[arrow], x, others: partnersOf(rows) };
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
      "矢印の上のほかのどのマスに □ を置いてもそのようなブロックにならなければ、やはりそのマスに □ は置けません。",
    difficulty: 4,
  },
  (problem, raw, lookFor) => {
    const [[told]] = raw.facts;
    if (told === 0) {
      const [[, after], placed, between, core, sizes, placedSizes] = raw.facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの大きさと、矢印でそのすぐ${after ? "前" : "後"}のマスに □ を置いてできるブロックの大きさを比べてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed, "reason")), ...cellHighlights(between, "reason")],
        guide: `? に □ を置いてできるブロックの大きさを、矢印でそのすぐ${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message:
          `? と A の間の矢印のマスには □ を置けないので、? に □ を置くと、そのブロックは A のすぐ${after ? "前" : "次"}のブロックになり、A よりちょうど 1 マスだけ${after ? "小さく" : "大きく"}なるはずです。` +
          `しかし、? のブロックは${core.length > 1 ? "隣の □ とつながって " : " "}${tellSizes(sizesOf(sizes), false)}になり、A は ${tellSizes(sizesOf(placedSizes), false)}なので、そうなりません`,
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
    const alone = aloneOf(problem, raw);
    const { x } = alone;
    const others = alone.others.filter((o) => o.reason === "size");
    const placed = others.filter((o) => o.candidate.placed);
    const open = others.filter((o) => !o.candidate.placed).map((o) => o.candidate.cell);
    const [blocks, cells] = [placed.length > 0, open.length > 0];
    const letter = blocks ? "B" : "A";
    const told2 = [
      ...(blocks ? [placed.length === 1 ? `ブロック A は ${tellSizes(placed[0].candidate.sizes, false)}で、その大きさになりません` : "ブロック A はどちらもその大きさになりません"] : []),
      ...(cells ? [`ほかのマス ${letter} に □ を置いても、その大きさのブロックにはなりません`] : []),
    ];
    return {
      pointers: pointTo(lookFor, cellHighlights(alone.cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、□ を置いてできるブロックの大きさを考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(placed.flatMap((o) => o.candidate.core), "reason")), ...labeled(letter, cellHighlights(open, "reason"))],
      guide: `? に □ を置いてできるブロックの大きさを数えて、矢印の上でそのすぐ前やすぐ後に置けるブロックがあるか、${[...(blocks ? ["ブロック A "] : []), ...(cells ? [`ほかのマス ${letter} `] : [])].join("と")}で確かめてみましょう`,
      message: `? に □ を置くと、${tellBlock(x, others)}になります。${tellNeed(others)}。しかし、${told2.join("。")}`,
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

/** How a block is moved, in words. */
function tellMove(dr: number, dc: number): string {
  return [...(dc !== 0 ? [`${dc > 0 ? "右" : "左"}に ${Math.abs(dc)} マス`] : []), ...(dr !== 0 ? [`${dr > 0 ? "下" : "上"}に ${Math.abs(dr)} マス`] : [])].join("・");
}

const overlay = compiled(
  {
    id: "evolmino.overlay",
    name: "前後のブロックを重ねる",
    kind: "pattern",
    lookFor: "矢印の上で続く 2 つのブロックで、どちらにも □ がいくつか決まっているものを探してみましょう。",
    description:
      "矢印の上で続く 2 つのブロックは、前のブロックをそのままずらして □ を 1 つ加えると、後のブロックになります。" +
      "そこで、前のブロックの □ がすべて後のブロックの広がれるマスに重なり、後のブロックの □ が、加えた 1 つを除いて前のブロックの広がれるマスに重なるような、ずらし方を探します。" +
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
  (_problem, { facts: [before, after, between, offsets] }, lookFor) => {
    const moves: { dr: number; dc: number }[] = [];
    for (let i = 0; i + 1 < offsets.length; i += 2) moves.push({ dr: offsets[i], dc: offsets[i + 1] });
    const same = "重なるマスどうしは、B に加えた □ を除いて、□ があるかないかが同じにな";
    return {
      pointers: pointTo(lookFor, cellHighlights([...before, ...after], "focus"), "枠で囲んだ 2 つのブロックで、前のブロックをそのままずらして後のブロックに重ねられる場所を探してみましょう。"),
      reasons: [...labeled("A", cellHighlights(before, "reason")), ...labeled("B", cellHighlights(after, "reason")), ...cellHighlights(between, "reason")],
      guide: "矢印で A のすぐ次のブロック B は、A をそのままずらして □ を足した形です。A の □ も B の □ もはみ出さないように重ねられるずらし方を探して、? がどうなるか考えてみましょう",
      message:
        moves.length === 1
          ? `矢印で A のすぐ次のブロック B は、A をそのままずらして □ を足した形です。A の □ が B の広がれるマスに収まり、B の □ も、加えた □ のほかは A の広がれるマスに収まるずらし方は、${tellMove(moves[0].dr, moves[0].dc)}だけです。そのとき${same}ります`
          : `矢印で A のすぐ次のブロック B は、A をそのままずらして □ を足した形です。A の □ が B の広がれるマスに収まり、B の □ も、加えた □ のほかは A の広がれるマスに収まるずらし方は、${moves.map((w) => tellMove(w.dr, w.dc)).join("と、")}の ${moves.length} 通りです。${same}るので、? は${moves.length === 2 ? "どちらの" : "どの"}ずらし方でも同じに決まります`,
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
  /** For "no-room", the cells the later of the two blocks may spread over; for "not-next-shape" told by cases, those of the earlier. */
  room: number[];
  /** The cells its measure speaks of. */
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
export function toldRefusal(problem: EvolminoProblem, state: BoardState, refusal: Refusal, anchor: number, taken: number[], avoid = -1): Refusal {
  if (!(refusal.kind === "no-room" && refusal.numbers[1]) && refusal.kind !== "not-next-shape") return refusal;
  const row = engineOf(problem).refusalTold(...boardOf(state), anchor, Uint32Array.from(taken), avoid);
  return row.length > 0 ? refusalOf([...row]) : refusal;
}

/** Letters for the places a hint names, one per place, in the order they are first named. */
class Places {
  private readonly named: { key: string; label: string; cells: number[] }[] = [];
  private code: number;

  constructor(first: string) {
    this.code = first.charCodeAt(0);
  }

  name(cells: readonly number[]): string {
    const key = [...cells].sort((a, b) => a - b).join(",");
    const known = this.named.find((place) => place.key === key);
    if (known) return known.label;
    const label = String.fromCharCode(this.code++);
    this.named.push({ key, label, cells: [...cells] });
    return label;
  }

  highlights(): Deduction["reasons"] {
    return this.named.flatMap(({ label, cells }) => labeled(label, cellHighlights(cells, "reason")));
  }

  /**
   * Names for single cells that the cases of a hint speak of, each shown with its case alone: the
   * letter of the cell where the hint has one, or else one after the hint's own.
   */
  forCases(): CaseMarks {
    const known = new Map(this.named.filter((place) => place.cells.length === 1).map((place) => [place.cells[0], place.label]));
    return new CaseMarks(known, this.code);
  }
}

class CaseMarks {
  private readonly own = new Map<number, string>();
  private readonly known: Map<number, string>;
  private code: number;

  constructor(known: Map<number, string>, code: number) {
    this.known = known;
    this.code = code;
  }

  /** The name of the cell, with the highlight drawing it when the hint draws none. */
  name(cell: number): { label: string; highlights: Deduction["reasons"] } {
    const known = this.known.get(cell);
    if (known) return { label: known, highlights: [] };
    const label = this.own.get(cell) ?? String.fromCharCode(this.code++);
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

/** Whether the reasons are few and each tells what a player can check on the board, so that the hint tells them one by one. */
function concrete(refusals: Refusal[]): boolean {
  return refusals.length <= FEW_WAYS && refusals.every(({ kind }) => kind !== "no-partner" && kind !== "untold");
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
  return ` ${places.name(cells)} `;
}

/**
 * Why the block made cannot be, in a sentence without its full stop. `block` tells the block made,
 * `self` names the block on the arrow that it grows from, `other` the block it is compared with
 * and `room`, when lettered, the cells the later of the two may spread over. `said` keeps what a
 * hint telling several has said already, to say it once, and `mark` names the cells a measure speaks of.
 */
function tellRefusal({ kind, numbers, cases, marks }: Refusal, block: string, self: string, other: string, room: string, said: Set<string>, mark: Mark): string {
  const [after] = numbers;
  const once = (text: string) => (said.has(text) ? "" : (said.add(text), text));
  switch (kind) {
    case "too-large":
      return `${block}は ${numbers[0]} マス以上になりますが、${self} が広がれるのは ${numbers[1]} マスまでです`;
    case "outgrown": {
      const [, between, least, most] = numbers;
      const counted = between > 0 ? `間のブロック ${between} つの分も合わせて、` : "";
      return after
        ? `${block}は ${least} マス以上になるので、矢印でそれより後にあるブロック ${other} は、${counted}${least + 1 + between} マス以上になるはずです。しかし、${other} は広がっても ${most} マスまでです`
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
      const [, least, most, otherLeast, otherMost] = numbers;
      const sized = (from: number, to: number) => (from === to ? `${from} マス` : `${from}〜${to} マス`);
      return `${block}は ${other} のすぐ${after ? "前" : "次"}のブロックになり、${other} よりちょうど 1 マスだけ${after ? "小さく" : "大きく"}なるはずです。しかし、${block}は ${sized(least, most)}、${other} は ${sized(otherLeast, otherMost)}です`;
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
}

/** The reasons a hint goes through no cases for, in full sentences. */
function uncased(reasons: Told[]): string {
  return reasons.flatMap(({ text, cased }) => (cased ? [] : [`${text}。`])).join("");
}

const MISFIT = "大きさや形が、同じ矢印の上のほかのブロックと合わなくなります";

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

/** The names in a row, as 「B、C と D」. */
function listed(names: string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join("、")} と ${names.at(-1)}` : names[0];
}

/** What a guide asks to compare the block made with: the places its reasons name beyond the blocks it may join. */
function comparing(names: string[]): string {
  return names.length > 0 ? `矢印の上のブロックやその広がれるマス（${names.join("、")}）と比べて` : "広がれるマスの数と比べて";
}

/**
 * The contradiction of a block off the arrows that no arrow cell takes, told by why each arrow cell
 * it reaches does not, from the rows `noFitWhy` of the compiled engine gives; null when they are
 * too many or not told one by one.
 */
export function tellNoFit(
  problem: EvolminoProblem,
  state: BoardState,
  piece: number[],
  [[count], ...rows]: number[][],
): Pick<Contradiction, "message" | "highlights" | "reasonCases" | "reasonCasesIntro" | "afterCases"> | null {
  const reached = rows.slice(0, count).map(([placed, ...cells]) => ({ placed: placed === 1, cells }));
  const found = rows.slice(count).map(refusalOf);
  const refusals = concrete(found) ? found.map((refusal, i) => toldRefusal(problem, state, refusal, reached[i].cells[0], piece)) : found;
  if (reached.length === 0 || !concrete(refusals)) return null;
  const places = new Places("A");
  const rooms: Rooms = { of: new Map(), cells: new Set() };
  const said = new Set<string>();
  const names = reached.map((x) => places.name(x.cells));
  const cases = new ReasonCases();
  // ! is drawn on the first cell of the block.
  const fixed: Fixed = (cell) => (cell !== piece[0] ? undefined : piece.length === 1 ? "!" : null);
  const why = refusals.map((refusal, i) => {
    const other = refusal.other.length > 0 ? places.name(refusal.other) : "";
    const room = roomName(places, rooms, refusal, refusal.numbers[0] ? other : names[i]);
    const cased = cases.add(refusal, `! のブロックを ${names[i]} とつなぐとき`, other, room, fixed);
    return { cased, text: tellRefusal(refusal, `${names[i]} とつないだブロック`, names[i], other, room, said, markBy(fixed, (cell) => places.name([cell]))) };
  });
  const kinds = reached.every((x) => x.placed) ? "矢印のマスを含むブロック" : reached.some((x) => x.placed) ? "矢印のマスや、それを含むブロック" : "矢印のマス";
  const fills = comparedFills(refusals, (i) => [...piece, ...reached[i].cells]);
  const joins = `! のブロックは、矢印のマスを含むまで広がるので、${kinds} ${listed(names)} ${reached.length === 1 ? "" : reached.length === 2 ? "のどちらか" : "のどれか"}とつながります。`;
  const message = `${joins}${why.map(({ text }) => text).join("。")}。${fills.length > 0 ? `${FILLS}。` : ""}`;
  const direct = uncased(why);
  const joinsNone = `! のブロックは ${reached.length === 1 ? `${names[0]} とつなげません` : `${listed(names)} の${reached.length === 2 ? "どちら" : "どれ"}ともつなげません`}`;
  const { reasonCases, reasonCasesIntro, reasonCasesLead, afterCases } = cases.led(places, joins, `${direct}${cases.ruledOut(direct !== "")}ないので、${joinsNone}。`, "! のブロック");
  const read = [...(reasonCasesIntro === undefined ? [] : [reasonCasesIntro]), ...(reasonCasesLead === undefined ? [] : [reasonCasesLead]), ...(reasonCases ?? []).map((c) => c.message), ...(afterCases === undefined ? [] : [afterCases]), message];
  const { retell, relabel } = lettersAsRead(read, [...places.highlights(), ...(reasonCases ?? []).flatMap((c) => c.highlights)], true);
  return {
    message: retell(message),
    highlights: [...fills, ...cellHighlights(piece, "error").map((h, i) => (i === 0 ? { ...h, label: "!" } : h)), ...relabel(places.highlights())],
    reasonCases: reasonCases?.map((c) => ({ ...c, message: retell(c.message), highlights: relabel(c.highlights) })),
    ...(reasonCasesIntro === undefined ? {} : { reasonCasesIntro: retell(reasonCasesIntro) }),
    ...(reasonCasesLead === undefined ? {} : { reasonCasesLead: retell(reasonCasesLead) }),
    ...(afterCases === undefined ? {} : { afterCases: retell(afterCases) }),
  };
}

/** Why two blocks on an arrow cannot both be, numbered as `Clash` of the compiled engine tells it. */
const CLASHES = ["outgrown", "overgrown", "no-room", "less-one", "untold"] as const;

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
  const block = (cells: number[], label: string) => {
    const at = Math.max(0, cells.findIndex((c) => !marks.includes(c)));
    return cellHighlights(cells, "error").map((h, i) => (i === at ? { ...h, label } : h));
  };
  return {
    message,
    highlights: [
      ...(filled ? [...cellHighlights(room, "room"), ...cellHighlights(shape, "shape"), ...(closed ? [] : labeled("C", cellHighlights(spread, "reason")))] : []),
      ...block(earlier, "A"),
      ...block(later, "B"),
      ...named.flatMap((label, i) => labeled(label, cellHighlights([marks[i]], "reason"))),
    ],
  };
}

const fittingAnchor = compiled(
  {
    id: "evolmino.fitting-anchor",
    name: "ブロックをつなげる矢印のマス",
    kind: "rule",
    lookFor: "まだ矢印のマスを含まないブロックについて、届く矢印のマスのうち、つないでも大きさや形が合うものがどれか調べてみましょう。",
    description:
      "矢印のマスを含まないブロックは、いずれ矢印のマスを 1 つ含むまで広がります。届く矢印のマスがいくつかあっても、そこまで広げたブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなるなら、その矢印のマスにはつなげません。" +
      "大きくなりすぎて後のブロックがそれより大きくなれない場合や、できる形が後のブロックの広がれるマスに収まらない場合です。" +
      "つなげる矢印のマスが限られていれば、どれにつなぐにも必ず通るマスに □ を置きます。" +
      "また、□ を置くと、つなげる矢印のマスがどれも使えなくなるマスには、□ を置けません。矢印のマスに □ を置いてできるブロックが、つなげる矢印のマスのどれとも並べられない場合や、ブロックの隣に □ を置くと大きさや形が合わなくなる場合です。" +
      "大きさや形を比べるまでもなく、届く矢印のマスが 1 つしかない場合が「届く矢印のマスが 1 つ」です。",
    difficulty: 5,
  },
  (problem, { facts: [[told, fittings, ruleds], piece, ...rows], changes }, lookFor, state) => {
    const candidates = rows.slice(0, fittings + ruleds).map(([placed, ...cells]) => ({ placed: placed === 1, cells }));
    const refusals = rows.slice(fittings + ruleds).map(refusalOf);
    const fitting = candidates.slice(0, fittings);
    const ruled = candidates.slice(fittings);
    const target = changes.length === 1 ? changes[0].index : -1;
    const one = fitting.length === 1 ? fitting[0] : null;
    const places = new Places("A");
    const rooms: Rooms = { of: new Map(), cells: new Set() };
    const said = new Set<string>();
    places.name(piece);
    const fittingNames = one && !one.placed ? [] : fitting.map((x) => places.name(x.cells));
    const decided = decidedCells(changes.map((ch) => ch.index));
    // An arrow cell the hint decides is named as what it decides, not by a letter of its own too.
    const ruledNames = ruled.map((x) => {
      const name = x.placed ? undefined : decided(x.cells[0]);
      return name === undefined ? places.name(x.cells) : name;
    });
    const ruledNamed = ruledNames.filter((name) => name !== null);
    const ruledList = ruledNamed.length < ruled.length ? `${ruledNamed.length > 0 ? `${listed(ruledNamed)} や、` : ""}? のうち A から届く矢印のマス` : `${listed(ruledNamed)} `;
    const joinedTo = (x: { placed: boolean }, name: string) => `${name} ${x.placed ? "につないだ" : "までつないだ"}ブロック`;
    const joining = (x: { placed: boolean }, name: string) => `${name} ${x.placed ? "に" : "まで"}つなぐとき`;
    const cases = new ReasonCases();
    // The block of each of several cells decided alike has cells of its own, which go unnamed.
    const ofOne: Fixed = target < 0 ? () => null : decided;
    const tell = (refusal: Refusal, block: string, self: string, joins: string, fixed: Fixed): Told => {
      const other = refusal.other.length > 0 ? places.name(refusal.other) : "";
      const room = roomName(places, rooms, refusal, refusal.numbers[0] ? other : self);
      const cased = cases.add(refusal, joins, other, room, fixed);
      return { cased, text: tellRefusal(refusal, block, self, other, room, said, markBy(fixed, (cell) => places.name([cell]))) };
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
    const misfits: Told[] = ruledTold
      ? ruled.map((x, i) => tell(ruledWhy[i], `A を ${joinedTo(x, ruledNamed[i])}`, ruledNamed[i], `A を ${joining(x, ruledNamed[i])}`, decided))
      : [{ cased: false, text: `${ruledList}までつなぐと、できるブロックの${MISFIT}` }];
    const ruledCases = cases.count;
    const names = listed(fittingNames);
    const grown: Told[] =
      told === 4
        ? [tell(grownWhy[0], `? を通らずに A を ${joinedTo(fitting[0], names)}`, names, `? を通らずに A を ${joining(fitting[0], names)}`, ofOne)]
        : told !== 3
          ? []
          : concrete(grownWhy)
            ? fitting.map((x, i) => tell(grownWhy[i], `それを ${joinedTo(x, fittingNames[i])}`, fittingNames[i], `? に □ を置いて A とつなげ、それを ${joining(x, fittingNames[i])}`, ofOne))
            : [{ cased: false, text: `それを ${listed(fittingNames)} までつないだブロックの${MISFIT}` }];
    const pointers = pointTo(lookFor, cellHighlights(piece, "focus"), "枠で囲んだブロックが届く矢印のマスそれぞれについて、そこまで広げたブロックの大きさと形を考えてみましょう。");
    const grows = "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。";
    const others = ruled.length > 0 ? "ほかに届く矢印のマス" : "届く矢印のマス";
    const allPlaced = fitting.every((z) => z.placed);
    const only = allPlaced ? `${names} のブロックのものだけ` : `${names} だけ`;
    const any = fitting.length === 2 ? "どちら" : "どれ";
    const told3 = `${others}は ${only}です。? に □ を置くと A とつながります。`;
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
      () => `${others}は ${only}です。? に □ を置くと、${allPlaced ? "" : `${names} に □ を置けなくなるか、`}A を ${names} までつないだブロックの大きさや形が、? のブロックと合わなくなります`,
      () => `${told3}${grown.map(({ text }) => text).join("。")}`,
      () => `${others}は ${only}です。${grown[0].text}`,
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
      `まだ矢印のマスを含まないブロック A を${reached ? ` ${reached} ` : "矢印のマス"}までつないだとき、できるブロックの大きさや形が同じ矢印の上のほかのブロックと合うか` +
      `${compared.length > 0 ? `、${comparing(compared)}` : ""}確かめて、? がどうなるか考えてみましょう`;
    return { pointers, reasons, guide, message, ...cases.led(places, grows, after, told === 3 ? "? に □ を置いたブロック" : "A ") };
  },
);

const noFit = compiled(
  {
    id: "evolmino.no-fit",
    name: "どの矢印にもつなげないマス",
    kind: "rule",
    lookFor: "□ を置くと、そのブロックをどの矢印のマスまで広げても、矢印の上のほかのブロックと大きさや形が合わなくなるマスを探してみましょう。",
    description:
      "□ を置いたマスは、矢印のマスをちょうど 1 つ含むブロックの一部になります。そのブロックは、同じ矢印の上のほかのブロックと、先へ進むごとに □ を 1 つ加えた形で並ばなければなりません。" +
      "□ を置いてできるブロックを、届く矢印のマスのどれまで広げても、大きくなりすぎて後のブロックがそれより大きくなれなかったり、できる形が後のブロックの広がれるマスに収まらなかったりするなら、そのマスに □ は置けません。" +
      "矢印のマスを含むブロックの隣のマスも、□ を置いてつながったブロックがそうなるなら同じです。" +
      "ブロックの大きさの限度だけで分かる場合が「大きさが足りず届かないマス」です。",
    difficulty: 6,
  },
  (problem, { facts: [[beside, count], ...rows], changes }, lookFor, state) => {
    const reached = rows.slice(0, count).map(([placed, ...cells]) => ({ placed: placed === 1, cells }));
    const found = rows.slice(count).map(refusalOf);
    // Each of several cells decided alike is of a block of its own, which no cases of one tell.
    const refusals = changes.length === 1 && concrete(found) ? found.map((refusal, i) => toldRefusal(problem, state, refusal, reached[i].cells[0], [changes[0].index])) : found;
    const places = new Places("A");
    const rooms: Rooms = { of: new Map(), cells: new Set() };
    const said = new Set<string>();
    const names = reached.map((x) => places.name(x.cells));
    const cases = new ReasonCases();
    // The block of each of several cells decided alike has cells of its own, which go unnamed.
    const decided: Fixed = changes.length === 1 ? decidedCells([changes[0].index]) : () => null;
    const tell = (i: number, block: string): Told => {
      const other = refusals[i].other.length > 0 ? places.name(refusals[i].other) : "";
      const room = roomName(places, rooms, refusals[i], refusals[i].numbers[0] ? other : names[i]);
      const cased = cases.add(refusals[i], `? に □ を置いて ${names[i]} とつなぐとき`, other, room, decided);
      return { cased, text: tellRefusal(refusals[i], block, names[i], other, room, said, markBy(decided, (cell) => places.name([cell]))) };
    };
    const cells = reached.flatMap((x) => x.cells);
    const joins = beside
      ? "? に □ を置くと、矢印のマスを含むブロック A とつながります"
      : `? に □ を置くと、そのブロックは矢印のマスを含むまで広がるので、${reached.every((x) => x.placed) ? "矢印のマスを含むブロック" : reached.some((x) => x.placed) ? "矢印のマスや、それを含むブロック" : "矢印のマス"} ${listed(names)} ${reached.length === 1 ? "" : reached.length === 2 ? "のどちらか" : "のどれか"}とつながります`;
    const told = concrete(refusals) ? reached.map((_, i) => tell(i, beside ? "そうしてできるブロック" : `${names[i]} とつないだブロック`)) : [];
    const why = concrete(refusals)
      ? told.map(({ text }) => text).join("。")
      : beside
        ? `そうしてできるブロックは、${MISFIT}`
        : `しかし、${reached.length === 1 ? `${names[0]} とつなぐと` : `${reached.length === 2 ? "どちら" : "どれ"}とつないでも`}、できるブロックの${MISFIT}`;
    const fills = concrete(refusals) ? comparedFills(refusals, (i) => [...(changes.length === 1 ? [changes[0].index] : []), ...reached[i].cells]) : [];
    const reasons = [...fills, ...places.highlights()];
    const compared = [...new Set(places.highlights().map((h) => h.label!))].slice(names.length);
    const direct = uncased(told);
    const joinsNone = reached.length === 1 ? "ません" : `ないので、? に □ を置くと、${listed(names)} の${reached.length === 2 ? "どちら" : "どれ"}ともつなげません`;
    return {
      pointers: pointTo(
        lookFor,
        cellHighlights(cells, "focus"),
        beside ? "枠で囲んだブロックの隣のマスに □ を置いたとき、つながったブロックの大きさと形を考えてみましょう。" : "枠で囲んだところまでつながるように、まわりのマスに □ を置くと、できるブロックがどんな大きさや形になるか考えてみましょう。",
      ),
      reasons,
      guide: `${joins}。そうしてできるブロックの大きさや形を、${comparing(compared)}、同じ矢印の上のほかのブロックと合うか考えてみましょう`,
      message: `${joins}。${why}${fills.length > 0 ? `。${FILLS}` : ""}`,
      ...cases.led(places, `${joins}。`, `${direct}${cases.ruledOut(direct !== "")}${joinsNone}`, "? に □ を置いたブロック"),
    };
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
