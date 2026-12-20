import { highlightsOfChanges, type Hint } from "./engine.ts";
import { TECHNIQUE_KIND_LABELS, cloneState, type BoardState, type Change, type Contradiction, type ContradictionCase, type Deduction, type Highlight, type HintPointer, type Layer, type Problem, type PuzzleDefinition, type Technique } from "./types.ts";

/** A technique named in a hint, whose description the player may open there. */
export interface TechniqueRef {
  technique: string;
}

/** Text of a hint, naming techniques rather than quoting them. */
export type HintText = string | (string | TechniqueRef)[];

export interface HintView {
  title: HintText;
  paragraphs: HintText[];
  highlights: Highlight[];
  /** Board to display instead of the player's board. */
  hypotheticalState?: BoardState;
  /** Whether the hypothetical board only shows what the hint decides, so that input may go on. */
  previewsChanges?: boolean;
  /** Changes that can be applied to the player's board at this level. */
  applicable?: Change[];
  /** Techniques the view is about, marked in the list of techniques. */
  techniqueIds: string[];
  /** Step navigation for hypothesis replay. */
  steps?: { current: number; total: number };
  /** What the next step shows, for the button going on. */
  stepLabel?: string;
}

/** How many levels a hint has. Each level reveals more of the answer. */
export function hintLevels(hint: Hint): number {
  switch (hint.type) {
    case "deduction":
      return pointersOf(hint.deduction, hint.technique.lookFor).length + (hint.deduction.cases?.length ? 3 : 2);
    case "hypothesis":
      return 3;
    default:
      return 1;
  }
}

function contradictionFoundIn(steps: number, contradiction: Contradiction): string {
  const cases = contradiction.cases?.length ?? 0;
  if (cases > 0 && contradiction.casesAre) {
    const count = cases === 1 ? "1 通りだけ" : `${cases} 通り`;
    return `${steps > 0 ? `${steps} 手ほど進めると` : "そう仮定すると"}、${contradiction.casesAre}方法は ${count}になります。${cases === 1 ? "その置き方" : "それぞれ"}を確かめると矛盾が見つかるはずです。`;
  }
  if (cases > 0) return `${steps > 0 ? `${steps} 手ほど進めて、` : ""}${cases === 1 ? "残る 1 通りの置き方を確かめる" : `${cases} 通りの場合を順に確かめる`}と矛盾が見つかるはずです。`;
  return steps > 0 ? `${steps} 手ほど進めると矛盾が見つかるはずです。` : "すぐに矛盾が見つかるはずです。";
}

/** The places the ways a level announces are of, framed with no label, as its text calls them by the frame. */
function casesFrame(contradiction: Contradiction): Highlight[] {
  return contradiction.cases?.length && contradiction.casesAre ? contradiction.highlights.map((h) => ({ ...h, role: "focus" as const, label: undefined })) : [];
}

/** How many steps the level goes through, one at a time. */
export function hintSteps(hint: Hint, level: number): number {
  if (hint.type === "hypothesis") {
    return level === hintLevels(hint) ? hint.hypothesis.steps.length + (hint.hypothesis.contradiction.cases?.length ?? 0) : 0;
  }
  if (hint.type === "deduction" && hint.deduction.cases?.length) {
    return level === hintLevels(hint) - 1 ? hint.deduction.cases.length : 0;
  }
  return 0;
}

/** Names the assumed element. Not a letter, which deductions use for their reasons. */
const ASSUMPTION_LABEL = "仮";

/** Marks the elements a deduction decides; deduction messages refer to them by it. */
const TARGET_LABEL = "?";

const CONTRADICTION_LABEL = "!";

/**
 * Whether ! points at the contradiction on the board: the puzzle put it there, or the contradiction
 * labels none of its places itself. ! labels one place of it, which may cover a large area.
 */
function marksError(highlights: Highlight[]): boolean {
  const errors = highlights.filter((h) => h.role === "error");
  return errors.some((h) => h.label === CONTRADICTION_LABEL) || (errors.length > 0 && errors.every((h) => !h.label));
}

function caseParagraph(c: ContradictionCase, index: number, count: number, numbered = true): string {
  const mark = marksError(c.highlights) ? `（盤面の ${CONTRADICTION_LABEL}）` : "";
  return count === 1 || !numbered ? `${c.message}${mark}。` : `置き方 ${index + 1}${mark}: ${c.message}。`;
}

/** Labels the first error, unless the puzzle has labeled the places its message points at itself. */
function labelFirstError(highlights: Highlight[]): Highlight[] {
  if (highlights.some((h) => h.role === "error" && h.label)) return highlights;
  const first = highlights.findIndex((h) => h.role === "error");
  return highlights.map((h, i) => (i === first ? { ...h, label: CONTRADICTION_LABEL } : h));
}

/**
 * Letters the places of the contradiction from the first letter the step shown with it leaves free,
 * in its message as well. A place of a letter naming several that the step names already is told by the step's
 * name beside the letter, and a letter naming the one place a letter of the step names is told by
 * that letter, as one place carries one label.
 */
function relabelApart(contradiction: Contradiction, shownWith: Highlight[]): Contradiction {
  const named = new Map(shownWith.flatMap((h): [string, string][] => (h.label && /^[A-Z]$/.test(h.label) ? [[placeOf(h), h.label]] : [])));
  const namesOne = (label: string) => new Set(shownWith.filter((h) => h.label === label).map(placeOf)).size === 1;
  const taken = new Set(shownWith.flatMap((h) => (h.label ? [h.label] : [])));
  const own = [...new Set(contradiction.highlights.flatMap((h) => (h.label && /^[A-Z]$/.test(h.label) ? [h.label] : [])))];
  const alsoNamed = new Map<string, string[]>();
  let highlights = contradiction.highlights;
  for (const l of own) {
    const places = highlights.filter((h) => h.label === l);
    const names = [...new Set(places.flatMap((h) => named.get(placeOf(h)) ?? []))];
    if (names.length === 0 || (places.length < 2 && !namesOne(names[0]))) continue;
    alsoNamed.set(l, names);
    highlights = highlights.map((h) => (h.label === l && named.has(placeOf(h)) ? { ...h, label: undefined } : h));
  }
  const left = new Set(highlights.flatMap((h) => (h.label ? [h.label] : [])));
  if (own.length === 0) return contradiction;
  // The letters left are given again in their order from the first free one, so that the message
  // still lists them in the order of the alphabet with none skipped.
  const renamed = new Map<string, string>();
  let code = "A".charCodeAt(0);
  for (const l of own.filter((l) => left.has(l))) {
    while (taken.has(String.fromCharCode(code))) code++;
    renamed.set(l, String.fromCharCode(code++));
  }
  const rename = (label: string) => renamed.get(label) ?? label;
  const tell = (label: string) => [...(alsoNamed.get(label) ?? []), ...(left.has(label) ? [rename(label)] : [])].join(" と ");
  const retold = (message: string) => message.replace(new RegExp(`(?<![A-Za-z])(${own.join("|")})(?![A-Za-z])`, "g"), tell);
  return {
    ...contradiction,
    message: retold(contradiction.message),
    cases: contradiction.cases?.map((c) => ({ ...c, message: retold(c.message) })),
    highlights: highlights.map((h) => (h.label ? { ...h, label: rename(h.label) } : h)),
  };
}

function placeOf(h: Highlight): string {
  return `${h.kind}:${h.index}`;
}

/**
 * How the value a step assumes further breaks, told after the step: the techniques followed from
 * it and the contradiction they reach. Its places are shown as reasons of the step, lettered apart
 * from what the step shows, as `!` marks the contradiction the whole assumption ends in.
 */
function tellRefuted(def: PuzzleDefinition<Problem>, step: Deduction, letter: string, shownWith: Highlight[]): { text: (string | TechniqueRef)[]; highlights: Highlight[] } | null {
  if (!step.refuted || !step.assumed) return null;
  const { techniqueIds } = step.refuted;
  const contradiction = relabelApart(step.refuted.contradiction, shownWith);
  const labelAt = new Map(shownWith.flatMap((h): [string, string][] => (h.label ? [[placeOf(h), h.label]] : [])));
  const taken = new Set([...shownWith, ...contradiction.highlights].flatMap((h) => (h.label ? [h.label] : [])));
  let code = "A".charCodeAt(0);
  while (taken.has(String.fromCharCode(code))) code++;
  const free = String.fromCharCode(code);
  const marksItself = contradiction.highlights.some((h) => h.label === CONTRADICTION_LABEL);
  const errors = contradiction.highlights.some((h) => h.label) ? [] : contradiction.highlights.filter((h) => h.role === "error");
  const marked = errors.find((h) => !labelAt.has(placeOf(h)));
  // A contradiction lying only where the step is already labeled is pointed at by that label.
  const mark = marksItself || marked ? free : errors.map((h) => labelAt.get(placeOf(h))).find((l) => l === letter);
  const message = replaceLabel(contradiction.message, CONTRADICTION_LABEL, () => free);
  const pointed = mark && message === contradiction.message ? `（盤面の ${mark}）` : "";
  const techniques = [...new Set(techniqueIds)].flatMap((id) => def.techniques.find((t) => t.id === id) ?? []);
  return {
    text: [
      ...(techniques.length > 0 ? [`矛盾までの ${techniqueIds.length} 手は、`, ...techniques.flatMap((t, i) => [...(i > 0 ? ["、"] : []), ...named(t)]), "で進めます。"] : []),
      `${letter} が${describe(def, step.assumed.layer, step.assumed.value)}のときの矛盾${pointed}: ${message}`,
    ],
    highlights: contradiction.highlights.map((h) => ({ ...h, role: "reason" as const, ...(h === marked || h.label === CONTRADICTION_LABEL ? { label: free } : {}) })),
  };
}

function replaceLabel(message: string, label: string, by: (label: string) => string, once = false): string {
  return message.replace(new RegExp(`(?<![A-Za-z])${label.replace(/[?!]/, "\\$&")}(?![A-Za-z])`, once ? "" : "g"), by);
}

/** Letters naming exactly the places of `places`, each alone, as they would stack on what labels those places already. */
function lettersOnlyAt(highlights: Highlight[], places: Set<string>): string[] {
  const letters = [...new Set(highlights.flatMap((h) => (h.label && /^[A-Z]$/.test(h.label) ? [h.label] : [])))];
  return letters.filter((l) => {
    const own = highlights.filter((h) => h.label === l);
    return own.length === 1 && places.has(placeOf(own[0]));
  });
}

/** Calls the assumed place by its own label where a letter would name it again, as one place carries one label. */
function nameAssumed<T extends { message: string; highlights: Highlight[] }>(told: T, assumed: Highlight[]): T {
  const letters = lettersOnlyAt(told.highlights, new Set(assumed.map(placeOf)));
  if (letters.length === 0) return told;
  return {
    ...told,
    message: letters.reduce((message, l) => replaceLabel(message, l, () => ASSUMPTION_LABEL), told.message),
    highlights: told.highlights.filter((h) => !(h.label && letters.includes(h.label))),
  };
}

/**
 * Frames the places the text does not name without their labels, as when going through the ways
 * one by one names only what each way decides.
 */
function unlabelUnnamed(highlights: Highlight[], paragraphs: string[]): Highlight[] {
  const text = paragraphs.join("");
  const named = (label: string) => new RegExp(`(?<![A-Za-z])${label.replace(/[?!]/, "\\$&")}(?![A-Za-z])`).test(text);
  return highlights.map((h) => (h.label && !named(h.label) ? { ...h, label: undefined } : h));
}

function labelAll(highlights: Highlight[], label: string): Highlight[] {
  return highlights.map((h) => ({ ...h, label }));
}

/**
 * Frames what a deduction decides, labeling it `?`. A message that tells what is decided tells
 * it of a labeled reason by that label, which the place keeps alone, as a place carries one label.
 */
function targetsOf(deduction: Deduction): Highlight[] {
  const named = new Set(deduction.tellsValue ? deduction.reasons.filter((h) => h.label).map((h) => `${h.kind}:${h.index}`) : []);
  return highlightsOfChanges(deduction.changes, "target").map((h) => (named.has(`${h.kind}:${h.index}`) ? h : { ...h, label: TARGET_LABEL }));
}

function asFocus(highlights: Highlight[]): Highlight[] {
  return highlights.map((h) => ({ ...h, role: "focus" }));
}

function pointersOf(deduction: Deduction, lookFor: string): HintPointer[] {
  if (deduction.pointers) return deduction.pointers;
  const targets = targetsOf(deduction);
  return [
    { message: lookFor, highlights: [] },
    { message: "枠で囲んだあたりがそうです。", highlights: asFocus([...deduction.reasons, ...targets]) },
  ];
}

function leadsToParagraph(def: PuzzleDefinition<Problem>, next: Deduction | undefined, steps = 1): string[] {
  const key = next?.changes.find((ch) => def.isKeyChange?.(ch));
  if (!key) return [];
  const value = describe(def, key.layer, key.value);
  return [steps <= 1 ? `これで、次に${value}が決まる場所ができます。` : `あと ${steps - 1} 手進めると、${value}が決まる場所ができます。`];
}

function named(technique: Technique<Problem>): (string | TechniqueRef)[] {
  return [`${TECHNIQUE_KIND_LABELS[technique.kind]}「`, { technique: technique.id }, "」"];
}

function techniqueOf(def: PuzzleDefinition<Problem>, deduction: Deduction): Technique<Problem> | undefined {
  return def.techniques.find((t) => t.id === deduction.techniqueId);
}

function firstStepParagraph(def: PuzzleDefinition<Problem>, first: Deduction | undefined): HintText[] {
  const technique = first && techniqueOf(def, first);
  return technique ? [["仮定するとすぐに、", ...named(technique), "が使えます。"]] : [];
}

function describe(def: PuzzleDefinition<Problem>, layer: Layer, value: number): string {
  return `「${def.describeValue(layer, value)}」`;
}

/**
 * @param level 1-based hint level.
 * @param step For hypotheses at the last level, number of replayed deductions (defaults to all).
 */
/**
 * What a deduction decides and why, with the labeled places the text refers to. When it decides
 * several values, naming them does not tell which goes where, so the text refers to the board,
 * which is then to show the deduction applied.
 */
export function explainDeduction(def: PuzzleDefinition<Problem>, deduction: Deduction): { paragraphs: string[]; highlights: Highlight[]; showsBoard: boolean } {
  const values = [...new Set(deduction.changes.map((ch) => describe(def, ch.layer, ch.value)))];
  const showsBoard = values.length > 1;
  return {
    showsBoard,
    paragraphs: [`${deduction.message}。`, ...(deduction.tellsValue ? [] : [decidedSentence(values)])],
    highlights: [...deduction.reasons, ...targetsOf(deduction)],
  };
}

function decidedSentence(values: string[]): string {
  return values.length > 1 ? `${TARGET_LABEL} は盤面に示したとおりに決まります。` : `${TARGET_LABEL} は${values[0]}に決まります。`;
}

/** The sentence telling what `?` becomes, for a step of an assumption whose message leaves `?` out, as a step there tells its message alone. */
function stepDecides(def: PuzzleDefinition<Problem>, step: Deduction): string[] {
  if (step.tellsValue || replaceLabel(step.message, TARGET_LABEL, () => "", true) !== step.message) return [];
  return [decidedSentence([...new Set(step.changes.map((ch) => describe(def, ch.layer, ch.value)))])];
}

/**
 * The step of an assumption with what it decides named by the first letter its reasons and words
 * leave free rather than `?`. `?` asks what a place becomes before the answer is told, while the
 * step is told with its answer already on the board.
 */
function letterTargets(def: PuzzleDefinition<Problem>, step: Deduction, told: { message: string; highlights: Highlight[] }): { message: string; targets: Highlight[]; letter: string } {
  const message = `${told.message}。${stepDecides(def, step).join("")}`.replace(/。$/, "");
  const targets = targetsOf(step);
  const asked = new Set(targets.filter((h) => h.label === TARGET_LABEL).map(placeOf));
  const placesOf = (l: string) => new Set(told.highlights.filter((h) => h.label === l).map(placeOf));
  // Places a reason names already, all of them and no more, keep that name, as one place carries one label.
  const same = [...new Set(told.highlights.flatMap((h) => (h.label ? [h.label] : [])))].find((l) => {
    const places = placesOf(l);
    return places.size === asked.size && [...asked].every((p) => places.has(p));
  });
  let code = "A".charCodeAt(0);
  const used = (l: string) => placesOf(l).size > 0 || replaceLabel(message, l, () => "") !== message;
  while (!same && used(String.fromCharCode(code))) code++;
  const letter = same ?? String.fromCharCode(code);
  return {
    message: replaceLabel(message, TARGET_LABEL, () => letter),
    targets: targets.map((h) => (h.label !== TARGET_LABEL ? h : same ? { ...h, label: undefined } : { ...h, label: letter })),
    letter,
  };
}

export function presentHint(
  def: PuzzleDefinition<Problem>,
  problem: Problem,
  state: BoardState,
  hint: Hint,
  level: number,
  step?: number,
): HintView {
  switch (hint.type) {
    case "solved":
      return { title: "完成しています", paragraphs: ["この盤面はすでに完成しています。おめでとうございます！"], highlights: [], techniqueIds: [] };
    case "stuck":
      return {
        title: "ヒントが見つかりません",
        paragraphs: ["現在の盤面に使える基本ルールや定石も、すぐに矛盾が見つかる仮定も見つけられませんでした。"],
        highlights: [],
        techniqueIds: [],
      };
    case "contradiction":
      return {
        title: "盤面に矛盾があります",
        paragraphs: [hint.contradiction.message, "どこかで間違えているかもしれません。元に戻して確認してみましょう。"],
        highlights: hint.contradiction.highlights,
        techniqueIds: [],
      };
    case "deduction": {
      const { deduction, technique } = hint;
      const targets = targetsOf(deduction);
      const pointers = pointersOf(deduction, technique.lookFor);
      if (level <= pointers.length) {
        const pointer = pointers[Math.max(level, 1) - 1];
        const last = level === pointers.length;
        return {
          title: pointer.title ?? (pointer.highlights.length > 0 ? "ここに注目" : "探してみましょう"),
          paragraphs: [pointer.message, ...(last && hint.followsLastMove ? ["直前の手によって、枠で囲んだところが進められるようになりました。"] : [])],
          highlights: pointer.highlights,
          techniqueIds: [],
        };
      }
      if (level === pointers.length + 1) {
        return {
          title: named(technique),
          paragraphs: [`${deduction.guide}。`],
          highlights: [...deduction.reasons, ...targets],
          techniqueIds: [technique.id],
        };
      }
      const cases = deduction.cases ?? [];
      if (cases.length > 0 && level === pointers.length + 2) {
        const shown = Math.min(step ?? cases.length, cases.length);
        const shownCase = shown > 0 ? cases[shown - 1] : undefined;
        const board = cloneState(state);
        if (shownCase) for (const ch of shownCase.changes) board[ch.layer][ch.index] = ch.value;
        const assuming = deduction.assumingCases;
        const paragraphs = shownCase
            ? [caseParagraph(shownCase, shown - 1, cases.length, !assuming)]
            : [
                assuming ??
                (cases.every((c) => c.highlights.some((h) => h.role === "error"))
                  ? cases.length === 1
                    ? "ルールに反する置き方を、盤面に置いてみましょう。"
                    : `ルールに反する置き方 ${cases.length} 通りを、順に盤面に置いてみましょう。`
                  : cases.length === 1
                    ? "置き方を盤面で確かめてみましょう。"
                    : `${cases.length} 通りの置き方を順に見てみましょう。`),
              ];
        return {
          title: assuming ? "仮に置いて確かめる" : "置き方を確かめる",
          paragraphs,
          highlights: unlabelUnnamed([...deduction.reasons, ...targets, ...(shownCase ? labelFirstError(shownCase.highlights) : [])], paragraphs),
          hypotheticalState: board,
          techniqueIds: [technique.id],
          steps: { current: shown, total: cases.length },
          stepLabel: assuming ? "次のマス" : "次の置き方",
        };
      }
      const explained = explainDeduction(def, deduction);
      const preview = cloneState(state);
      for (const ch of deduction.changes) preview[ch.layer][ch.index] = ch.value;
      return {
        title: named(technique),
        paragraphs: [...explained.paragraphs, ...leadsToParagraph(def, hint.leadsTo, hint.stepsToKey)],
        highlights: explained.highlights,
        ...(explained.showsBoard ? { hypotheticalState: preview, previewsChanges: true } : {}),
        applicable: deduction.changes,
        techniqueIds: [technique.id],
      };
    }
    case "hypothesis": {
      const { hypothesis } = hint;
      const { assumption, steps, conclusion } = hypothesis;
      const assumed = labelAll(highlightsOfChanges([assumption], "assume"), ASSUMPTION_LABEL);
      const reason = def.describeAssumption?.(problem, state, assumption) ?? null;
      if (level <= 1) {
        return {
          title: "仮定を置いてみましょう",
          paragraphs: [
            ...(hint.insteadOfTechnique ? [] : ["今の盤面では、基本ルールや定石だけで確定できる場所が見つかりません。"]),
            `${ASSUMPTION_LABEL} の印の場所を仮に決めて、その先を考えてみましょう。`,
            ...(reason ? [reason.message] : []),
          ],
          highlights: [...(reason?.highlights ?? []), ...assumed],
          techniqueIds: [],
        };
      }
      if (level === 2) {
        return {
          title: "この仮定を試してみましょう",
          paragraphs: [
            `${ASSUMPTION_LABEL} を${describe(def, assumption.layer, assumption.value)}だと仮定して、基本ルールや定石で進めてみましょう。`,
            ...firstStepParagraph(def, steps[0]),
            // Counted as the steps of the next level, which shows the contradiction after the last one.
            contradictionFoundIn(steps.length, hypothesis.contradiction),
          ],
          highlights: [...casesFrame(hypothesis.contradiction), ...assumed],
          techniqueIds: [],
        };
      }
      // A contradiction that every way something can go breaks a rule is checked way by way, as
      // further steps after the deductions.
      const cases = hypothesis.contradiction.cases ?? [];
      const total = steps.length + cases.length;
      const shown = Math.min(step ?? total, total);
      const played = Math.min(shown, steps.length);
      const board = cloneState(state);
      board[assumption.layer][assumption.index] = assumption.value;
      for (const s of steps.slice(0, played)) for (const ch of s.changes) board[ch.layer][ch.index] = ch.value;
      const caseIndex = shown - steps.length - 1;
      const shownCase = caseIndex >= 0 ? cases[caseIndex] : undefined;
      if (shownCase) for (const ch of shownCase.changes) board[ch.layer][ch.index] = ch.value;
      const last = !shownCase && played > 0 ? steps[played - 1] : undefined;
      const reached = played === steps.length;
      const finished = shown === total;
      const paragraphs: HintText[] = [`${ASSUMPTION_LABEL} を${describe(def, assumption.layer, assumption.value)}と仮定した場合の盤面です。`];
      const lastStep = last && nameAssumed({ message: last.message, highlights: last.reasons }, assumed);
      const lettered = last && lastStep && letterTargets(def, last, lastStep);
      let lastTargets = lettered?.targets ?? [];
      const refuted = last && lettered ? tellRefuted(def, last, lettered.letter, [...lastTargets, ...assumed]) : null;
      const lastReasons = [...(lastStep?.highlights ?? []), ...(refuted?.highlights ?? [])];
      const contradiction = relabelApart(nameAssumed(hypothesis.contradiction, assumed), [...lastReasons, ...lastTargets]);
      let lastMessage = lettered?.message ?? "";
      // A place the step decides that the contradiction names by a letter of its own is told by
      // that letter too, as one of what the step decides, as one place carries one label.
      if (lettered && reached && cases.length === 0) {
        const decided = lettersOnlyAt(contradiction.highlights, new Set(lastTargets.filter((h) => h.label === lettered.letter).map(placeOf)));
        if (decided.length > 0) {
          const places = new Set(contradiction.highlights.filter((h) => h.label && decided.includes(h.label)).map(placeOf));
          lastTargets = lastTargets.map((h) => (places.has(placeOf(h)) ? { ...h, label: undefined } : h));
          const names = [...(lastTargets.some((h) => h.label === lettered.letter) ? [lettered.letter] : []), ...decided];
          lastMessage = replaceLabel(lastMessage, lettered.letter, () => names.join(" と "), true);
        }
      }
      const lastTechnique = last && techniqueOf(def, last);
      if (last) paragraphs.push([`${played} 手目`, ...(lastTechnique ? ["（", ...named(lastTechnique), "）"] : []), `: ${lastMessage}。`, ...(refuted?.text ?? [])]);
      const marked = marksError(contradiction.highlights);
      if (reached && (cases.length === 0 || shownCase)) paragraphs.push(`矛盾${marked && !shownCase ? `（盤面の ${CONTRADICTION_LABEL}）` : ""}: ${contradiction.message}`);
      // Ways of placing something are numbered, while cases that each tell their own value are not.
      const ways = hypothesis.contradiction.casesAre !== undefined;
      if (shownCase) paragraphs.push(caseParagraph(contradiction.cases![caseIndex], caseIndex, cases.length, ways));
      if (finished) paragraphs.push(`したがって、${ASSUMPTION_LABEL} は${describe(def, conclusion[0].layer, conclusion[0].value)}に決まります。`);
      const contradictionHighlights = shownCase
        ? [...contradiction.highlights.map((h) => ({ ...h, role: "focus" as const })), ...labelFirstError(shownCase.highlights)]
        : reached && cases.length === 0
          ? labelFirstError(contradiction.highlights)
          : [];
      return {
        title: "仮定から矛盾を導く",
        paragraphs,
        highlights: [...lastReasons, ...lastTargets, ...assumed, ...contradictionHighlights],
        hypotheticalState: board,
        applicable: finished ? conclusion : undefined,
        techniqueIds: [...new Set(steps.slice(0, played).flatMap((s) => [s.techniqueId, ...(s.refuted?.techniqueIds ?? [])]))],
        steps: { current: shown, total },
        stepLabel: shown < steps.length ? "次の手" : ways ? "次の置き方" : "次の場合",
      };
    }
  }
}
