import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import { EvolminoEngine } from "../../native/tokihodoki_engine.js";
import type { BoardState, Deduction, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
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
  return compiledTechnique(engineOf, () => EvolminoEngine.techniqueIds(), technique, explain);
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
    lookFor: "矢印のマスを含むブロックのまわりで、■ を置くと矢印のマスがもう 1 つつながってしまうマスを探してみましょう。",
    description:
      "1 つのブロックが含む矢印のマスはちょうど 1 つです。矢印のマスを含むブロックの隣にある矢印のマスや、矢印のマスを含む 2 つのブロックの間のマスに ■ を置くと、1 つのブロックに矢印のマスが 2 つ入ってしまうので、■ は置けません。",
    difficulty: 1,
    mergesAfterMove: true,
    madeAtOnce: true,
  },
  // Both kinds are told in the same words, as those following one move make one hint.
  (_problem, { facts: [anchored] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(anchored, "focus"), "枠で囲んだブロックのまわりで、■ を置くとほかの矢印のマスとつながるマスを探してみましょう。"),
    reasons: labeled("A", cellHighlights(anchored, "reason")),
    guide: "矢印のマスを含むブロック A の隣の ? に ■ を置くと、A に矢印のマスがもう 1 つつながらないか考えてみましょう",
    message: "? に ■ を置くと、矢印のマスを含むブロック A に矢印のマスがもう 1 つつながって、1 つのブロックに矢印のマスが 2 つ入ってしまいます",
  }),
);

const unreachable = compiled(
  {
    id: "evolmino.unreachable",
    principles: ["evolmino.out-of-reach"],
    name: "矢印に届かないマス",
    kind: "rule",
    lookFor: "■ を置いても、そのブロックがどの矢印のマスにも届かないマスを探してみましょう。",
    description:
      "どのブロックも矢印のマスをちょうど 1 つ含みます。ブロックは ■ を置けるマスを通って広がりますが、ほかの矢印のマスを通ったり、矢印のマスを含むほかのブロックに触れたりはできません。" +
      "そうやってどの矢印のマスからも届かないマスに ■ を置くと、そのブロックは矢印の上に乗れないので、■ は置けません。",
    difficulty: 2,
  },
  (_problem, raw, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cellsOfChanges(raw), "focus"), "枠で囲んだマスから、■ を置けるマスを通って矢印のマスまで行けるか見てみましょう。"),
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
      "矢印のマスを含まないブロックは、いずれ矢印のマスを 1 つ含むまで広がります。ほかの矢印のマスやブロックにぶつからずに届く矢印のマスが 1 つしかなければ、そのマスに ■ を置き、そこまでの道で必ず通るマスにも ■ を置きます。",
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
    lookFor: "■ を置けるマスが少なくなった矢印を探してみましょう。",
    description:
      "どの矢印の上にもブロックが 2 つ以上あります。1 つのブロックは矢印のマスを 1 つしか含まないので、矢印の上には、別々のブロックになる ■ が 2 つ以上必要です。" +
      "隣り合うマスや、同じ ■ のかたまりに接するマスは、どちらにも ■ を置くと 1 つのブロックになってしまいます。" +
      "■ を置けるマスが限られていれば、置き場所が決まります。■ を置くと、矢印の上のほかのマスがどれも同じブロックになってしまうマスには、■ を置けません。",
    difficulty: 2,
  },
  (problem, { facts: [[arrow, plain]], changes }, lookFor) => {
    const cells = problem.arrows[arrow];
    const pointers = pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ矢印で、■ を置けるマスを数えてみましょう。");
    const reasons = labeled("A", cellHighlights(cells, "reason"));
    if (changes[0].value === SQUARE) {
      return {
        pointers,
        reasons,
        guide: `A の矢印の上で、${plain ? "隣り合わないように" : "別々のブロックになるように"} ■ を 2 つ置ける場所を探して、? がどうなるか考えてみましょう`,
        message: plain
          ? "A の矢印の上には、隣り合わないマスに ■ を 2 つ以上置く必要があります。■ を置けるマスのうち、そのように 2 つ選ぶには ? を選ぶしかありません"
          : "A の矢印の上には、別々のブロックになる ■ を 2 つ以上置く必要があります。隣り合うマスや、同じ ■ のかたまりに接するマスは 1 つのブロックになるので、■ を置けるマスのうち、そのように 2 つ選ぶには ? を選ぶしかありません",
      };
    }
    return {
      pointers,
      reasons,
      guide: "? に ■ を置いたとき、A の矢印の上にもう 1 つ、別のブロックになる ■ を置けるか考えてみましょう",
      message: "A の矢印の上には、別々のブロックになる ■ を 2 つ以上置く必要があります。? に ■ を置くと、矢印の上のほかのマスは、■ を置いても ? と同じブロックになってしまいます",
    };
  },
);

const onlyExit = compiled(
  {
    id: "evolmino.only-exit",
    name: "ブロックの出口が 1 つ",
    kind: "rule",
    lookFor: "まだ矢印のマスを含まないブロックで、広げられる先が 1 か所しかないものを探してみましょう。",
    description: "矢印のマスを含まないブロックは、矢印のマスに届くまで広げなければなりません。広げられる先が 1 か所しかなければ、そこに ■ を置きます。",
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
      "矢印の上のブロックは、1 つ前のブロックに ■ を 1 つ加えた形です。形が確定したブロックがあれば、矢印でその次のブロックはその形に ■ を 1 つ加えた形、その前のブロックは ■ を 1 つ除いた形になります。" +
      "その形を、そのブロックの ■ を含むように置ける場所を探すと、どの置き方でも同じになるマスが決まります。",
    example: () =>
      evolminoExample(
        ["x....", "ox.x.", "oxxo.", "x....", "....."],
        [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]]],
        ["right", "bottom"],
      ),
    difficulty: 3,
  },
  (_problem, { facts: [[forward, ways], closed, open] }, lookFor) => {
    const relation = forward ? "A に ■ を 1 つ加えた形" : "A から ■ を 1 つ除いた形";
    const order = forward ? "次" : "前";
    return {
      pointers: pointTo(lookFor, cellHighlights(closed, "focus"), `枠で囲んだブロックの形と、矢印でその${order}のブロックを見てみましょう。`),
      reasons: [...labeled("A", cellHighlights(closed, "reason")), ...labeled("B", cellHighlights(open, "reason"))],
      guide: `A の形は確定しています。矢印でその${order}のブロック B が ${relation}になるように置ける場所を探して、? がどうなるか考えてみましょう`,
      message:
        ways === 1
          ? `矢印で A の${order}のブロック B は、${relation}です。B の ■ を含むようにその形を置ける場所は 1 通りだけです`
          : `矢印で A の${order}のブロック B は、${relation}です。B の ■ を含むようにその形を置ける場所は ${ways} 通りあり、? は${ways === 2 ? "どちらの" : "どの"}置き方でも同じになります`,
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
      "2 つのブロックの間の矢印のマスに、もう ■ を置けるところがなければ、大きさの差はちょうど決まります。",
    difficulty: 3,
  },
  (_problem, { facts: [[told, gap, exact, value, hullBefore, hullAfter, maxBefore, maxAfter], before, after, cellsBetween] }, lookFor) => {
    const exactly = exact === 1;
    const [a, b] = [before.length, after.length];
    const apart = (gap: number) =>
      gap > 1
        ? `A と B の間の矢印の上にはブロックが ${gap - 1} つあり、ほかのマスにはもう ■ を置けないので、B は A よりちょうど ${gap} マスだけ大きくなります`
        : "A と B の間の矢印のマスには ■ を置けないので、B は A のすぐ次のブロックで、A よりちょうど 1 マスだけ大きくなります";
    const between = (gap: number) => (gap > 1 ? `A と B の間にはブロックが ${gap - 1} つあるので、` : "");
    const grown = (name: string, hull: number, value: number) =>
      hull === value ? `${name} が広がれるのはちょうど ${value} マスなので、? をすべて使います` : `${name} がそこまで大きくなるには、? を通って広がるしかありません`;
    const stopped = (core: number, value: number) => (core === value ? `もう ${value} マスあるので、これ以上大きくなれません` : "? に広がると、隣の ■ とつながってそれを超えてしまいます");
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
    name: "大きさが足りず届かないマス",
    kind: "rule",
    lookFor: "矢印の上のブロックがどこまで大きくなれるかを考えて、どのブロックも広がってこられないマスを探してみましょう。",
    description:
      "■ を置いたマスは、矢印のマスを含むブロックの一部になります。矢印の上のブロックは 1 マスずつ大きくなるので、後にあるブロックが広がれるマスが少なければ、前にあるブロックの大きさも限られます。" +
      "まわりのブロックがそれぞれ大きくなれる限度まで広がっても届かないマスには、■ を置けません。" +
      "どのブロックも広がってこられないマスに ■ を置けない「矢印に届かないマス」を、ブロックの大きさの限度まで考えに入れたものです。",
    difficulty: 4,
  },
  (_problem, { facts: [[count, first, gap, value, maxAfter, maxBefore], cores, other] }, lookFor) => {
    const single = count === 1;
    const all = count === 2 ? "どちら" : "どれ";
    const between = single && gap > 1 ? `ブロックが ${gap - 1} つあ` : "";
    const limited = single
      ? first
        ? `A は、矢印でそれより後にあるブロック B が広がっても ${maxAfter} マスまでで、${between ? `A と B の間には${between}るので、` : "B より小さいので、"}${value} マスまでです`
        : `A は、矢印でその前にあるブロック B が広がっても ${maxBefore} マスまでで、${between ? `B と A の間の矢印の上には${between}り、ほかのマスにはもう ■ を置けないので、` : "B と A の間の矢印のマスには ■ を置けないので、"}${value} マスまでです`
      : `A のブロックは${all}も、矢印でその前後にあるブロックより大きくなりすぎないように、大きさが限られています`;
    return {
      pointers: pointTo(lookFor, cellHighlights(cores, "focus"), "枠で囲んだブロックが、矢印の前後のブロックと比べてどこまで大きくなれるか考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(cores, "reason")), ...(single ? labeled("B", cellHighlights(other, "reason")) : [])],
      guide: `? に ■ を置くと、そのブロックは矢印のマスを含むまで広がるので、A とつながります。A がどこまで大きくなれるかを${single ? "、矢印の上のブロック B と比べて" : ""}考えてみましょう`,
      message: `? に ■ を置くと、そのブロックは矢印のマスを含むまで広がるので、${single ? "A " : `A の${all}か`}とつながります。${limited}。? まで広がると、それを超えてしまいます`,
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
  return `${x.core.length > 1 ? "隣の ■ とつながって、" : ""}${tellSizes(x.sizes, open)}のブロック`;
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
    lookFor: "矢印のマスのうち、■ を置くと、できるブロックの大きさが矢印の上のほかのブロックと合わなくなるものを探してみましょう。",
    description:
      "矢印の上のブロックは、先へ進むごとにちょうど 1 マスずつ大きくなります。矢印のマスに ■ を置くと、隣の ■ とつながったブロックができます。" +
      "そのブロックが、矢印で前にあるブロックより大きくなれなかったり、後にあるブロックより小さくなれなかったりすれば、そのマスに ■ は置けません。" +
      "また、矢印の上にはブロックが 2 つ以上あるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックがあります。" +
      "矢印の上のほかのどのマスに ■ を置いてもそのようなブロックにならなければ、やはりそのマスに ■ は置けません。",
    difficulty: 4,
  },
  (problem, raw, lookFor) => {
    const [[told]] = raw.facts;
    if (told === 0) {
      const [[, after], placed, between, core, sizes, placedSizes] = raw.facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの大きさと、矢印でそのすぐ${after ? "前" : "後"}のマスに ■ を置いてできるブロックの大きさを比べてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed, "reason")), ...cellHighlights(between, "reason")],
        guide: `? に ■ を置いてできるブロックの大きさを、矢印でそのすぐ${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message:
          `? と A の間の矢印のマスには ■ を置けないので、? に ■ を置くと、そのブロックは A のすぐ${after ? "前" : "次"}のブロックになり、A よりちょうど 1 マスだけ${after ? "小さく" : "大きく"}なるはずです。` +
          `しかし、? のブロックは${core.length > 1 ? "隣の ■ とつながって " : " "}${tellSizes(sizesOf(sizes), false)}になり、A は ${tellSizes(sizesOf(placedSizes), false)}なので、そうなりません`,
      };
    }
    if (told === 1) {
      const [[, after, between, least, most, joins], placed] = raw.facts;
      const joined = joins ? "隣の ■ とつながって、" : "";
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの大きさと、矢印でその${after ? "前" : "後"}のマスに ■ を置いてできるブロックの大きさを比べてみましょう。`),
        reasons: labeled("A", cellHighlights(placed, "reason")),
        guide: `? に ■ を置いてできるブロックの大きさを、矢印でそれより${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message: after
          ? `? に ■ を置くと、${joined}${least} マス以上のブロックになります。そのとき、矢印でそれより後にあるブロック A は、広がっても ${most} マスまでなので、${between > 0 ? `? と A の間のブロック ${between} つの分も合わせて、? のブロックより ${between + 1} マス以上大きくはなれません` : "? のブロックより大きくなれません"}`
          : `矢印で ? より前にあるブロック A は、もう ${least} マスあります。? に ■ を置いても、そのブロックは ${most} マスまでしか広がれないので、${between > 0 ? `A と ? の間のブロック ${between} つの分も合わせて、A より ${between + 1} マス以上大きくはなれません` : "A より大きくなれません"}`,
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
      ...(cells ? [`ほかのマス ${letter} に ■ を置いても、その大きさのブロックにはなりません`] : []),
    ];
    return {
      pointers: pointTo(lookFor, cellHighlights(alone.cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、■ を置いてできるブロックの大きさを考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(placed.flatMap((o) => o.candidate.core), "reason")), ...labeled(letter, cellHighlights(open, "reason"))],
      guide: `? に ■ を置いてできるブロックの大きさを数えて、矢印の上でそのすぐ前やすぐ後に置けるブロックがあるか、${[...(blocks ? ["ブロック A "] : []), ...(cells ? [`ほかのマス ${letter} `] : [])].join("と")}で確かめてみましょう`,
      message: `? に ■ を置くと、${tellBlock(x, others)}になります。${tellNeed(others)}。しかし、${told2.join("。")}`,
    };
  },
);

const shapeMisfit = compiled(
  {
    id: "evolmino.shape-misfit",
    name: "形の合わない矢印のマス",
    kind: "rule",
    lookFor: "矢印のマスのうち、■ を置くと、できるブロックの形が矢印の上のほかのブロックと合わなくなるものを探してみましょう。",
    description:
      "矢印の上のブロックは、1 つ前のブロックをそのままずらして ■ を 1 つ加えた形です。そのため、後にあるブロックは、前にあるブロックの形をそのまま含みます。" +
      "矢印のマスに ■ を置いてできるブロックの形が、後にあるブロックの広がれるマスに収まらなかったり、前にあるブロックの形が、そのブロックの広がれるマスに収まらなかったりすれば、そのマスに ■ は置けません。" +
      "矢印の上にまだほかのブロックがないときも、ほかのどのマスに ■ を置いても大きさか形が合わなければ、ブロックを 2 つ以上置けないので、そのマスに ■ は置けません。",
    difficulty: 5,
  },
  (problem, raw, lookFor) => {
    const [[told]] = raw.facts;
    if (told === 0) {
      const [[, after], placed, between] = raw.facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの形と、矢印でそのすぐ${after ? "前" : "後"}のマスに ■ を置いてできるブロックの形を比べてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed, "reason")), ...cellHighlights(between, "reason")],
        guide: `? に ■ を置いてできるブロックの形を、矢印でそのすぐ${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message:
          `? と A の間の矢印のマスには ■ を置けないので、? に ■ を置くと、そのブロックは A のすぐ${after ? "前" : "次"}のブロックになり、${after ? "そのままずらして ■ を足すと A の形になる" : "A をそのままずらして ■ を足した形になる"}はずです。` +
          "しかし、大きさが合っても、片方をずらしてもう片方に重ねられる形になりません",
      };
    }
    if (told === 1) {
      const [[, after], placed] = raw.facts;
      return {
        pointers: pointTo(lookFor, cellHighlights(placed, "focus"), `枠で囲んだブロックの形と、矢印でその${after ? "前" : "後"}のマスに ■ を置いてできるブロックの形を比べてみましょう。`),
        reasons: labeled("A", cellHighlights(placed, "reason")),
        guide: `矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に ■ を置いてできるブロックの形を、矢印でそれより${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message: after
          ? "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に ■ を置くと隣の ■ とつながりますが、そのブロックの形は、矢印でそれより後にあるブロック A が広がれるマスに収まりません"
          : "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に ■ を置いても、そのブロックが広がれるマスに、矢印でそれより前にあるブロック A の形は収まりません",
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
      pointers: pointTo(lookFor, cellHighlights(alone.cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、■ を置いてできるブロックの大きさと形を考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(cellsOf(sized), "reason")), ...labeled(letter, cellHighlights(cellsOf(shaped), "reason"))],
      guide: `? に ■ を置いてできるブロックの大きさと形を考えて、矢印の上でそのすぐ前やすぐ後に置けるブロックがあるか、${sized.length > 0 ? "A と B" : "A"} で確かめてみましょう`,
      message:
        `? に ■ を置くと、${tellBlock(x, others)}になります。矢印の上で続くブロックは、前のブロックをそのままずらして ■ を足した形になるので、すぐ前かすぐ後に、そのようなブロックが必要です。しかし、` +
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
    lookFor: "矢印の上で続く 2 つのブロックで、どちらにも ■ がいくつか決まっているものを探してみましょう。",
    description:
      "矢印の上で続く 2 つのブロックは、前のブロックをそのままずらして ■ を 1 つ加えると、後のブロックになります。" +
      "そこで、前のブロックの ■ がすべて後のブロックの広がれるマスに重なり、後のブロックの ■ が、加えた 1 つを除いて前のブロックの広がれるマスに重なるような、ずらし方を探します。" +
      "ずらし方が限られていれば、片方の ■ に重なるマスはもう片方でも ■ になり、片方で ■ を置けないマスに重なるマスには、もう片方でも ■ を置けません。" +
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
    const same = "重なるマスどうしは、B に加えた ■ を除いて、■ があるかないかが同じにな";
    return {
      pointers: pointTo(lookFor, cellHighlights([...before, ...after], "focus"), "枠で囲んだ 2 つのブロックで、前のブロックをそのままずらして後のブロックに重ねられる場所を探してみましょう。"),
      reasons: [...labeled("A", cellHighlights(before, "reason")), ...labeled("B", cellHighlights(after, "reason")), ...cellHighlights(between, "reason")],
      guide: "矢印で A のすぐ次のブロック B は、A をそのままずらして ■ を足した形です。A の ■ も B の ■ もはみ出さないように重ねられるずらし方を探して、? がどうなるか考えてみましょう",
      message:
        moves.length === 1
          ? `矢印で A のすぐ次のブロック B は、A をそのままずらして ■ を足した形です。A の ■ が B の広がれるマスに収まり、B の ■ も、加えた ■ のほかは A の広がれるマスに収まるずらし方は、${tellMove(moves[0].dr, moves[0].dc)}だけです。そのとき${same}ります`
          : `矢印で A のすぐ次のブロック B は、A をそのままずらして ■ を足した形です。A の ■ が B の広がれるマスに収まり、B の ■ も、加えた ■ のほかは A の広がれるマスに収まるずらし方は、${moves.map((w) => tellMove(w.dr, w.dc)).join("と、")}の ${moves.length} 通りです。${same}るので、? は${moves.length === 2 ? "どちらの" : "どの"}ずらし方でも同じに決まります`,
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
      "どの矢印の上にもブロックが 2 つ以上あり、続くブロックは、前のブロックをそのままずらして ■ を 1 つ加えた形です。そのため、どのブロックにも、すぐ前かすぐ後に、大きさが 1 マスだけ違って形の合うブロックがあります。" +
      "矢印の上のブロックについて、そのようなブロックを置けるマスが 1 つしかなければ、そのマスに ■ を置きます。" +
      "まだブロックのない矢印でも、隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法が限られていれば、どう選んでも入るマスに ■ を置きます。" +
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
        message: "矢印の上にはブロックが 2 つ以上あるので、ブロック A のすぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックがあり、片方をそのままずらすともう片方に重なります。矢印の上のマスのうち、■ を置いてそのようなブロックにできるのは ? だけです",
      };
    }
    const cells = problem.arrows[arrow];
    return {
      pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、■ を置いてできるブロックの大きさと形を考えてみましょう。"),
      reasons: labeled("A", cellHighlights(cells, "reason")),
      guide: "A の矢印の上で、隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法を探して、? がどうなるか考えてみましょう",
      message:
        "A の矢印の上にはブロックが 2 つ以上あり、続くブロックは、前のブロックをそのままずらして ■ を足した形になります。" +
        (ways === 1 ? "隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法は、? を選ぶ 1 通りだけです" : "隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶと、どう選んでも ? が入ります"),
    };
  },
);

const fittingAnchor = compiled(
  {
    id: "evolmino.fitting-anchor",
    name: "ブロックをつなげる矢印のマス",
    kind: "rule",
    lookFor: "まだ矢印のマスを含まないブロックについて、届く矢印のマスのうち、つないでも大きさや形が合うものがどれか調べてみましょう。",
    description:
      "矢印のマスを含まないブロックは、いずれ矢印のマスを 1 つ含むまで広がります。届く矢印のマスがいくつかあっても、そこまで広げたブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなるなら、その矢印のマスにはつなげません。" +
      "つなげる矢印のマスが限られていれば、どれにつなぐにも必ず通るマスに ■ を置きます。" +
      "また、■ を置くと、つなげる矢印のマスがどれも使えなくなるマスには、■ を置けません。矢印のマスに ■ を置いてできるブロックが、つなげる矢印のマスのどれとも並べられない場合や、ブロックの隣に ■ を置くと大きくなりすぎる場合です。" +
      "大きさや形を比べるまでもなく、届く矢印のマスが 1 つしかない場合が「届く矢印のマスが 1 つ」です。",
    difficulty: 5,
  },
  (_problem, { facts: [[told, fittings, ruleds], piece, ...rows], changes }, lookFor) => {
    const candidates = rows.map(([placed, ...cells]) => ({ placed: placed === 1, cells }));
    const fitting = candidates.slice(0, fittings);
    const ruled = candidates.slice(fittings, fittings + ruleds);
    const cellsOf = (list: typeof candidates) => list.flatMap((x) => x.cells);
    const one = fitting.length === 1 ? fitting[0] : null;
    const names = one && !one.placed ? { fitting: "", ruled: "B" } : { fitting: "B", ruled: "C" };
    const reasons = [
      ...labeled("A", cellHighlights(piece, "reason")),
      ...(names.fitting ? labeled(names.fitting, cellHighlights(cellsOf(fitting), "reason")) : []),
      ...labeled(names.ruled, cellHighlights(cellsOf(ruled), "reason")),
    ];
    const pointers = pointTo(lookFor, cellHighlights(piece, "focus"), "枠で囲んだブロックが届く矢印のマスそれぞれについて、そこまで広げたブロックの大きさと形を考えてみましょう。");
    const grows = "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。";
    const misfit = ruled.length > 0 ? `${names.ruled} までつなぐと、できるブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります。` : "";
    const others = ruled.length > 0 ? "ほかに届く矢印のマス" : "届く矢印のマス";
    const allPlaced = fitting.every((z) => z.placed);
    const only = allPlaced ? "B のブロックのものだけ" : "B だけ";
    const any = fitting.length === 2 ? "どちら" : "どれ";
    const reached = [names.fitting, ruled.length > 0 ? names.ruled : ""].filter((n) => n).join(" や ");
    const checking = `まだ矢印のマスを含まないブロック A を ${reached} までつないだとき、できるブロックの大きさや形が同じ矢印の上のほかのブロックと合うか確かめて、? がどうなるか考えてみましょう`;
    const messages = [
      () =>
        one
          ? one.placed
            ? `${others}は ${only}で、A を B につなぐには ? を通るしかありません`
            : changes.length === 1
              ? `${others}は ? だけです`
              : `${others}は ? の中の 1 マスだけで、A をそのマスまでつなぐには ? をすべて通るしかありません`
          : `${others}は ${only}で、${any}につなぐにも ? を通るしかありません`,
      () => `${others}は ${only}です。? に ■ を置くと、B には ■ を置けなくなります`,
      () => `${others}は ${only}です。? に ■ を置くと、${allPlaced ? "" : "B に ■ を置けなくなるか、"}A を B までつないだブロックの大きさや形が、? のブロックと合わなくなります`,
      () => `${others}は ${only}です。? に ■ を置くと A とつながり、それを B までつないだブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります`,
    ];
    return { pointers, reasons, guide: checking, message: `${grows}${misfit}${messages[told]()}` };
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
];
