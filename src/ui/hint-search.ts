import type { Hint } from "../core/engine.ts";
import type { PzprUrl } from "../core/pzpr-url.ts";
import type { BoardState, Change, Problem, PuzzleDefinition } from "../core/types.ts";

type DeductionHint = Extract<Hint, { type: "deduction" }>;

/** A hint as it crosses to another thread, which takes data only: the technique goes by its id. */
type SentHint = Exclude<Hint, DeductionHint> | (Omit<DeductionHint, "technique"> & { technique?: undefined });

export interface HintRequest {
  id: number;
  url: PzprUrl;
  state: BoardState;
  lastMove: Change[];
  timeLimitMs?: number;
}

export type HintResponse = { id: number; hint: SentHint } | { id: number; error: string };

/**
 * Finds hints in a worker, so that the page keeps responding while an assumption is searched for,
 * and a search can be given up at once by stopping the worker.
 */
export class HintSearch {
  private worker: Worker | null = null;
  private nextId = 0;
  private pending: { id: number; resolve: (hint: Hint | null) => void; reject: (error: Error) => void } | null = null;

  /** The hint, or null if the search was cancelled. A search still running is cancelled. */
  find(def: PuzzleDefinition<Problem>, url: PzprUrl, state: BoardState, options: { lastMove: Change[]; timeLimitMs?: number }): Promise<Hint | null> {
    this.cancel();
    const id = this.nextId++;
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      worker.onmessage = ({ data }: MessageEvent<HintResponse>) => {
        if (this.pending?.id !== data.id) return;
        this.pending = null;
        if ("error" in data) {
          reject(new Error(data.error));
          return;
        }
        const { hint } = data;
        if (hint.type !== "deduction") {
          resolve(hint);
          return;
        }
        const technique = def.techniques.find((t) => t.id === hint.deduction.techniqueId)!;
        resolve({ ...hint, technique });
      };
      const request: HintRequest = { id, url, state, lastMove: options.lastMove, timeLimitMs: options.timeLimitMs };
      worker.postMessage(request);
    });
  }

  /** Stops the search running, if any; the worker is made again for the next one. */
  cancel(): void {
    if (!this.pending) return;
    this.worker?.terminate();
    this.worker = null;
    const { resolve } = this.pending;
    this.pending = null;
    resolve(null);
  }

  private ensureWorker(): Worker {
    this.worker ??= new Worker(new URL("./hint-worker.ts", import.meta.url), { type: "module" });
    return this.worker;
  }
}
