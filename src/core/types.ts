import type { ElementKind, Grid, Segment } from "./grid.ts";
import type { PzprUrl } from "./pzpr-url.ts";
import type { NativeSearch, SolveResult } from "./engine.ts";
import type { SvgBuilder } from "../ui/svg.ts";

export type Layer = "cells" | "edges" | "notes";

/** Player's progress. Value 0 always means "undecided". Meanings of other values are puzzle-specific. */
export interface BoardState {
  cells: number[];
  edges: number[];
  /** Per cell, the bit set of digits noted as possible (bit `d` for digit `d`), or in Yajilin and Light Up, 1 for a clue the player marked as finished. Empty for puzzles without either. */
  notes: number[];
}

/** Notes belong to cells. */
export function elementKind(layer: Layer): ElementKind {
  return layer === "edges" ? "edge" : "cell";
}

export interface Change {
  layer: Layer;
  index: number;
  value: number;
}

export type HighlightRole =
  /** Where the solver should look. */
  | "focus"
  /** Elements whose state is the reason for a deduction. */
  | "reason"
  /** Elements that will be decided by a deduction. */
  | "target"
  /** Element where an assumption is placed. */
  | "assume"
  /** Elements decided while following an assumption. */
  | "derived"
  /** Cells in a straight line along which a reason rules something out, from `index` to `to`. */
  | "sweep"
  /** Cells of a shape a deduction compares with the room it would have to lie in, filled to tell the two apart. */
  | "shape"
  /** Cells of that room. */
  | "room"
  /** Cells of a shortest way joining the cells of such a shape, one of several alike, filled lighter than the shape. */
  | "way"
  | "error";

export interface Highlight {
  kind: ElementKind;
  index: number;
  role: HighlightRole;
  /** Short text drawn next to the element, so that the hint text can name it. */
  label?: string;
  /** For a sweep, the cell in the same row or column it runs to. */
  to?: number;
  /**
   * The other elements the label names with this one as one place, each drawn by a highlight of
   * its own without the label: a block lettered on one of its cells, as the cells beside it are plainly of it.
   */
  rest?: number[];
  /**
   * Whether the highlights sharing its label are one place, though they may lie apart, as the
   * cells a block may spread over on both sides of it: the label is then drawn once, where a
   * letter on each part would read as places sharing a name.
   */
  whole?: boolean;
}

export interface Problem {
  grid: Grid;
}

/** A single application of a technique. */
export interface Deduction {
  techniqueId: string;
  /** Elements that justify the deduction. */
  reasons: Highlight[];
  changes: Change[];
  /**
   * How the technique applies to this occurrence, naming the labeled reasons and `?`, without
   * telling what is decided. Shown along with the technique before the answer.
   */
  guide: string;
  /** Concrete explanation for this occurrence. */
  message: string;
  /**
   * What the message reads as without what it tells of this board alone, as how far apart two
   * places lie on it: deductions found on different boards reason the same way when they read
   * the same here, or in their messages where they have none.
   */
  alike?: string;
  /**
   * How many of the things it rules out it tells by nothing a player can check on the board, as
   * a block whose shape is only said not to go with another: a hint told so is given only when
   * no deduction is told in full.
   */
  unchecked?: number;
  /**
   * Cells filled while the message is told, as a shape and the room it is laid in, and places
   * that the message alone names, lettered as the reasons are. They are kept apart from the
   * reasons: a hint is chosen by what its reasons rest on, and the fills may show where the
   * answer lies, which the guide must not give away.
   */
  fills?: Highlight[];
  /**
   * Whether the message already tells what `?` becomes, so that no sentence follows to tell it
   * again, and what a labeled reason it decides becomes by that label, which then marks it alone.
   */
  tellsValue?: boolean;
  /**
   * `message` without what it tells of `?`, for a deduction deciding places its reasons name too:
   * a step of an assumption may make its changes at those alone.
   */
  messageOfReasons?: string;
  /**
   * Hints that lead to this deduction before the technique is named, the vaguest first. How to
   * narrow down depends on the puzzle and the technique. Without them, the hint tells what to look
   * for and then frames the reasons and the decided elements.
   */
  pointers?: HintPointer[];
  /**
   * Ways ruled out on the way, each put on the board with the rule it breaks, for a deduction
   * that compares the ways something can go. The hint goes through them before the answer.
   */
  cases?: ContradictionCase[];
  /** What the cases are the ways of, as 「進み方」, where nothing is placed and 「置き方」 does not name them. */
  waysNoun?: string;
  /**
   * For cases that each take one place, labeled `仮`, as one value rather than a way to place,
   * what the hint says before going through them, so that they are not told as ways.
   */
  assumingCases?: string;
  /**
   * The cases a reason of the deduction is checked by, when it holds whichever way something
   * goes: each puts its changes on the board and tells why that way cannot be, the message naming
   * the places and `?` as the deduction's own does. The hint goes through them before the answer,
   * as a step of an assumption too.
   */
  reasonCases?: ContradictionCase[];
  /**
   * What the hint says before going through them, without its full stop: what they have in common
   * and what they cover between them. The cases then tell only what each supposes.
   */
  reasonCasesIntro?: string;
  /** What going through them does, in short and without its full stop, told above each of them. */
  reasonCasesLead?: string;
  /**
   * What the hint says in place of `message` once it has gone through them, without its full stop:
   * what they lead to and the reasons told without cases, but nothing they or what introduces them
   * have told. `message` stays the whole of it, for where it is read without the cases.
   */
  afterCases?: string;
  /**
   * Shapes that a reason of the deduction lays over a room wherever they may lie, each to show
   * that it lies within the room nowhere. A hint goes through their stops before the answer,
   * after the cases, moving a copy of the shape from one stop to the next.
   */
  slides?: Slide[];
  /**
   * For a step inside an assumption that is itself concluded from assuming the other value, as
   * when one assumption alone does not lead to a contradiction: that other value.
   */
  assumed?: Change;
  /**
   * For such a step, how that other value breaks: the techniques of the deductions followed from
   * it, in order, and the contradiction they reach, so that the hint tells why it is ruled out.
   */
  refuted?: { techniqueIds: string[]; contradiction: Contradiction };
  /**
   * For a deduction ruling out a value by that value breaking a rule, the value. Where easier
   * techniques lead from it to the contradiction, the hint assumes it and follows them instead, as
   * a player follows steps on the board more easily than a sentence telling why it breaks.
   */
  fails?: Change;
}

/**
 * A shape moved without turning over a room, stopping at every shift worth looking at
 * (`slideStops` in `src/puzzles/common.ts`), to show that no shift lays it within the room.
 */
export interface Slide {
  /** What it shows and how many stops it makes, in full sentences, told beside every stop. */
  message: string;
  /** The cells of the shape where it lies on the board, and those of the room. */
  shape: number[];
  room: number[];
  stops: SlideStop[];
}

/** A shift by rows and columns, with the cells of the shape, as they lie unmoved, that it lays outside the room. */
export interface SlideStop {
  dr: number;
  dc: number;
  off: number[];
}

export interface HintPointer {
  /** Defaults to one telling whether the pointer is about what or where to look. */
  title?: string;
  message: string;
  highlights: Highlight[];
}

/**
 * "rule" (基本ルール): applying a rule to one place, regardless of particular numbers or shapes.
 * "pattern" (定石): a conclusion worth memorizing for a particular number or shape.
 */
export type TechniqueKind = "rule" | "pattern";

export const TECHNIQUE_KIND_LABELS: Record<TechniqueKind, string> = { rule: "基本ルール", pattern: "定石" };

export type Side = "top" | "bottom" | "left" | "right";

/** A small board illustrating a technique: `find` applied to it yields the deduction to show. */
export interface TechniqueExample<P extends Problem> {
  problem: P;
  state: BoardState;
  /** Sides cut out of a larger board rather than lying on the border. */
  open?: Side[];
}

export interface TechniqueSource {
  title: string;
  url: string;
}

export interface Technique<P extends Problem> {
  id: string;
  name: string;
  kind: TechniqueKind;
  /** What to look for on the board, without telling where. */
  lookFor: string;
  description: string;
  example?(): TechniqueExample<P>;
  /** Where the name and the idea of the technique are taken from. */
  source?: TechniqueSource;
  /**
   * The techniques whose descriptions tell the general principles this one is a case of, so that
   * one principle explains them together and the analysis knows them as told (`rediscover.ts --advice`).
   */
  principles?: string[];
  /** Smaller is easier. Techniques are tried in ascending order. */
  difficulty: number;
  /**
   * Whether the deductions following the player's last move make one hint, as when a move decides
   * many elements at once and each of them asks for the same easy step. The words of one of them
   * are shown for all, so they have to read the same.
   */
  mergesAfterMove?: boolean;
  /**
   * Whether a deduction making no key change is a hint only where some key change needs it, as a
   * cross where no line can go: most of them help nothing, and marking them all takes many moves.
   */
  onlyTowardKeyChange?: boolean;
  /**
   * Whether a player makes its deductions at once after each move, without reading, as marks
   * around what the move decided. An assumption keeps them where its contradiction does not need
   * them, as the board of its replay would look unlike the player's without them.
   */
  madeAtOnce?: boolean;
  /** Whether its deductions come before key changes, as a player makes them first wherever they are. */
  precedesKeyChanges?: boolean;
  /** Yields deductions available on the given state. Every change must target an undecided element. */
  find(problem: P, state: BoardState): Iterable<Deduction>;
}

export interface Contradiction {
  message: string;
  highlights: Highlight[];
  /**
   * The ways to check the contradiction one by one, when it is that every way something can go
   * breaks a rule: each puts its changes on the board and tells the rule they break.
   */
  cases?: ContradictionCase[];
  /**
   * What the cases are the ways of, told before 方法 with the places framed by `highlights`
   * (「枠で囲んだ部屋に黒マスを隣り合わせずに置く」), so that a hint announcing them says what it counts.
   */
  casesAre?: string;
  /**
   * The cases the contradiction is checked by, when a player sees it only case by case though
   * the board breaks the rule at once: each puts its changes on the board and tells why that way
   * cannot be, the message naming the places as the contradiction's own does.
   */
  reasonCases?: ContradictionCase[];
  /**
   * What the hint says before going through them, without its full stop: what they have in common
   * and what they cover between them. The cases then tell only what each supposes.
   */
  reasonCasesIntro?: string;
  /** What going through them does, in short and without its full stop, told above each of them. */
  reasonCasesLead?: string;
  /**
   * What the hint says in place of `message` once it has gone through them, with its full stop:
   * what they lead to and the reasons told without cases, but nothing they or what introduces them
   * have told. `message` stays the whole of it, for where it is read without the cases.
   */
  afterCases?: string;
}

export interface ContradictionCase {
  changes: Change[];
  message: string;
  highlights: Highlight[];
}

export interface CheckResult {
  solved: boolean;
  errors: Contradiction[];
}

/** Candidate values worth assuming for an undecided element. */
export interface AssumptionCandidate {
  layer: Layer;
  index: number;
  values: number[];
  /**
   * How near the place of the last move it is, from 0, where the puzzle tells places a player
   * stays at (as a block of Evolmino and what goes beside it). Among assumptions about as short as
   * one another the nearest is chosen, so that the hints do not go from place to place.
   */
  near?: number;
}

export interface ViewContext<P extends Problem> {
  problem: P;
  state: BoardState;
  cursor: number | null;
  /** True while showing a hypothetical board. */
  hypothetical: boolean;
  /** Whether the value of the element was entered in trial mode ("仮置き"). */
  isTrial(layer: Layer, index: number): boolean;
}

/**
 * What a pointer gesture enters. `primary` / `secondary` toggle one of two marks;
 * `cycle` steps through none, primary, secondary, and `cycleBack` goes the other way.
 */
export type InputAction = "primary" | "secondary" | "cycle" | "cycleBack";

export interface PointerInfo {
  /** Position in cell units from the top-left corner of the board. */
  x: number;
  y: number;
  action: InputAction;
}

export interface InputContext<P extends Problem> {
  problem: P;
  state: BoardState;
  cursor: number | null;
  /** Whether input goes to notes rather than values, for puzzles that take notes. */
  notes: boolean;
  setCursor(cell: number | null): void;
  /** Sets values. Changes made during a single gesture are grouped in one undo step. */
  apply(changes: Change[]): void;
}

export interface InputHandler<P extends Problem> {
  pointerDown(ctx: InputContext<P>, pointer: PointerInfo): void;
  pointerMove?(ctx: InputContext<P>, pointer: PointerInfo): void;
  pointerUp?(ctx: InputContext<P>): void;
  /** Returns true if the key was handled. */
  key?(ctx: InputContext<P>, key: string): boolean;
  /**
   * Names of the two marks entered by the primary and secondary actions.
   * When given, the UI lets the player choose the action for touch and left clicks.
   */
  modes?: {
    primary: string;
    secondary: string;
    /** What the cycle actions do, where they do not step through the marks. */
    cycle?: { label: string; title: string };
  };
  /**
   * Keys offered in a panel beside the cell the pointer selects. `value` is what the key enters,
   * shown pressed when the cell has it, as a value or among its notes.
   */
  panel?(problem: P): { label: string; key: string; value?: number }[];
  /**
   * Whether values can also be stepped through by clicking the cell, as in puzz.link. The UI then
   * offers this beside the panel, as the "cycle" input mode; the "primary" one opens the panel.
   */
  cycles?: boolean;
  /** Whether the puzzle takes notes. The UI then offers a switch between values and notes. */
  takesNotes?: boolean;
}

export interface PuzzleDefinition<P extends Problem = Problem> {
  id: string;
  name: string;
  /** Puzzle ids used in pzprjs URLs (puzz.link, pzplus, pzv.jp). */
  pzprIds: string[];
  /** The flags of its URLs that change only how the puzzle is drawn, any other telling of other rules. */
  displayFlags?: string;
  /** Where the puzzle's publisher tells the rules, whose text is not free to be copied here. */
  rulesUrl: string;
  inputHelp: string[];

  decode(url: PzprUrl): P;
  createState(problem: P): BoardState;
  /** Whether the player may change the element. */
  isEditable(problem: P, layer: Layer, index: number): boolean;
  describeValue(layer: Layer, value: number): string;

  techniques: Technique<P>[];
  /** Whether the reasons of the techniques name the cells beside an edge for the edge, as where lines join cells: what they tell of these then follows a move on the edge. */
  reasonsNameCells?: boolean;
  /**
   * Changes that visibly advance the solution (e.g. lines rather than crosses). Hints prefer
   * them, and otherwise the deductions that make one of them possible.
   */
  isKeyChange?(change: Change): boolean;
  /**
   * How much easier than the nearest key change a deduction must be to come before it anyway, as
   * the step a player takes first. Deductions made at once after a move never come first so.
   */
  keyChangeLead?: number;
  findContradiction(problem: P, state: BoardState): Contradiction | null;
  check(problem: P, state: BoardState): CheckResult;
  /** The elements worth assuming, in the order to try them; `lastMove` lets a puzzle tell those near it. */
  assumptionCandidates(problem: P, state: BoardState, lastMove?: readonly Change[]): AssumptionCandidate[];
  /**
   * Why the element is worth assuming, or what assuming it looks into, told from what the player
   * can see around it (e.g. a cell with only two candidates), with the elements it refers to.
   * `lastMove` lets it tell that the hints go on where they were. Null when nothing particular
   * can be said.
   */
  describeAssumption?(problem: P, state: BoardState, assumption: Change, lastMove?: readonly Change[]): { message: string; highlights: Highlight[] } | null;
  /** The search done by the compiled engine (wasm/), whose techniques must deduce as the ones here. */
  native: NativeSearch<P>;
  /**
   * The marks not made yet that a player sees at a glance from what is drawn, as crosses around a
   * cell the line has passed. Hints take them as made and neither put them nor tell them, as
   * marking them all takes many moves and hides the board. What is drawn alone decides them, not
   * other marks. Those a player has to count or compare for are not among them, unless the hints
   * that rest on them tell why.
   */
  evidentMarks?(problem: P, state: BoardState): Change[];
  /** Changes that follow from the given ones and are made along with them (e.g. notes ruled out by a placed digit). */
  impliedChanges?(problem: P, state: BoardState, changes: Change[]): Change[];
  /**
   * Solves for the answer and the mistake check, which need the solution only, not a way a player
   * would follow: faster than the techniques and assumptions of the hints on large boards.
   */
  solveAnswer(problem: P, state: BoardState, timeLimitMs: number): SolveResult;
  /** Fills undecided elements of a solved board with their implied values (e.g. "no line"). */
  completeSolution(problem: P, state: BoardState): BoardState;

  draw(svg: SvgBuilder, view: ViewContext<P>): void;
  /**
   * Where an edge element lies, for puzzles whose edges are not the sides of cells, such as the
   * bridges between islands. Hints and trial markers are drawn along it.
   */
  edgeSegment?(problem: P, index: number): Segment;
  input: InputHandler<P>;
}

/** Where the elements of a board lie, for drawing hints over it. */
export interface BoardGeometry {
  grid: Grid;
  edgeSegment(index: number): Segment;
}

export function geometryOf<P extends Problem>(def: PuzzleDefinition<P>, problem: P): BoardGeometry {
  const { grid } = problem;
  return { grid, edgeSegment: def.edgeSegment ? (index) => def.edgeSegment!(problem, index) : (index) => grid.edgeSegment(index) };
}

export function cloneState(state: BoardState): BoardState {
  return { cells: state.cells.slice(), edges: state.edges.slice(), notes: state.notes.slice() };
}

export function statesEqual(a: BoardState, b: BoardState): boolean {
  return arraysEqual(a.cells, b.cells) && arraysEqual(a.edges, b.edges) && arraysEqual(a.notes, b.notes);
}

function arraysEqual(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
