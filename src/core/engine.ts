import { withEvidentMarks, withoutEvidentMarks } from "./evident-marks.ts";
import {
  cloneState,
  elementKind,
  type AssumptionCandidate,
  type BoardState,
  type Change,
  type Contradiction,
  type Deduction,
  type Highlight,
  type Layer,
  type Problem,
  type PuzzleDefinition,
  type Technique,
} from "./types.ts";

export interface PropagationResult {
  state: BoardState;
  steps: Deduction[];
  contradiction: Contradiction | null;
}

export interface Hypothesis {
  assumption: Change;
  /** Deductions made after the assumption, in order. */
  steps: Deduction[];
  contradiction: Contradiction;
  /** State right before the contradiction was found. */
  hypotheticalState: BoardState;
  /** The other values the element could take, which fail as well when assumed: what is left is the conclusion. */
  others?: number[];
  /** What can be concluded because every other value failed. */
  conclusion: Change[];
}

export type Hint =
  | { type: "solved" }
  | { type: "contradiction"; contradiction: Contradiction }
  | {
      type: "deduction";
      deduction: Deduction;
      technique: Technique<Problem>;
      /** Whether the deduction became possible through the player's last move. */
      followsLastMove: boolean;
    }
  | {
      type: "hypothesis";
      hypothesis: Hypothesis;
      /** Whether a technique decides the assumed element too, which the hypothesis tells step by step instead. */
      insteadOfTechnique?: boolean;
    }
  | { type: "stuck" };

export function sortedTechniques<P extends Problem>(def: PuzzleDefinition<P>): Technique<P>[] {
  return def.techniques.slice().sort((a, b) => a.difficulty - b.difficulty);
}

function conflictOf(state: BoardState, change: Change): boolean {
  const current = state[change.layer][change.index];
  return current !== 0 && current !== change.value;
}

/** What the deduction decides, `?` in its message, is told by the mark of the contradiction, as it is decided otherwise already. */
function conflictContradiction(deduction: Deduction, conflict: Change): Contradiction {
  return {
    message: `${deduction.message.replaceAll("?", "!")}が、すでに別の状態に決まっています。`,
    highlights: [...deduction.reasons, ...highlightsOfChanges([conflict], "error").map((h) => ({ ...h, label: "!" }))],
  };
}

/**
 * Applies deductions until no technique finds anything.
 * Deductions of one technique are collected from the same snapshot before being applied,
 * so each of them is sound regardless of the application order.
 */
export function propagate<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  initial: BoardState,
  options: { maxSteps?: number; maxDifficulty?: number } = {},
): PropagationResult {
  const maxSteps = options.maxSteps ?? Infinity;
  const techniques = sortedTechniques(def).filter((t) => t.difficulty <= (options.maxDifficulty ?? Infinity));
  const state = cloneState(initial);
  const steps: Deduction[] = [];

  const contradiction = def.findContradiction(problem, state);
  if (contradiction) return { state, steps, contradiction };
  for (;;) {
    if (steps.length >= maxSteps) return { state, steps, contradiction: null };

    let progressed = false;
    for (const technique of techniques) {
      const found = afterStep(technique, [...technique.find(problem, state)], steps.at(-1));
      if (found.length === 0) continue;
      for (const deduction of found) {
        const effective = deduction.changes.filter((ch) => state[ch.layer][ch.index] !== ch.value);
        if (effective.length === 0) continue;
        const conflict = effective.find((ch) => conflictOf(state, ch));
        if (conflict) return { state, steps, contradiction: conflictContradiction(deduction, conflict) };
        for (const ch of effective) state[ch.layer][ch.index] = ch.value;
        steps.push({ ...deduction, changes: effective });
        progressed = true;
        const broken = def.findContradiction(problem, state);
        if (broken) return { state, steps, contradiction: broken };
        if (steps.length >= maxSteps) break;
      }
      if (progressed) break;
    }
    if (!progressed) return { state, steps, contradiction: null };
  }
}

export interface Candidate<P extends Problem> {
  deduction: Deduction;
  technique: Technique<P>;
  followsLastMove: boolean;
}

function* candidates<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, lastMove: readonly Change[]): Generator<Candidate<P>> {
  const changed = new Set(lastMove.map(changeKey));
  const beside = def.reasonsNameCells ? lastMove.filter((ch) => ch.layer === "edges").flatMap((ch) => problem.grid.edgeCells[ch.index]) : [];
  const moved = new Set([...changed, ...beside.map((c) => elementKey("cell", c))]);
  const reasonsFrom = ({ reasons }: Deduction, elements: Set<string>) => reasons.some((h) => elements.has(elementKey(h.kind, h.index)));
  for (const technique of sortedTechniques(def)) {
    const found: Candidate<P>[] = [];
    for (const deduction of technique.find(problem, state)) {
      if (!deduction.changes.some((ch) => state[ch.layer][ch.index] === 0)) continue;
      found.push({ deduction, technique, followsLastMove: reasonsFrom(deduction, moved) });
    }
    const following = found.filter((c) => c.followsLastMove);
    // The words of one deduction tell others with it only where they follow from the same element.
    const alike = technique.mergesAfterMove ? following.filter((c) => reasonsFrom(c.deduction, changed)) : [];
    if (alike.length > 1) yield { ...alike[0], deduction: merged(alike.map((c) => c.deduction)) };
    yield* alike.length > 1 ? following.filter((c) => !alike.includes(c)) : following;
    yield* found.filter((c) => !c.followsLastMove);
  }
}

/** Whether the two deductions tell the same reasoning about the same places. */
function sameReasoning(a: Deduction, b: Deduction): boolean {
  return (a.alike ?? a.message) === (b.alike ?? b.message) && placesTold(a) === placesTold(b);
}

/** The places the message names with their letters, or all it reasons from when it names none. */
function placesTold({ reasons }: Deduction): string {
  const lettered = reasons.filter((h) => h.label);
  return (lettered.length > 0 ? lettered : reasons)
    .map((h) => `${h.label ?? ""} ${elementKey(h.kind, h.index)}`)
    .sort()
    .join();
}

/** The deductions with those following `last` merged into one, for a technique merging them. */
function afterStep(technique: Technique<Problem>, found: Deduction[], last: Deduction | undefined): Deduction[] {
  if (!technique.mergesAfterMove || !last) return found;
  const moved = new Set(last.changes.map(changeKey));
  const following = found.filter((d) => d.reasons.some((h) => moved.has(elementKey(h.kind, h.index))));
  if (following.length < 2) return found;
  return [merged(following), ...found.filter((d) => !following.includes(d))];
}

function merged(deductions: Deduction[]): Deduction {
  const [first] = deductions;
  const changes = new Map(deductions.flatMap((d) => d.changes).map((ch) => [changeKey(ch), ch]));
  return {
    ...first,
    reasons: deductions.flatMap((d) => d.reasons),
    changes: [...changes.values()],
    pointers: first.pointers?.map((pointer, i) => ({ ...pointer, highlights: deductions.flatMap((d) => d.pointers?.[i]?.highlights ?? []) })),
  };
}

function makesKeyChange<P extends Problem>(def: PuzzleDefinition<P>, state: BoardState, deduction: Deduction): boolean {
  return deduction.changes.some((ch) => state[ch.layer][ch.index] === 0 && def.isKeyChange!(ch));
}

function elementKey(kind: string, index: number): string {
  return `${kind}:${index}`;
}

function changeKey(change: Change): string {
  return elementKey(elementKind(change.layer), change.index);
}

/**
 * Propagates until a key change is made, and traces back through the reasons which earlier
 * changes it relies on.
 */
function neededForKeyChange<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  maxDifficulty?: number,
): Set<string> {
  const { steps } = propagate(def, problem, state, { maxSteps: KEY_LOOKAHEAD, maxDifficulty });
  let replay = cloneState(state);
  let keyIndex = -1;
  for (let i = 0; i < steps.length && keyIndex < 0; i++) {
    if (makesKeyChange(def, replay, steps[i])) keyIndex = i;
    for (const ch of steps[i].changes) replay[ch.layer][ch.index] = ch.value;
  }
  if (keyIndex < 0) return new Set();
  const relied = new Set(steps[keyIndex].reasons.map((h) => elementKey(h.kind, h.index)));
  const needed = new Set<string>();
  for (let i = keyIndex - 1; i >= 0; i--) {
    const changes = steps[i].changes.map(changeKey).filter((k) => relied.has(k));
    if (changes.length === 0) continue;
    for (const k of changes) needed.add(k);
    for (const h of steps[i].reasons) relied.add(elementKey(h.kind, h.index));
  }
  return needed;
}

const KEY_LOOKAHEAD = 60;

/**
 * Chooses the deduction to show as a hint. Easier techniques come first, and among the
 * deductions of a technique, one relying on `lastMove` is preferred, as players look around
 * where they have just played. When the puzzle has key changes, a deduction making one comes
 * first, then one on the way to the nearest one, so that hints keep leading to visible progress.
 * Where easier techniques alone lead to a key change, one on their way comes before a key change
 * made by a harder technique. A deduction that tells part of its reason by nothing a player can
 * check (`unchecked`) is chosen only when every deduction does: it is no assumption that takes its
 * place, as following one is no easier.
 */
export function chooseDeduction<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  lastMove: readonly Change[] = [],
): Candidate<P> | null {
  if (!def.isKeyChange) {
    let unchecked: Candidate<P> | null = null;
    for (const candidate of candidates(def, problem, state, lastMove)) {
      if (!candidate.deduction.unchecked) return candidate;
      unchecked ??= candidate;
    }
    return unchecked;
  }
  const found = [...candidates(def, problem, state, lastMove)];
  const checked = found.filter((c) => !c.deduction.unchecked);
  let all = checked.length > 0 ? checked : found;
  const leads = keyChangesNeeding(def, problem, state);
  const leftOut = new Set<string>();
  for (;;) {
    const choice = chooseTowardKeyChange(def, problem, state, all);
    if (!choice?.technique.onlyTowardKeyChange || makesKeyChange(def, state, choice.deduction) || leads(choice.deduction, leftOut)) return choice;
    for (const ch of choice.deduction.changes) leftOut.add(changeKey(ch));
    all = all.filter((c) => c !== choice);
  }
}

/**
 * Tells whether a deduction is needed for a key change: without what it decides, the techniques
 * make fewer of them from the board. What earlier ones left out decide counts as missing too, as
 * two ways to the same key change would otherwise each be left out for the other.
 */
function keyChangesNeeding<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState): (deduction: Deduction, leftOut: ReadonlySet<string>) => boolean {
  const madeWithout = (left: ReadonlySet<string>) => {
    const board = cloneState(state);
    let made = 0;
    for (let progressed = true; progressed; ) {
      progressed = false;
      for (const technique of def.techniques) {
        for (const ch of [...technique.find(problem, board)].flatMap((d) => d.changes)) {
          if (board[ch.layer][ch.index] !== 0 || left.has(changeKey(ch))) continue;
          board[ch.layer][ch.index] = ch.value;
          if (def.isKeyChange!(ch)) made++;
          progressed = true;
        }
      }
    }
    return made;
  };
  let all: number | undefined;
  return (deduction, leftOut) => madeWithout(new Set([...leftOut, ...deduction.changes.map(changeKey)])) < (all ??= madeWithout(new Set()));
}

function chooseTowardKeyChange<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, all: Candidate<P>[]): Candidate<P> | null {
  const key = all.find((c) => makesKeyChange(def, state, c.deduction));
  const easier = key ? all.filter((c) => c.technique.difficulty < key.technique.difficulty) : all;
  const onPath = easier.length > 0 ? onPathToKeyChange(def, problem, state, easier, key && key.technique.difficulty - 1) : null;
  return onPath ?? (key && leadingKey(def, key, easier)) ?? (key && decidingReasonOf(state, key, easier)) ?? key ?? all[0] ?? null;
}

/** A deduction so much easier than `key`, or of a technique so plain, that a player takes it first. */
function leadingKey<P extends Problem>(def: PuzzleDefinition<P>, key: Candidate<P>, easier: Candidate<P>[]): Candidate<P> | undefined {
  const lead = def.keyChangeLead;
  return easier.find(
    (c) => c.technique.precedesKeyChanges || (lead !== undefined && !c.technique.madeAtOnce && c.technique.difficulty <= key.technique.difficulty - lead),
  );
}

/**
 * An easier deduction deciding what `key` reasons from while still undecided, as a cell next to
 * a black cell that the key's room counts out. The player writes it down first, so that the key
 * reasons from the board as it is shown.
 */
function decidingReasonOf<P extends Problem>(state: BoardState, key: Candidate<P>, easier: Candidate<P>[]): Candidate<P> | undefined {
  const reasons = new Set(key.deduction.reasons.map((h) => elementKey(h.kind, h.index)));
  return easier.find((c) => c.deduction.changes.some((ch) => state[ch.layer][ch.index] === 0 && reasons.has(changeKey(ch))));
}

function onPathToKeyChange<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  among: Candidate<P>[],
  maxDifficulty: number | undefined,
): Candidate<P> | null {
  const needed = neededForKeyChange(def, problem, state, maxDifficulty);
  return among.find((c) => c.deduction.changes.some((ch) => state[ch.layer][ch.index] === 0 && needed.has(changeKey(ch)))) ?? null;
}

export interface HypothesisOptions {
  /** Upper bound of deductions followed after an assumption. */
  maxSteps?: number;
  /**
   * Steps by which a hypothesis may be longer than the shortest and still be chosen, for its
   * conclusion leading further or for coming earlier among the candidates, which come in the
   * order a look-ahead finds promising.
   */
  slack?: number;
  timeLimitMs?: number;
  /** The player's last move, for the puzzles that prefer the candidates near it. */
  lastMove?: readonly Change[];
}

/**
 * Finds an assumption that quickly leads to a contradiction. When none does, assumptions are
 * tried again reading one level deeper (`nested`), which hard puzzles need.
 */
export function findHypothesis<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  options: HypothesisOptions = {},
): Hypothesis | null {
  const found = chooseAssumption(def, problem, state, options);
  return found && followAssessment(def, problem, state, found.assessment);
}

/**
 * The assumptions to try where no deduction is left to give, without those that only lead to what
 * `onlyTowardKeyChange` techniques decide: no key change needs it, whatever way it is told.
 */
export function candidatesToAssume<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, lastMove?: readonly Change[]): AssumptionCandidate[] {
  const candidates = def.assumptionCandidates(problem, state, lastMove);
  const techniques = def.techniques.filter((t) => t.onlyTowardKeyChange);
  if (techniques.length === 0) return candidates;
  const board = cloneState(state);
  const decided = new Set<string>();
  for (let before = -1; before < decided.size; ) {
    before = decided.size;
    for (const ch of techniques.flatMap((t) => [...t.find(problem, board)]).flatMap((d) => d.changes)) {
      if (board[ch.layer][ch.index] !== 0) continue;
      board[ch.layer][ch.index] = ch.value;
      decided.add(changeKey(ch));
    }
  }
  const left = candidates.filter(({ layer, index }) => !decided.has(elementKey(elementKind(layer), index)));
  return left.length > 0 ? left : candidates;
}

/** The assumption chosen, with its hint where choosing took telling it. */
function chooseAssumption<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, options: HypothesisOptions): { assessment: Assessment; hint?: Hint } | null {
  const deadline = performance.now() + (options.timeLimitMs ?? 3000);
  const candidates = candidatesToAssume(def, problem, state, options.lastMove);
  for (const nested of [false, true]) {
    const choice = new HypothesisChoice(options, nested, candidates);
    let late = false;
    for (let i = 0; i < candidates.length && !choice.settled && !late; i++) {
      choice.add(i, choice.skips(i) ? null : assessAssumption(def, problem, state, candidates[i], choice.maxSteps, nested));
      late = performance.now() > deadline;
    }
    const turn = choice.inTurn;
    if (turn.length === 1) return { assessment: turn[0] };
    if (turn.length > 1) {
      // Told one by one and only as far as needed, as telling an assumption takes long.
      const hintOf = (assessment: Assessment) => hintFromHypothesis(def, problem, state, followAssessment(def, problem, state, assessment));
      const last = { assessment: turn[turn.length - 1], hint: hintOf(turn[turn.length - 1]) };
      for (const assessment of turn.slice(0, -1)) {
        const hint = hintOf(assessment);
        if (hintInTurn([hint, last.hint], choice.slack) === hint) return { assessment, hint };
      }
      return last;
    }
    if (late) return null;
  }
  return null;
}

type ToldHint = { type: string; hypothesis?: { steps: readonly unknown[] } };

/**
 * The hint to give of those of the hypotheses to take in turn (`HypothesisChoice.inTurn`): the
 * first that tells at most `slack` steps more than the last, which is the one chosen whatever
 * lies near the last move. The search compares the steps it followed, of which the hint leaves
 * out those the contradiction does not need: an assumption about as short as another by the
 * former may be told in twice as many steps, which staying at a place is not worth.
 */
export function hintInTurn<H extends ToldHint>(hints: H[], slack: number): H {
  const told = (hint: H) => hint.hypothesis?.steps.length ?? Infinity;
  const last = hints[hints.length - 1];
  return hints.slice(0, -1).find((hint) => told(hint) <= told(last) + slack) ?? last;
}

/**
 * What trying out an assumption tells, enough to choose among assumptions: the value that fails
 * (`assumption`), the soonest of them where several do (the rest in `others`), after how many
 * steps, the least `maxSteps` that shows it and the others fail (`within`), what it concludes, and
 * how many elements the techniques decide once that is on the board (`gain`). The hint follows it
 * again to tell its steps (`followAssessment`).
 */
export interface Assessment {
  assumption: Change;
  others?: number[];
  steps: number;
  within: number;
  conclusion: Change[];
  nested: boolean;
  gain: number;
}

/**
 * The search of the compiled engine (wasm/): trying out assumptions there, as it is where the time
 * goes. Its techniques have to deduce exactly as here, as the hint follows its choice again here.
 */
export interface NativeSearch<P extends Problem> {
  candidates(problem: P, state: BoardState): AssumptionCandidate[];
  /** The values an undecided element may take. */
  values(problem: P, state: BoardState, layer: Layer, index: number): number[];
  tryAssumption(problem: P, state: BoardState, candidate: AssumptionCandidate, maxSteps: number, nested: boolean, maxDifficulty: number): Assessment | null;
  nestedStep(problem: P, state: BoardState): Assessment | null;
}

/** Tries out the values of the candidate, telling only what choosing among assumptions needs. */
export function assessAssumption<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  candidate: AssumptionCandidate,
  maxSteps: number,
  nested = false,
  maxDifficulty = Infinity,
): Assessment | null {
  return def.native.tryAssumption(problem, state, candidate, maxSteps, nested, maxDifficulty);
}

/** The hypothesis of the assessment, following its assumption again with its deductions told. */
export function followAssessment<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, assessment: Assessment): Hypothesis {
  const { assumption, others, steps, conclusion, nested } = assessment;
  const assumed = cloneState(state);
  assumed[assumption.layer][assumption.index] = assumption.value;
  // One step more than counted, as the contradiction may be a deduction against an element decided
  // already, which is met on the way to the next step.
  const result = nested ? propagateNested(def, problem, assumed, steps + 1) : propagate(def, problem, assumed, { maxSteps: steps + 1 });
  if (!result.contradiction || result.steps.length !== steps) throw new Error("The assumption no longer leads to a contradiction, as the search and the hint disagree.");
  return { assumption, ...(others ? { others } : {}), steps: result.steps, contradiction: result.contradiction, hypotheticalState: result.state, conclusion };
}

/** Deductions an assumption made inside another may follow before it has to lead somewhere. */
const NESTED_MAX_STEPS = 30;

/**
 * The step concluding an element from assuming its other value inside an assumption, when the
 * techniques alone go no further there: the shortest of them. Looking only around the outer
 * assumption, as a player might, leaves hard boards stuck, as the place to read further is often
 * elsewhere.
 */
function nestedStep<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState): Deduction | null {
  const found = def.native.nestedStep(problem, state);
  return found && stepOfNested(def, problem, state, found);
}

/** The hardest techniques an assumption inside another follows: the easier half, as a player reads them quickly. */
function nestedMaxDifficulty<P extends Problem>(def: PuzzleDefinition<P>): number {
  const difficulties = [...new Set(def.techniques.map((t) => t.difficulty))].sort((a, b) => a - b);
  return difficulties[Math.floor((difficulties.length - 1) / 2)];
}

/** That the values an element could take besides the one assumed fail too, up to the ので the text goes on with. */
export function othersFail<P extends Problem>(def: PuzzleDefinition<P>, { layer }: Change, others: number[]): string {
  return `ほかの候補の${others.map((v) => `「${def.describeValue(layer, v)}」`).join("")}も、${others.length > 1 ? "それぞれ" : ""}仮定すると同じように矛盾が見つかる`;
}

function stepOfNested<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, inner: Assessment): Deduction {
  const { assumption, others, conclusion } = inner;
  const value = (ch: Change) => `「${def.describeValue(ch.layer, ch.value)}」`;
  const counted = inner.steps > 0 ? `${inner.steps} 手で` : "すぐに";
  const found = others ? `${counted}矛盾が見つかり、${othersFail(def, assumption, others)}` : `${counted}矛盾が見つかる`;
  return {
    techniqueId: NESTED_TECHNIQUE_ID,
    reasons: [],
    changes: conclusion,
    assumed: assumption,
    refuted: refutationOf(def, problem, state, inner),
    guide: `? をさらに${value(assumption)}と仮定して、矛盾が見つかるか考えてみましょう`,
    message: `? をさらに${value(assumption)}と仮定すると、${found}ので、? は${value(conclusion[0])}に決まります`,
  };
}

/**
 * How the value assumed inside an assumption breaks, following it again with its deductions told.
 * None for a deduction against an element decided already, which is told by that deduction's own
 * places rather than by a rule the board breaks.
 */
function refutationOf<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, inner: Assessment): Deduction["refuted"] {
  const assumed = cloneState(state);
  assumed[inner.assumption.layer][inner.assumption.index] = inner.assumption.value;
  const result = propagate(def, problem, assumed, { maxSteps: inner.steps + 1, maxDifficulty: nestedMaxDifficulty(def) });
  const contradiction = result.steps.length === inner.steps ? def.findContradiction(problem, result.state) : null;
  return contradiction ? { techniqueIds: result.steps.map((step) => step.techniqueId), contradiction } : undefined;
}

/** The id of the steps concluded from an assumption inside another, which no technique finds. */
export const NESTED_TECHNIQUE_ID = "nested-assumption";

/** `propagate`, assuming once more where the techniques go no further, until a contradiction or `maxSteps` steps. */
export function propagateNested<P extends Problem>(def: PuzzleDefinition<P>, problem: P, initial: BoardState, maxSteps: number): PropagationResult {
  let state = initial;
  const steps: Deduction[] = [];
  for (;;) {
    const result = propagate(def, problem, state, { maxSteps: maxSteps - steps.length });
    steps.push(...result.steps);
    state = result.state;
    if (result.contradiction || steps.length >= maxSteps) return { state, steps, contradiction: result.contradiction };
    const step = nestedStep(def, problem, state);
    if (!step) return { state, steps, contradiction: null };
    state = cloneState(state);
    for (const ch of step.changes) state[ch.layer][ch.index] = ch.value;
    steps.push(step);
  }
}

/**
 * Chooses among the hypotheses of the candidates as trying them all in order would: of those at
 * most `slack` steps longer than the shortest, the one nearest the last move where the puzzle
 * tells so (`near`), then the one whose conclusion leads furthest (`gain`), the earliest of them.
 * An assumption that decides little more than its own element is followed by another one, which
 * a few more steps are worth sparing, but not many. One within `slack` steps is taken without
 * trying the candidates after it, but those nearer the last move, as staying where the hints are
 * is worth no more steps than that, and looking for a nearer one before anything is found would
 * let a search run out of time with nothing. The candidates may be tried in any order, as by
 * several workers at once. Of assumptions read one level deeper (`nested`), the earliest is
 * chosen whatever its length, as each takes long to try and none reads quickly.
 */
export class HypothesisChoice {
  private readonly maxStepsAtMost: number;
  /** Steps by which an assumption may be longer than another and still be chosen before it. */
  readonly slack: number;
  private readonly nested: boolean;
  private readonly tried: (Assessment | null)[] = [];
  private readonly near: number[];
  private inOrder = 0;

  constructor(options: HypothesisOptions = {}, nested = false, candidates: readonly AssumptionCandidate[] = []) {
    this.maxStepsAtMost = options.maxSteps ?? 300;
    this.slack = nested ? Infinity : (options.slack ?? 2);
    this.nested = nested;
    this.near = candidates.map((candidate) => (nested ? Infinity : (candidate.near ?? Infinity)));
  }

  /**
   * Deductions to follow when trying a candidate: one longer than this is never chosen. Once one
   * is taken at once, a candidate nearer the last move takes its place only when it would be
   * taken at once as well.
   */
  get maxSteps(): number {
    // One told before those ahead of it may be left out of the choice, though not for its length.
    const ahead = this.tried.slice(this.inOrder).map((told) => told && { ...told, steps: told.within });
    return this.limitAfter([...this.tried.slice(0, this.inOrder), ...ahead]);
  }

  private limitAfter(tried: (Assessment | null)[]): number {
    const shortest = this.shortest(tried);
    if (!shortest) return this.maxStepsAtMost;
    return Math.min(this.maxStepsAtMost, this.takenAtOnce() ? this.slack : shortest.steps + this.slack);
  }

  /**
   * Whether the candidates after those tried in order are left untried: the one chosen among the
   * latter reaches its contradiction within `slack` steps, and none of the former is nearer the
   * last move.
   */
  get settled(): boolean {
    const taken = this.takenAtOnce();
    return taken !== null && !this.near.some((near, index) => index >= this.inOrder && near < taken.near);
  }

  /** Whether the candidate at `index` is left untried: one is taken at once already, and it is no nearer the last move. */
  skips(index: number): boolean {
    const taken = this.takenAtOnce();
    return taken !== null && this.nearAt(index) >= taken.near;
  }

  private takenAtOnce(): { near: number } | null {
    const tried = this.tried.slice(0, this.inOrder);
    const chosen = this.chosenAmong(tried);
    return chosen !== null && chosen.steps <= this.slack ? { near: this.nearAt(tried.indexOf(chosen)) } : null;
  }

  private nearAt(index: number): number {
    return this.near[index] ?? Infinity;
  }

  /**
   * The hypothesis chosen among the candidates tried so far: once settled, among those tried in
   * order, whatever was tried after them meanwhile.
   */
  get best(): Assessment | null {
    return this.inTurn[0] ?? null;
  }

  /**
   * The hypotheses to take in turn, as far as the steps followed tell: last the one chosen
   * whatever lies near the last move, and before it those nearer than it, the nearest first.
   * Which of them makes the hint is told by the steps their hints tell (`hintInTurn`).
   */
  get inTurn(): Assessment[] {
    return this.inTurnAmong(this.settled ? this.tried.slice(0, this.inOrder) : this.tried);
  }

  /**
   * Records the hypothesis of the candidate at `index` in the order, or null if it gave none. One
   * tried before all ahead of it are told may be one those would have skipped, or be followed
   * further than after them, and counts for none then.
   */
  add(index: number, hypothesis: Assessment | null): void {
    this.tried[index] = hypothesis;
    for (; this.inOrder in this.tried; this.inOrder++) {
      const told = this.tried[this.inOrder];
      if (told && (this.skips(this.inOrder) || told.within > this.limitAfter(this.tried.slice(0, this.inOrder)))) this.tried[this.inOrder] = null;
    }
  }

  private chosenAmong(tried: (Assessment | null)[]): Assessment | null {
    return this.inTurnAmong(tried)[0] ?? null;
  }

  private inTurnAmong(tried: (Assessment | null)[]): Assessment[] {
    const shortest = this.shortest(tried);
    if (!shortest) return [];
    const within = tried.flatMap((hypothesis, index) => (hypothesis && hypothesis.steps <= shortest.steps + this.slack ? [{ hypothesis, near: this.nearAt(index) }] : []));
    if (this.nested) return [within[0].hypothesis];
    const last = within.reduce((chosen, other) => (other.hypothesis.gain > chosen.hypothesis.gain ? other : chosen));
    const nearer = within.filter((other) => other.near < last.near).sort((a, b) => a.near - b.near || b.hypothesis.gain - a.hypothesis.gain);
    return [...nearer, last].map(({ hypothesis }) => hypothesis);
  }

  private shortest(tried: (Assessment | null)[]): Assessment | null {
    let shortest: Assessment | null = null;
    for (const hypothesis of tried) {
      if (hypothesis && (!shortest || hypothesis.steps < shortest.steps)) shortest = hypothesis;
    }
    return shortest;
  }
}

/** A contradiction on the board, or a deduction that would change a decided element. */
function detectContradiction<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState): Contradiction | null {
  const contradiction = def.findContradiction(problem, state);
  if (contradiction) return contradiction;
  for (const technique of sortedTechniques(def)) {
    for (const deduction of technique.find(problem, state)) {
      const conflict = deduction.changes.find((ch) => conflictOf(state, ch));
      if (conflict) return conflictContradiction(deduction, conflict);
    }
  }
  return null;
}

/**
 * `step` as found on `state`, with only the changes still to be made, or null if nothing finds
 * them there. Found again, the deduction tells its reasons as they stand without the steps left
 * out: a cell they made white may be undecided again. An easier technique finding the changes
 * there tells them, as a player would see them the easier way once the steps left out are gone:
 * a cell the wall of pairs whitened may now just cut off a white cell. When its own technique no
 * longer finds the changes, another may, as a player would see them another way: a cell left
 * undecided may still be shaded by the rule against white runs through three rooms. When nothing
 * finds them all, the step is told with those of them its technique still decides at once, as the
 * rest may not be needed either.
 */
function rederive<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, step: Deduction): Deduction | null {
  const pending = step.changes.filter((ch) => state[ch.layer][ch.index] !== ch.value);
  if (pending.some((ch) => conflictOf(state, ch))) return null;
  if (pending.length === 0) return { ...step, changes: pending };
  if (step.assumed) {
    const { layer, index } = step.assumed;
    // All the values rather than the two of the step, as the steps left out may have ruled out others.
    const values = def.native.values(problem, state, layer, index);
    const inner = assessAssumption(def, problem, state, { layer, index, values }, NESTED_MAX_STEPS, false, nestedMaxDifficulty(def));
    return inner && inner.conclusion[0].value === pending[0].value ? stepOfNested(def, problem, state, inner) : null;
  }
  const key = (ch: Change) => `${ch.layer}:${ch.index}:${ch.value}`;
  const own = def.techniques.find((t) => t.id === step.techniqueId);
  const sorted = sortedTechniques(def);
  const easier = own ? sorted.filter((t) => t.difficulty < own.difficulty) : [];
  for (const technique of [...easier, ...(own ? [own] : []), ...sorted.filter((t) => t !== own && !easier.includes(t))]) {
    const making: Deduction[] = [];
    for (const deduction of technique.find(problem, state)) {
      const keys = new Set(deduction.changes.map(key));
      if (pending.every((ch) => keys.has(key(ch)))) return { ...deduction, changes: pending };
      if (pending.some((ch) => keys.has(key(ch)))) making.push(deduction);
    }
    if (technique !== own || !own.mergesAfterMove) continue;
    const made = new Set(making.flatMap((d) => d.changes).map(key));
    if (pending.every((ch) => made.has(key(ch)))) return { ...merged(making), changes: pending };
  }
  return own ? mostOf(pending, [...own.find(problem, state)]) : null;
}

/** The deduction making the most of the changes, with those only, or null if none makes any. */
function mostOf(changes: Change[], deductions: Deduction[]): Deduction | null {
  const made = (deduction: Deduction) => changes.filter((ch) => deduction.changes.some((own) => own.layer === ch.layer && own.index === ch.index && own.value === ch.value));
  const best = deductions.map((deduction) => ({ deduction, changes: made(deduction) })).reduce((a, b) => (b.changes.length > a.changes.length ? b : a), { deduction: null as Deduction | null, changes: [] as Change[] });
  return best.deduction && { ...best.deduction, changes: best.changes };
}

/** Whether a step concluded from assuming its other value inside an assumption (`assumed`) is concluded so on the board too. */
export function concludedByAssuming<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, step: Deduction): boolean {
  return step.assumed !== undefined && rederive(def, problem, state, step) !== null;
}

const MAX_STEPS_TO_SIMPLIFY = 60;

/**
 * Drops deductions the contradiction does not need. Propagation applies everything it finds,
 * including deductions elsewhere on the board, which only distract when replaying the hint.
 * Each deduction is tried out in turn, keeping it out if the rest still re-derive and still
 * reach a contradiction.
 */
function simplifyHypothesis<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, hypothesis: Hypothesis): Hypothesis {
  const { assumption, steps } = hypothesis;
  if (steps.length > MAX_STEPS_TO_SIMPLIFY) return hypothesis;
  const replay = (indices: number[]) => {
    const board = cloneState(state);
    board[assumption.layer][assumption.index] = assumption.value;
    const kept: Deduction[] = [];
    for (const i of indices) {
      const step = rederive(def, problem, board, steps[i]);
      if (!step) return null;
      if (step.changes.length === 0) continue;
      for (const ch of step.changes) board[ch.layer][ch.index] = ch.value;
      kept.push(step);
    }
    const contradiction = detectContradiction(def, problem, board);
    return contradiction ? { steps: kept, contradiction, hypotheticalState: board } : null;
  };
  let indices = steps.map((_, i) => i);
  for (let i = steps.length - 1; i >= 0; i--) {
    const without = indices.filter((k) => k !== i);
    if (replay(without)) indices = without;
  }
  const simplified = replay(indices);
  return simplified ? { ...hypothesis, ...simplified } : hypothesis;
}

/**
 * Puts back the deductions that follow from each step by techniques a player makes at once
 * (`madeAtOnce`), such as the cells next to a new black cell turning white, although the
 * contradiction does not need them. Left out, they make the board of the replay look unlike the
 * player's.
 */
function withObviousSteps<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, hypothesis: Hypothesis): Hypothesis {
  const { assumption, steps } = hypothesis;
  const obvious = def.techniques.filter((t) => t.madeAtOnce);
  const board = cloneState(state);
  const kept: Deduction[] = [];
  let broken: Contradiction | null = null;
  const follow = (changes: Change[]) => {
    const queue = [changes];
    while (queue.length > 0 && !broken) {
      const made = new Set(queue.shift()!.map(changeKey));
      for (const technique of obvious) {
        const following = [...technique.find(problem, board)].filter((d) => d.reasons.some((h) => made.has(elementKey(h.kind, h.index))));
        for (const deduction of technique.mergesAfterMove && following.length > 1 ? [merged(following)] : following) {
          const pending = deduction.changes.filter((ch) => board[ch.layer][ch.index] !== ch.value);
          if (pending.length === 0 || pending.some((ch) => conflictOf(board, ch))) continue;
          for (const ch of pending) board[ch.layer][ch.index] = ch.value;
          kept.push({ ...deduction, changes: pending });
          broken = def.findContradiction(problem, board);
          if (broken) return;
          queue.push(pending);
        }
      }
    }
  };
  board[assumption.layer][assumption.index] = assumption.value;
  follow([assumption]);
  for (const step of steps) {
    if (broken) break;
    const again = rederive(def, problem, board, step);
    if (!again) return hypothesis;
    if (again.changes.length === 0) continue;
    for (const ch of again.changes) board[ch.layer][ch.index] = ch.value;
    const last = kept.at(-1);
    // Found again on fewer steps before it, a step may tell all of what the next one puts, as a
    // bridge it put one of where it was found that now has to take two.
    if (last && !again.assumed && last.techniqueId === again.techniqueId && sameReasoning(last, again)) kept[kept.length - 1] = { ...last, changes: [...last.changes, ...again.changes] };
    else kept.push(again);
    broken = def.findContradiction(problem, board);
    follow(again.changes);
  }
  const contradiction = broken ?? detectContradiction(def, problem, board);
  return contradiction ? { ...hypothesis, steps: kept, contradiction, hypotheticalState: board } : hypothesis;
}

/**
 * Cuts the steps short where another deduction already leads to a contradiction. Propagation
 * takes the easiest deduction first, which is one way to a contradiction among several: a
 * contradiction is where rules can no longer all hold, and another rule may get there sooner.
 * After each number of the steps, from none, every deduction available is tried for one that
 * leaves the board contradicting itself at once. Fewer steps are no easier when they take a harder
 * technique, so the deduction may be no harder than the steps it cuts, and the contradiction has
 * to show at once rather than to be checked way by way.
 */
function shortcutHypothesis<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, hypothesis: Hypothesis): Hypothesis {
  const { assumption, steps } = hypothesis;
  if (steps.length > MAX_STEPS_TO_SIMPLIFY) return hypothesis;
  const board = cloneState(state);
  board[assumption.layer][assumption.index] = assumption.value;
  const difficultyOf = (step: Deduction) => def.techniques.find((t) => t.id === step.techniqueId)?.difficulty ?? Infinity;
  for (let kept = 0; kept < steps.length - 1; kept++) {
    const cut = Math.max(...steps.slice(kept).map(difficultyOf));
    for (const technique of sortedTechniques(def)) {
      if (technique.difficulty > cut) break;
      for (const deduction of technique.find(problem, board)) {
        const changes = deduction.changes.filter((ch) => board[ch.layer][ch.index] !== ch.value);
        if (changes.length === 0 || changes.some((ch) => conflictOf(board, ch))) continue;
        const after = cloneState(board);
        for (const ch of changes) after[ch.layer][ch.index] = ch.value;
        const contradiction = def.findContradiction(problem, after);
        if (contradiction && !contradiction.cases) {
          return { ...hypothesis, steps: [...steps.slice(0, kept), { ...deduction, changes }], contradiction, hypotheticalState: after };
        }
      }
    }
    for (const ch of steps[kept].changes) board[ch.layer][ch.index] = ch.value;
  }
  return hypothesis;
}

export function findHint<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  options: HypothesisOptions & { lastMove?: readonly Change[] } = {},
): Hint {
  const read = withEvidentMarks(def, problem, state);
  const hint = hintWithoutAssumption(def, problem, read, options.lastMove, state);
  if (hint) return leavingEvidentMarks(def, problem, state, hint);
  const found = chooseAssumption(def, problem, read, options);
  return leavingEvidentMarks(def, problem, state, found?.hint ?? hintFromHypothesis(def, problem, read, found && followAssessment(def, problem, read, found.assessment)));
}

/** The hint found on the board with its evident marks, told on the board without them. */
export function leavingEvidentMarks<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, hint: Hint): Hint {
  if (!def.evidentMarks) return hint;
  if (hint.type === "deduction") return { ...hint, deduction: { ...hint.deduction, changes: withoutEvidentMarks(def, problem, state, hint.deduction.changes) } };
  if (hint.type !== "hypothesis") return hint;
  const { assumption } = hint.hypothesis;
  const board = cloneState(state);
  board[assumption.layer][assumption.index] = assumption.value;
  const steps: Deduction[] = [];
  for (const step of hint.hypothesis.steps) {
    const changes = withoutEvidentMarks(def, problem, board, step.changes);
    if (changes.length === 0) continue;
    for (const ch of changes) board[ch.layer][ch.index] = ch.value;
    steps.push({ ...step, changes });
  }
  return { ...hint, hypothesis: { ...hint.hypothesis, steps, hypotheticalState: board } };
}

/** The hint when one can be given without assuming anything, or null; `drawn` is the board without the evident marks that `state` has. */
export function hintWithoutAssumption<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, lastMove?: readonly Change[], drawn: BoardState = state): Hint | null {
  const contradiction = def.findContradiction(problem, state);
  if (contradiction) return { type: "contradiction", contradiction };
  if (def.check(problem, state).solved) return { type: "solved" };
  const found = chooseDeduction(def, problem, state, lastMove);
  if (!found) return null;
  const failing = hypothesisOfFailing(def, problem, state, found.deduction);
  if (failing) return { type: "hypothesis", hypothesis: shownHypothesis(def, problem, state, failing), insteadOfTechnique: true };
  return {
    type: "deduction",
    deduction: found.deduction,
    technique: found.technique as unknown as Technique<Problem>,
    followsLastMove: found.followsLastMove && !foundWithoutLastMove(def, problem, drawn, lastMove ?? [], withoutEvidentMarks(def, problem, drawn, found.deduction.changes)),
  };
}

/**
 * Whether what a deduction tells follows on the board with the last move taken back, by any
 * techniques that leave alone what the move decided, so that the move did not make it possible.
 */
function foundWithoutLastMove<P extends Problem>(def: PuzzleDefinition<P>, problem: P, drawn: BoardState, lastMove: readonly Change[], told: readonly Change[]): boolean {
  const before = cloneState(drawn);
  for (const ch of lastMove) before[ch.layer][ch.index] = 0;
  const board = cloneState(withEvidentMarks(def, problem, before));
  const moved = new Set(lastMove.map(changeKey));
  const techniques = sortedTechniques(def);
  for (;;) {
    if (told.every((ch) => board[ch.layer][ch.index] === ch.value)) return true;
    let progressed = false;
    for (const technique of techniques) {
      for (const found of [...technique.find(problem, board)]) {
        for (const ch of found.changes) {
          if (board[ch.layer][ch.index] !== 0 || moved.has(changeKey(ch))) continue;
          board[ch.layer][ch.index] = ch.value;
          progressed = true;
        }
      }
      if (progressed) break;
    }
    if (!progressed) return false;
  }
}

/**
 * The hint telling the hypothesis found, made easier to follow, or that none was found. A step of
 * it ruling out a value by its breaking (`fails`) may rule it out on the board as it is, without
 * the assumption, which then makes the hint, as one assumption is easier to follow than one inside
 * another.
 */
export function hintFromHypothesis<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, hypothesis: Hypothesis | null): Hint {
  if (!hypothesis) return { type: "stuck" };
  const shown = shownHypothesis(def, problem, state, hypothesis);
  for (const step of shown.steps) {
    const failing = hypothesisOfFailing(def, problem, state, step);
    if (failing) return { type: "hypothesis", hypothesis: shownHypothesis(def, problem, state, failing) };
  }
  return { type: "hypothesis", hypothesis: shown };
}

function shownHypothesis<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, hypothesis: Hypothesis): Hypothesis {
  const simplified = simplifyHypothesis(def, problem, state, hypothesis);
  const shortened = simplifyHypothesis(def, problem, state, shortcutHypothesis(def, problem, state, simplified));
  return withWholeDeductions(def, problem, state, withObviousSteps(def, problem, state, shortened));
}

/**
 * Tells each step with every cell its deduction decides, as a player filling in by one reason
 * fills in all it decides: dropping the steps the contradiction does not need leaves a step with
 * only what it then had left to decide. What a step adds is left out of the steps after it, so
 * that the steps are no more, and these are found again on the board it leaves, as they may count
 * what it adds. So is the contradiction, as the cells added may change what it is: a block it
 * tells to grow may already have grown.
 */
function withWholeDeductions<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, hypothesis: Hypothesis): Hypothesis {
  const { assumption, steps } = hypothesis;
  const board = cloneState(state);
  board[assumption.layer][assumption.index] = assumption.value;
  const kept: Deduction[] = [];
  let extended = false;
  for (const told of steps) {
    const step = extended ? rederive(def, problem, board, told) : told;
    if (!step) return hypothesis;
    const pending = step.changes.filter((ch) => board[ch.layer][ch.index] !== ch.value);
    if (pending.length === 0) continue;
    const keys = new Set(pending.map(changeKey));
    const technique = step.assumed ? undefined : def.techniques.find((t) => t.id === step.techniqueId);
    const makesAll = ({ changes }: Deduction) => pending.every((ch) => changes.some((own) => changeKey(own) === changeKey(ch) && own.value === ch.value));
    const whole = technique && [...technique.find(problem, board)].find((d) => sameReasoning(d, step) && makesAll(d));
    const added = whole ? whole.changes.filter((ch) => board[ch.layer][ch.index] === 0 && !keys.has(changeKey(ch))) : [];
    const changes = [...pending, ...added];
    for (const ch of changes) board[ch.layer][ch.index] = ch.value;
    kept.push({ ...step, changes });
    if (added.length === 0) continue;
    if (def.findContradiction(problem, board)) break;
    extended = true;
  }
  const contradiction = detectContradiction(def, problem, board);
  return contradiction ? { ...hypothesis, steps: kept, contradiction, hypotheticalState: board } : hypothesis;
}

/** Deductions the value a deduction rules out may take to break, to be followed instead of the deduction. */
const FAILING_MAX_STEPS = 12;

/**
 * The hypothesis assuming the value the deduction rules out by its breaking (`fails`), when
 * techniques easier than the deduction's lead from it to a contradiction within a few steps.
 */
function hypothesisOfFailing<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState, deduction: Deduction): Hypothesis | null {
  const { fails } = deduction;
  if (!fails || state[fails.layer][fails.index] !== 0) return null;
  const candidate = def.assumptionCandidates(problem, state).find((c) => c.layer === fails.layer && c.index === fails.index);
  const left = candidate?.values.filter((v) => v !== fails.value);
  const own = def.techniques.find((t) => t.id === deduction.techniqueId);
  if (left?.length !== 1 || !own) return null;
  const easier = def.techniques.filter((t) => t.difficulty < own.difficulty).map((t) => t.difficulty);
  if (easier.length === 0) return null;
  const assumed = cloneState(state);
  assumed[fails.layer][fails.index] = fails.value;
  const result = propagate(def, problem, assumed, { maxSteps: FAILING_MAX_STEPS, maxDifficulty: Math.max(...easier) });
  return result.contradiction && { assumption: fails, steps: result.steps, contradiction: result.contradiction, hypotheticalState: result.state, conclusion: [{ ...fails, value: left[0] }] };
}

export interface SolveResult {
  /** "multiple": the puzzle has another solution, so `state` is one of them. */
  status: "solved" | "multiple" | "contradiction" | "stuck";
  state: BoardState;
  /** Another solution, when "multiple" and the solver tells it. */
  other?: BoardState;
  /** Number of hypotheses needed (a rough difficulty indicator). */
  hypotheses: number;
}

/** Solves using only sound deductions, so a "solved" result is the unique solution. */
export function solve<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  initial: BoardState,
  options: { timeLimitMs?: number } = {},
): SolveResult {
  const deadline = performance.now() + (options.timeLimitMs ?? 10000);
  let state = cloneState(initial);
  let hypotheses = 0;
  for (;;) {
    const result = propagate(def, problem, state);
    state = result.state;
    if (result.contradiction) return { status: "contradiction", state, hypotheses };
    if (def.check(problem, state).solved) {
      return { status: hasOtherSolution(def, problem, state) ? "multiple" : "solved", state: def.completeSolution(problem, state), hypotheses };
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) return { status: "stuck", state, hypotheses };
    const hypothesis = findHypothesis(def, problem, state, { slack: Infinity, maxSteps: 2000, timeLimitMs: remaining });
    if (!hypothesis) return { status: "stuck", state, hypotheses };
    hypotheses++;
    for (const ch of hypothesis.conclusion) state[ch.layer][ch.index] = ch.value;
  }
}

/**
 * Whether a board that already passes the check is solved some other way too, by giving one of its
 * undecided elements another value than `completeSolution` would. A check that passes with
 * undecided elements fills them with values nothing forces, such as white for cells of a Heyawake
 * room without a number.
 *
 * Trying one element at a time is enough for such fillings: in Heyawake, another solution shades
 * some of these cells, and shading just one of them breaks no rule the other solution keeps, as a
 * shaded cell only ever splits runs of white cells, and its white neighbours keep it from cutting
 * the white cells apart.
 */
export function hasOtherSolution<P extends Problem>(def: PuzzleDefinition<P>, problem: P, state: BoardState): boolean {
  const completed = def.completeSolution(problem, state);
  return def.assumptionCandidates(problem, state).some(({ layer, index, values }) =>
    values.some((value) => {
      if (value === completed[layer][index]) return false;
      const other = cloneState(state);
      other[layer][index] = value;
      return def.check(problem, other).solved;
    }),
  );
}

/** Elements the player decided differently from the solution. */
export function findMistakes(state: BoardState, solution: BoardState): Highlight[] {
  const mistakes: Highlight[] = [];
  state.cells.forEach((v, i) => {
    if (v !== 0 && v !== solution.cells[i]) mistakes.push({ kind: "cell", index: i, role: "error" });
  });
  state.edges.forEach((v, i) => {
    if (v !== 0 && v !== solution.edges[i]) mistakes.push({ kind: "edge", index: i, role: "error" });
  });
  return mistakes;
}

export function highlightsOfChanges(changes: Change[], role: Highlight["role"]): Highlight[] {
  return changes.map((ch) => ({ kind: elementKind(ch.layer), index: ch.index, role }));
}
