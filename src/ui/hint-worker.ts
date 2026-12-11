import { hintFromHypothesis, hintWithoutAssumption, tryAssumption, type Hint } from "../core/engine.ts";
import type { PzprUrl } from "../core/pzpr-url.ts";
import type { Problem, PuzzleDefinition } from "../core/types.ts";
import { findPuzzleByPzprId } from "../puzzles/registry.ts";
import type { HintRequest, HintResponse, SentHint } from "./hint-search.ts";

let decoded: { key: string; def: PuzzleDefinition<Problem>; problem: Problem } | null = null;

function puzzleOf(url: PzprUrl) {
  const key = JSON.stringify(url);
  if (decoded?.key !== key) {
    const def = findPuzzleByPzprId(url.pid)!;
    decoded = { key, def, problem: def.decode(url) };
  }
  return decoded;
}

function sent(hint: Hint): SentHint {
  return hint.type === "deduction" ? { ...hint, technique: undefined } : hint;
}

function respond(request: HintRequest): HintResponse {
  const { id, url, state } = request;
  const { def, problem } = puzzleOf(url);
  switch (request.type) {
    case "start": {
      const hint = hintWithoutAssumption(def, problem, state, request.lastMove);
      return hint ? { id, hint: sent(hint) } : { id, candidates: def.assumptionCandidates(problem, state) };
    }
    case "try":
      return { id, hypothesis: tryAssumption(def, problem, state, request.candidate, request.maxSteps, request.nested) };
    case "explain":
      return { id, hint: sent(hintFromHypothesis(def, problem, state, request.hypothesis)) };
  }
}

self.onmessage = ({ data }: MessageEvent<HintRequest>) => {
  let response: HintResponse;
  try {
    response = respond(data);
  } catch (e) {
    response = { id: data.id, error: String(e) };
  }
  self.postMessage(response);
};
