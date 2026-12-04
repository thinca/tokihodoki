import { cloneState, statesEqual, type BoardState, type Change, type Layer } from "./types.ts";

export interface TrialStage {
  /** Board when the stage was entered. */
  base: BoardState;
  /** First element changed in the stage, shown as a marker. */
  start: Change | null;
  /** Undo cannot go back before this depth while the stage is active. */
  undoDepth: number;
}

interface Snapshot {
  state: BoardState;
  trials: TrialStage[];
}

export interface SavedProgress {
  state: BoardState;
  trials: { base: BoardState; start: Change | null }[];
}

/**
 * The player's board with undo / redo and nested trials ("仮置き").
 * Trials behave like pzprjs: values entered during a trial are marked, and each stage can be rejected
 * to restore the board at its start, or all stages accepted at once.
 */
export class PlayHistory {
  state: BoardState;
  trials: TrialStage[] = [];
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];

  constructor(state: BoardState) {
    this.state = state;
  }

  static restore(saved: SavedProgress): PlayHistory {
    const history = new PlayHistory(saved.state);
    history.trials = saved.trials.map((t) => ({ base: t.base, start: t.start, undoDepth: 0 }));
    return history;
  }

  save(): SavedProgress {
    return { state: this.state, trials: this.trials.map(({ base, start }) => ({ base, start })) };
  }

  /**
   * @param newStep Whether the changes start a new undo step.
   * @returns Whether anything changed.
   */
  apply(changes: Change[], newStep: boolean): boolean {
    const effective = changes.filter((ch) => this.state[ch.layer][ch.index] !== ch.value);
    if (effective.length === 0) return false;
    if (newStep) {
      this.undoStack.push(this.snapshot());
      this.redoStack = [];
    }
    for (const ch of effective) this.state[ch.layer][ch.index] = ch.value;
    const stage = this.trials.at(-1);
    if (stage && !stage.start) stage.start = effective[0];
    return true;
  }

  /** Replaces the whole board as one undo step. */
  replace(state: BoardState): void {
    this.undoStack.push(this.snapshot());
    this.redoStack = [];
    this.state = state;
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
    return true;
  }

  /** Keeps everything entered in all stages. */
  acceptTrial(): void {
    this.trials = [];
    for (const snapshot of this.undoStack) snapshot.trials = [];
    this.redoStack = [];
  }

  /** Discards the current stage only. */
  rejectTrial(): void {
    const stage = this.trials.pop();
    if (!stage) return;
    this.state = cloneState(stage.base);
    this.undoStack.length = Math.min(this.undoStack.length, stage.undoDepth);
    this.redoStack = [];
  }

  isTrial(layer: Layer, index: number): boolean {
    const first = this.trials[0];
    return first !== undefined && this.state[layer][index] !== first.base[layer][index];
  }

  private snapshot(): Snapshot {
    return { state: cloneState(this.state), trials: this.trials.map((t) => ({ ...t })) };
  }

  private restoreSnapshot(snapshot: Snapshot): void {
    this.state = snapshot.state;
    this.trials = snapshot.trials;
  }
}
