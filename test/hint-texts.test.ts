import { describe, expect, it } from "vitest";
import { FEW_WAYS, listed } from "../src/puzzles/common.ts";
import { puzzles } from "../src/puzzles/registry.ts";
import { explainDeduction } from "../src/core/hint-presenter.ts";
import { needlessStep } from "../scripts/check-hints.ts";
import { FOLLOWING_TIMEOUT, boards, hintViews, hintsOf, labelCountProblems, labelsIn, plainText, stackedLabels, untoldSteps, wordingProblems } from "./hint-views.ts";

/** The end of a message telling what `?` becomes in the words of its value. */
const TELLS_VALUE = /(白マス|黒マス|線|×)(です|になります)。$|入りません。$|(?<!同じ)に決まります。$|線が通ります。$|(引く|進む|黒マスにする)しかありません。$/;

describe.each(boards())("hints on $name", { timeout: FOLLOWING_TIMEOUT }, (board) => {
  const followed = [...hintsOf(board)];
  const views = [...hintViews(board, followed)];

  it("name every label they draw, and draw every label they name", () => {
    const problems = views.flatMap(({ hint, level, step, view }) => {
      const named = new Set([view.title, ...view.paragraphs].flatMap((t) => [...labelsIn(t)]));
      const drawn = new Set(view.highlights.flatMap((h) => (h.label ? [h.label] : [])));
      const at = `hint ${hint}, level ${level}${step !== undefined ? `, step ${step}` : ""}`;
      return [...[...drawn].filter((l) => !named.has(l)).map((l) => `${at}: ${l} is drawn but not named`), ...[...named].filter((l) => !drawn.has(l)).map((l) => `${at}: ${l} is named but not drawn`)];
    });
    expect(problems).toEqual([]);
  });

  it("give each place one letter", () => {
    const problems = views.flatMap(({ hint, level, step, view }) => stackedLabels(view).map((stacked) => `hint ${hint}, level ${level}${step !== undefined ? `, step ${step}` : ""}: ${stacked}`));
    expect(problems).toEqual([]);
  });

  it("end an assumption at the first contradiction its steps reach", () => {
    const problems = followed.flatMap(({ index, hint, state }) => {
      if (hint.type !== "hypothesis") return [];
      const { assumption, steps } = hint.hypothesis;
      const assumed = { cells: state.cells.slice(), edges: state.edges.slice(), notes: state.notes.slice() };
      assumed[assumption.layer][assumption.index] = assumption.value;
      const early = steps.slice(0, -1).findIndex((step) => {
        for (const ch of step.changes) assumed[ch.layer][ch.index] = ch.value;
        const contradiction = board.def.findContradiction(board.problem, assumed);
        return contradiction !== null && !contradiction.cases;
      });
      return early < 0 ? [] : [`hint ${index}: contradiction after step ${early + 1} of ${steps.length}`];
    });
    expect(problems).toEqual([]);
  });

  it("tell only the steps an assumption needs, besides marks made at once", () => {
    const puzzle = { name: board.name, url: "", def: board.def, problem: board.problem };
    const problems = followed.flatMap(({ index, hint, state }) => {
      if (hint.type !== "hypothesis") return [];
      const step = needlessStep(puzzle, state, hint.hypothesis);
      return step === null ? [] : [`hint ${index}: step ${step} of ${hint.hypothesis.steps.length} is not needed`];
    });
    expect(problems).toEqual([]);
  });

  it("tell each step of an assumption as its technique does on the board the step comes to", () => {
    const problems = followed.flatMap(({ index, hint, state }) => (hint.type === "hypothesis" ? untoldSteps(board, state, hint.hypothesis).map((step) => `hint ${index}, ${step}`) : []));
    expect(problems).toEqual([]);
  });

  it("tell what ? becomes once", () => {
    const problems = followed.flatMap(({ index, hint }) => {
      const [message, ...after] = hint.type === "deduction" ? explainDeduction(board.def, hint.deduction).paragraphs : [];
      return after.length > 0 && TELLS_VALUE.test(message) ? [`hint ${index}: ${message}`] : [];
    });
    expect(problems).toEqual([]);
  });

  it("word counts and places as docs/hint-guidelines.md asks", () => {
    const problems = views.flatMap(({ view }) => [view.title, ...view.paragraphs].flatMap((t) => wordingProblems(plainText(board.def, t), FEW_WAYS)));
    expect([...new Set(problems)]).toEqual([]);
  });

  it("word how many places a label names as many as it draws", () => {
    const problems = views.flatMap(({ view }) => [view.title, ...view.paragraphs].flatMap((t) => labelCountProblems(plainText(board.def, t), view.highlights)));
    expect([...new Set(problems)]).toEqual([]);
  });
});

describe.each(puzzles)("$name techniques", (def) => {
  const withExamples = def.techniques.filter((t) => t.example);

  it.each(withExamples.map((t) => [t.name, t] as const))("%s names exactly what it draws", (_, technique) => {
    const { problem, state } = technique.example!();
    for (const deduction of technique.find(problem, state)) {
      const shown = explainDeduction(def, deduction);
      const drawn = new Set(shown.highlights.flatMap((h) => (h.label ? [h.label] : [])));
      expect(labelsIn(deduction.guide)).toEqual(drawn);
      expect(labelsIn(shown.paragraphs.join(""))).toEqual(drawn);
    }
  });

  it.each(withExamples.map((t) => [t.name, t] as const))("%s tells what ? becomes once", (_, technique) => {
    const { problem, state } = technique.example!();
    for (const deduction of technique.find(problem, state)) {
      const [message, ...after] = explainDeduction(def, deduction).paragraphs;
      if (after.length > 0) expect(message).not.toMatch(TELLS_VALUE);
    }
  });

  it("words its descriptions as docs/hint-guidelines.md asks", () => {
    expect(def.techniques.flatMap((t) => [t.lookFor, t.description].flatMap((text) => wordingProblems(text, FEW_WAYS)))).toEqual([]);
  });
});

describe("names in a row", () => {
  it("are joined by と only where they are two, as と before the last of more sets it apart from the others", () => {
    expect([["A"], ["A", "B"], ["A", "B", "C"], ["A", "B", "C", "D"]].map((names) => listed(names))).toEqual(["A", "A と B", "A、B、C", "A、B、C、D"]);
    expect(listed(["?", "A", "B"], "・")).toBe("?・A・B");
    expect(wordingProblems("B、C と D までつなぐと、合わなくなります。", FEW_WAYS)).toHaveLength(1);
    expect(wordingProblems("B、C、D のどれにつないでも、合わなくなります。B と C、D と E は続きます。", FEW_WAYS)).toEqual([]);
  });
});
