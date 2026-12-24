import { HypothesisChoice, hintInTurn, type Assessment, type Hint } from "../core/engine.ts";
import type { PzprUrl } from "../core/pzpr-url.ts";
import type { AssumptionCandidate, BoardState, Change, Problem, PuzzleDefinition } from "../core/types.ts";

type DeductionHint = Extract<Hint, { type: "deduction" }>;

/** A hint as it crosses to another thread, which takes data only: the technique goes by its id. */
export type SentHint = Exclude<Hint, DeductionHint> | (Omit<DeductionHint, "technique"> & { technique?: undefined });

/**
 * A step of a hint search. "start" gives the hint found without assuming anything, or else the
 * candidates to assume; "try" tries out one of them; "explain" makes the hint of the assumption
 * chosen.
 */
type Request = { url: PzprUrl; state: BoardState } & (
  | { type: "start"; lastMove: Change[] }
  | { type: "try"; candidate: AssumptionCandidate; maxSteps: number; nested: boolean }
  | { type: "explain"; assessment: Assessment | null }
);

export type HintRequest = { id: number } & Request;

export type HintResponse =
  | { id: number; hint: SentHint }
  | { id: number; candidates: AssumptionCandidate[] }
  | { id: number; assessment: Assessment | null }
  | { id: number; error: string };

type Answer = Exclude<HintResponse, { error: string }>;

const DEFAULT_TIME_LIMIT_MS = 3000;

/**
 * Finds hints in workers, so that the page keeps responding while an assumption is searched for,
 * and a search can be given up at once by stopping the workers. Candidates to assume are tried
 * by several workers at once, as each of them takes long on a large board.
 */
export class HintSearch {
  /** The workers made, each with the number of requests it has yet to answer. */
  private readonly workers: ({ worker: Worker; busy: number } | null)[];
  private readonly calls = new Map<number, { resolve: (answer: Answer) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private stop: (() => void) | null = null;

  constructor(size = Math.max(1, Math.min(8, (navigator.hardwareConcurrency ?? 2) - 1))) {
    this.workers = Array.from({ length: size }, () => null);
  }

  /** The hint, or null if the search was cancelled. A search still running is cancelled. */
  async find(def: PuzzleDefinition<Problem>, url: PzprUrl, state: BoardState, options: { lastMove: Change[]; timeLimitMs?: number }): Promise<Hint | null> {
    this.cancel();
    let stop!: () => void;
    const cancelled = new Promise<null>((resolve) => (stop = () => resolve(null)));
    this.stop = stop;
    try {
      const hint = await Promise.race([this.search(url, state, options), cancelled]);
      if (!hint || hint.type !== "deduction") return hint;
      return { ...hint, technique: def.techniques.find((t) => t.id === hint.deduction.techniqueId)! };
    } finally {
      if (this.stop === stop) this.stop = null;
    }
  }

  /** Stops the search running, if any; the workers stopped are made again for the next one. */
  cancel(): void {
    if (!this.stop) return;
    this.stopBusyWorkers();
    const stop = this.stop;
    this.stop = null;
    stop();
  }

  private async search(url: PzprUrl, state: BoardState, options: { lastMove: Change[]; timeLimitMs?: number }): Promise<SentHint> {
    const start = await this.call(this.idleWorker(), { type: "start", url, state, lastMove: options.lastMove });
    if ("hint" in start) return start.hint;
    if (!("candidates" in start)) throw new Error("unexpected answer");
    // Reading one level deeper only when no single assumption leads anywhere, as findHypothesis.
    const deadline = performance.now() + (options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS);
    let found = await this.tryCandidates(url, state, start.candidates, deadline, false);
    if (found.inTurn.length === 0 && performance.now() < deadline) found = await this.tryCandidates(url, state, start.candidates, deadline, true);
    const explain = async (assessment: Assessment | null) => {
      const explained = await this.call(this.idleWorker(), { type: "explain", url, state, assessment });
      if (!("hint" in explained)) throw new Error("unexpected answer");
      return explained.hint;
    };
    if (found.inTurn.length === 0) return explain(null);
    // Told all at once by the workers idle now, where findHypothesis tells them one by one: the choice is the same.
    return hintInTurn(await Promise.all(found.inTurn.map(explain)), found.slack);
  }

  /**
   * The hypotheses to take in turn as by trying the candidates in order, each worker taking the
   * next candidate when done with one. Candidates are no longer taken after the time limit.
   */
  private tryCandidates(url: PzprUrl, state: BoardState, candidates: AssumptionCandidate[], deadline: number, nested: boolean): Promise<{ inTurn: Assessment[]; slack: number }> {
    const choice = new HypothesisChoice({}, nested, candidates);
    let next = 0;
    let running = 0;
    let finished = false;
    return new Promise((resolve, reject) => {
      const finish = () => {
        if (finished) return;
        finished = true;
        // Workers still trying candidates are left to finish them rather than stopped, as a
        // worker made again takes long to load and to warm up.
        this.calls.clear();
        resolve({ inTurn: choice.inTurn, slack: choice.slack });
      };
      const take = (worker: number) => {
        if (finished) return;
        while (next < candidates.length && choice.skips(next)) choice.add(next++, null);
        if (choice.settled) return finish();
        if (next >= candidates.length || performance.now() > deadline) {
          if (running === 0) finish();
          return;
        }
        const index = next++;
        running++;
        this.call(worker, { type: "try", url, state, candidate: candidates[index], maxSteps: choice.maxSteps, nested }).then((answer) => {
          running--;
          choice.add(index, "assessment" in answer ? answer.assessment : null);
          take(worker);
        }, (error) => {
          finished = true;
          reject(error);
        });
      };
      for (let worker = 0; worker < this.workers.length; worker++) take(worker);
    });
  }

  private call(worker: number, request: Request): Promise<Answer> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      const made = this.ensureWorker(worker);
      made.busy++;
      made.worker.postMessage({ ...request, id } satisfies HintRequest);
    });
  }

  private answer(data: HintResponse): void {
    const call = this.calls.get(data.id);
    if (!call) return;
    this.calls.delete(data.id);
    if ("error" in data) call.reject(new Error(data.error));
    else call.resolve(data);
  }

  /** A worker made and answering nothing, or else one to make, or else the one least busy. */
  private idleWorker(): number {
    const indices = this.workers.map((_, i) => i);
    const busy = (i: number) => this.workers[i]?.busy ?? 0;
    return indices.find((i) => this.workers[i] && busy(i) === 0) ?? indices.find((i) => !this.workers[i]) ?? indices.reduce((a, b) => (busy(b) < busy(a) ? b : a));
  }

  /** Stops the workers with requests to answer, whose answers are no longer waited for. */
  private stopBusyWorkers(): void {
    this.workers.forEach((made, i) => {
      if (!made?.busy) return;
      made.worker.terminate();
      this.workers[i] = null;
    });
    this.calls.clear();
  }

  private ensureWorker(index: number) {
    let made = this.workers[index];
    if (!made) {
      const worker = new Worker(new URL("./hint-worker.ts", import.meta.url), { type: "module" });
      const entry = { worker, busy: 0 };
      worker.onmessage = ({ data }: MessageEvent<HintResponse>) => {
        entry.busy--;
        this.answer(data);
      };
      // A worker that fails to load answers nothing, which would leave the search waiting for ever.
      worker.onerror = (event) => {
        event.preventDefault();
        const waiting = [...this.calls.values()];
        worker.terminate();
        if (this.workers[index] === entry) this.workers[index] = null;
        this.stopBusyWorkers();
        for (const { reject } of waiting) reject(new Error(event.message || "the worker for hints could not be loaded"));
      };
      made = this.workers[index] = entry;
    }
    return made;
  }
}
