import { findHint } from "../core/engine.ts";
import { findPuzzleByPzprId } from "../puzzles/registry.ts";
import type { HintRequest, HintResponse } from "./hint-search.ts";

self.onmessage = ({ data }: MessageEvent<HintRequest>) => {
  const { id, url, state, lastMove, timeLimitMs } = data;
  let response: HintResponse;
  try {
    const def = findPuzzleByPzprId(url.pid)!;
    const hint = findHint(def, def.decode(url), state, { lastMove, timeLimitMs });
    response = { id, hint: hint.type === "deduction" ? { ...hint, technique: undefined } : hint };
  } catch (e) {
    response = { id, error: String(e) };
  }
  self.postMessage(response);
};
