import { describe, expect, it } from "vitest";
import { FEW_WAYS } from "../src/puzzles/common.ts";
import { puzzles } from "../src/puzzles/registry.ts";
import { explainDeduction } from "../src/core/hint-presenter.ts";
import { needlessStep } from "../scripts/check-hints.ts";
import { FOLLOWING_TIMEOUT, boards, hintViews, hintsOf, labelCountProblems, labelsIn, plainText, wordingProblems } from "./hint-views.ts";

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

  // A letter naming a room may well cover cells another letter names within it, and `!` goes over
  // what letters name; a letter naming no more than the place `?`, `仮` or another letter names
  // there reads as another place.
  it("give each place one letter", () => {
    const problems = views.flatMap(({ hint, level, step, view }) => {
      const lettered = view.highlights.filter((h) => h.label && /^[A-Z?仮]$/.test(h.label));
      const single = lettered.filter((h) => lettered.filter((o) => o.label === h.label).length === 1 || !/^[A-Z]$/.test(h.label!));
      const labels = new Map<string, Set<string>>();
      for (const h of single) labels.set(`${h.kind} ${h.index}`, (labels.get(`${h.kind} ${h.index}`) ?? new Set()).add(h.label!));
      const at = `hint ${hint}, level ${level}${step !== undefined ? `, step ${step}` : ""}`;
      return [...labels].filter(([, ls]) => ls.size > 1).map(([place, ls]) => `${at}: ${place} is labeled ${[...ls].join(" and ")}`);
    });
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

  it("word counts and places as docs/hint-guidelines.md asks", () => {
    const problems = views.flatMap(({ view }) => [view.title, ...view.paragraphs].flatMap((t) => wordingProblems(plainText(board.def, t), FEW_WAYS)));
    expect([...new Set(problems)]).toEqual([]);
  });

  // Sudoku still tells a digit to go in 「A のどれか」 of two cells.
  it.runIf(board.def.id === "heyawake" || board.def.id === "hashi")("word how many places a label names as many as it draws", () => {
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
      if (after.length > 0) expect(message).not.toMatch(/(白マス|黒マス)(です|になります)。$|入りません。$|に決まります。$/);
    }
  });

  it("words its descriptions as docs/hint-guidelines.md asks", () => {
    expect(def.techniques.flatMap((t) => [t.lookFor, t.description].flatMap((text) => wordingProblems(text, FEW_WAYS)))).toEqual([]);
  });
});
