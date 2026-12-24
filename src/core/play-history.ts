import { cloneState, statesEqual, type BoardState, type Change, type Layer } from "./types.ts";

export interface TrialStage {
  /** Board when the stage was entered. */
  base: BoardState;
  /** First element changed in the stage, shown as a marker. */
  start: Change | null;
  /** Undo cannot go back before this depth while the stage is active. */
  undoDepth: number;
}

/**
 * A step of the way the board was solved. `time` is the play time in milliseconds when it was made.
 * Changes are those the player made; changes they imply (`impliedChanges`) are left out.
 */
export type Move =
  | { kind: "changes"; time: number; changes: Change[] }
  | { kind: "trial" | "accept" | "reject"; time: number }
  /** A hint was shown up to `level` of its `levels`. */
  | { kind: "hint"; time: number; level: number; levels: number };

/** The way the board was solved: the moves that lead from `origin` to the board. */
export interface PlayRecord {
  origin: BoardState;
  moves: Move[];
}

interface Snapshot {
  state: BoardState;
  trials: TrialStage[];
  origin: BoardState;
  moves: Move[];
}

export interface SavedProgress {
  state: BoardState;
  trials: { base: BoardState; start: Change | null }[];
  record?: PlayRecord;
}

/**
 * The player's board with undo / redo and nested trials ("仮置き").
 * Trials behave like pzprjs: values entered during a trial are marked, and each stage can be rejected
 * to restore the board at its start, or all stages accepted at once.
 *
 * The moves leading to the board are recorded along with it. Undone moves leave the record, so that
 * it tells the way to the board rather than every attempt; hints shown stay, as they were seen all
 * the same.
 */
export class PlayHistory {
  state: BoardState;
  trials: TrialStage[] = [];
  /** Play time in milliseconds, given to the moves recorded. */
  clock: () => number = () => 0;
  private origin: BoardState;
  private moves: Move[] = [];
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  /** What the last step dropped from `redoStack`, for `takeBack`. */
  private redoBeforeStep: Snapshot[] = [];

  constructor(state: BoardState) {
    this.state = state;
    this.origin = cloneState(state);
  }

  static restore(saved: SavedProgress): PlayHistory {
    const history = new PlayHistory(saved.state);
    history.trials = saved.trials.map((t) => ({ base: t.base, start: t.start, undoDepth: 0 }));
    // Progress saved before records existed starts its record from where it was.
    if (saved.record) {
      history.origin = saved.record.origin;
      history.moves = saved.record.moves;
    }
    return history;
  }

  save(): SavedProgress {
    return { state: this.state, trials: this.trials.map(({ base, start }) => ({ base, start })), record: this.record };
  }

  get record(): PlayRecord {
    return { origin: this.origin, moves: this.moves };
  }

  /**
   * @param newStep Whether the changes start a new undo step.
   * @param implied Changes following from `changes`, applied but not recorded, not even those also
   * among `changes`: as the record is played again, they are made already.
   * @returns Whether anything changed.
   */
  apply(changes: Change[], newStep: boolean, implied: Change[] = []): boolean {
    const follows = (ch: Change) => implied.some((i) => i.layer === ch.layer && i.index === ch.index && i.value === ch.value);
    const effective = changes.filter((ch) => this.state[ch.layer][ch.index] !== ch.value && !follows(ch));
    if (effective.length === 0) return false;
    if (newStep) {
      this.undoStack.push(this.snapshot());
      this.redoBeforeStep = this.redoStack;
      this.redoStack = [];
    }
    const last = this.moves.at(-1);
    if (!newStep && last?.kind === "changes") last.changes.push(...effective);
    else this.addMove({ kind: "changes", time: this.clock(), changes: effective });
    for (const ch of [...implied, ...effective]) this.state[ch.layer][ch.index] = ch.value;
    const stage = this.trials.at(-1);
    if (stage && !stage.start) stage.start = effective[0];
    return true;
  }

  /**
   * Ends a gesture. When it changed elements the previous one changed, as when a cell is cycled
   * through shaded to unshaded, the two become one step that gives the elements their last values;
   * and when that leaves the board as it was before them, the step is dropped, as a slip taken back.
   * A drag repeated along the same cells often misses one or passes one more, so one of the two
   * only has to cover the other. What the values passed through implied goes with them: `implied`
   * tells what follows from the last ones on the board before the two. Returns whether the steps
   * changed.
   */
  endGesture(implied: (state: BoardState, changes: Change[]) => Change[] = () => []): boolean {
    const [before, between] = this.undoStack.slice(-2);
    const [previous, last] = this.moves.slice(-2);
    if (!before || !between || previous?.kind !== "changes" || last?.kind !== "changes") return false;
    if (before.moves.length !== this.moves.length - 2 || between.moves.length !== this.moves.length - 1) return false;
    const key = (ch: Change) => `${ch.layer}:${ch.index}`;
    const elements = new Set(previous.changes.map(key));
    const touched = new Set(last.changes.map(key));
    const covers = (a: Set<string>, b: Set<string>) => [...b].every((k) => a.has(k));
    if (!covers(elements, touched) && !covers(touched, elements)) return false;
    this.undoStack.pop();
    const state = cloneState(before.state);
    const changes: Change[] = [];
    for (const { layer, index } of new Map([...previous.changes, ...last.changes].map((ch) => [key(ch), ch])).values()) {
      const ch = { layer, index, value: this.state[layer][index] };
      if (state[layer][index] === ch.value) continue;
      for (const made of [...implied(state, [ch]), ch]) state[made.layer][made.index] = made.value;
      changes.push(ch);
    }
    if (changes.length === 0) {
      this.restoreSnapshot(this.undoStack.pop()!);
      return true;
    }
    this.state = state;
    this.moves = [...this.moves.slice(0, -2), { kind: "changes", time: last.time, changes }];
    return true;
  }

  /**
   * Starts over from the board, as one undo step unless the board stays as it is. The record starts
   * over too.
   */
  restart(state: BoardState): void {
    if (!statesEqual(state, this.state)) this.undoStack.push(this.snapshot());
    this.redoStack = [];
    this.state = state;
    this.origin = cloneState(state);
    this.moves = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > (this.trials.at(-1)?.undoDepth ?? 0);
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    this.redoStack.push(this.snapshot());
    this.restoreSnapshot(this.undoStack.pop()!);
    return true;
  }

  /** Takes back the step just made as if it never was: it cannot be redone, and what could be before it can be again. */
  takeBack(): boolean {
    if (!this.canUndo) return false;
    this.restoreSnapshot(this.undoStack.pop()!);
    this.redoStack = this.redoBeforeStep;
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.snapshot());
    this.restoreSnapshot(next);
    return true;
  }

  get trialDepth(): number {
    return this.trials.length;
  }

  /** A further stage needs something entered in the current one, as in pzprjs. */
  get canEnterTrial(): boolean {
    const stage = this.trials.at(-1);
    return !stage || !statesEqual(stage.base, this.state);
  }

  enterTrial(): boolean {
    if (!this.canEnterTrial) return false;
    this.redoStack = [];
    this.trials.push({ base: cloneState(this.state), start: null, undoDepth: this.undoStack.length });
    this.addMove({ kind: "trial", time: this.clock() });
    return true;
  }

  /**
   * Keeps everything entered in all stages. The boards undo goes back to lose their trials, so their
   * records get the acceptance as well.
   */
  acceptTrial(): void {
    if (this.trials.length === 0) return;
    const accept: Move = { kind: "accept", time: this.clock() };
    this.trials = [];
    for (const snapshot of this.undoStack) {
      if (snapshot.trials.length > 0) snapshot.moves = [...snapshot.moves, accept];
      snapshot.trials = [];
    }
    this.redoStack = [];
    this.addMove(accept);
  }

  /** Discards the current stage only. */
  rejectTrial(): void {
    const stage = this.trials.pop();
    if (!stage) return;
    this.state = cloneState(stage.base);
    this.undoStack.length = Math.min(this.undoStack.length, stage.undoDepth);
    this.redoStack = [];
    this.addMove({ kind: "reject", time: this.clock() });
  }

  isTrial(layer: Layer, index: number): boolean {
    const first = this.trials[0];
    return first !== undefined && this.state[layer][index] !== first.base[layer][index];
  }

  /**
   * Records that a hint was shown up to `level`. Showing the hint recorded as `shown` again, while it
   * is still the last move, keeps the highest level shown in it instead, and the most levels, as the
   * hint found again may be another one.
   */
  showHint(level: number, levels: number, shown?: Move): Move {
    if (shown?.kind === "hint" && shown === this.moves.at(-1)) {
      shown.level = Math.max(shown.level, level);
      shown.levels = Math.max(shown.levels, levels);
      return shown;
    }
    const move: Move = { kind: "hint", time: this.clock(), level, levels };
    this.addMove(move);
    return move;
  }

  /** Moves are appended to a new array, as snapshots share the arrays of earlier records. */
  private addMove(move: Move): void {
    this.moves = [...this.moves, move];
  }

  private snapshot(): Snapshot {
    return { state: cloneState(this.state), trials: this.trials.map((t) => ({ ...t })), origin: this.origin, moves: this.moves };
  }

  private restoreSnapshot(snapshot: Snapshot): void {
    this.state = snapshot.state;
    this.trials = snapshot.trials;
    this.origin = snapshot.origin;
    const kept = new Set(snapshot.moves);
    const hints = this.moves.filter((m) => m.kind === "hint" && !kept.has(m));
    this.moves = hints.length > 0 ? [...snapshot.moves, ...hints] : snapshot.moves;
  }
}
