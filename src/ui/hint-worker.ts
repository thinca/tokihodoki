import { assessAssumption, candidatesToAssume, followAssessment, hintFromHypothesis, hintWithoutAssumption, leavingEvidentMarks, type Hint } from "../core/engine.ts";
import { withEvidentMarks } from "../core/evident-marks.ts";
import { loadNative } from "../core/native.ts";
import type { PzprUrl } from "../core/pzpr-url.ts";
import type { Problem, PuzzleDefinition } from "../core/types.ts";
import { findPuzzleByPzprId } from "../puzzles/registry.ts";
import type { HintRequest, HintResponse, SentHint } from "./hint-search.ts";

// Not awaited at the top: messages coming while the module is still loading would find no handler.
// A failure is left to the next request, which loads the engine again, as the network may be back.
loadNative().catch(() => {});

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
  const { id, url } = request;
  const { def, problem } = puzzleOf(url);
  const state = withEvidentMarks(def, problem, request.state);
  const told = (hint: Hint) => sent(leavingEvidentMarks(def, problem, request.state, hint));
  switch (request.type) {
    case "start": {
      const hint = hintWithoutAssumption(def, problem, state, request.lastMove, request.state);
      return hint ? { id, hint: told(hint) } : { id, candidates: candidatesToAssume(def, problem, state, request.lastMove) };
    }
    case "try":
      return { id, assessment: assessAssumption(def, problem, state, request.candidate, request.maxSteps, request.nested) };
    case "explain":
      return { id, hint: told(hintFromHypothesis(def, problem, state, request.assessment && followAssessment(def, problem, state, request.assessment))) };
  }
}

self.onmessage = async ({ data }: MessageEvent<HintRequest>) => {
  let response: HintResponse;
  try {
    await loadNative();
    response = respond(data);
  } catch (e) {
    response = { id: data.id, error: String(e) };
  }
  self.postMessage(response);
};
