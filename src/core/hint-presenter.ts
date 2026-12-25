import { highlightsOfChanges, othersFail, type Hint } from "./engine.ts";
import { withEvidentMarks } from "./evident-marks.ts";
import { TECHNIQUE_KIND_LABELS, cloneState, type BoardState, type Change, type Contradiction, type ContradictionCase, type Deduction, type Highlight, type HintPointer, type Layer, type Problem, type PuzzleDefinition, type SlideStop, type Technique } from "./types.ts";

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
  /**
   * Step navigation for hypothesis replay, with how far it is told in the steps the hint announces,
   * and within a step gone through by cases, what the step does and which case is shown.
   */
  steps?: { current: number; total: number; caption?: string; within?: { lead: HintText; caption: string } };
  /** How many paragraphs stay the same over the steps, shown above where the steps are counted. */
  lead?: number;
  /** What the next step shows, for the button going on. */
  stepLabel?: string;
  /**
   * A copy of a shape to draw moved over the board, for a step of a slide: the cells of the
   * shape, the stop it is moved to, none before it is moved, and the steps at which the slide
   * opens and makes its last stop, to play it through. The two are one step for a slide of one
   * stop, which is shown laid there with nothing to play.
   */
  slide?: { shape: number[]; stop?: SlideStop; opens: number; ends: number };
}

/** How many levels a hint has. Each level reveals more of the answer. */
export function hintLevels(hint: Hint): number {
  switch (hint.type) {
    case "deduction":
      return pointersOf(hint.deduction, hint.technique.lookFor).length + (casesOf(hint.deduction).length + slideViews(hint.deduction).length > 0 ? 3 : 2);
    case "hypothesis":
      return 3;
    default:
      return 1;
  }
}

/**
 * What the slides of a deduction show one at a time: each slide before its shape is moved, then
 * at each of its stops. A slide of one stop is shown at that stop alone, as a picture: with
 * nowhere to move on to, showing the shape unmoved first would be a step for nothing.
 */
function slideViews(deduction: Deduction): { slide: number; stop: number }[] {
  return (deduction.slides ?? []).flatMap((slide, k) => [...(slide.stops.length > 1 ? [{ slide: k, stop: -1 }] : []), ...slide.stops.map((_, stop) => ({ slide: k, stop }))]);
}

/** The cases a hint goes through one at a time: the ways ruled out, or the cases a reason is checked by. */
function casesOf(told: Deduction | Contradiction): ContradictionCase[] {
  return told.cases?.length ? told.cases : (told.reasonCases ?? []);
}

function contradictionFoundIn(steps: number, contradiction: Contradiction): string {
  const cases = casesOf(contradiction).length;
  if (cases > 0 && contradiction.casesAre) {
    const count = cases === 1 ? "1 通りだけ" : `${cases} 通り`;
    return `${steps > 0 ? `${steps} 手ほど進めると` : "そう仮定すると"}、${contradiction.casesAre}方法は ${count}になります。${cases === 1 ? "その置き方" : "それぞれ"}を確かめると矛盾が見つかるはずです。`;
  }
  if (cases > 0 && !contradiction.cases?.length) return `${steps > 0 ? `${steps} 手ほど進めて、` : ""}最後にケースに分けて確かめると矛盾が見つかるはずです。`;
  if (cases > 0) return `${steps > 0 ? `${steps} 手ほど進めて、` : ""}${cases === 1 ? "残る 1 通りの置き方を確かめる" : `${cases} 通りのケースを順に確かめる`}と矛盾が見つかるはずです。`;
  return steps > 0 ? `${steps} 手ほど進めると矛盾が見つかるはずです。` : "すぐに矛盾が見つかるはずです。";
}

/** The places the ways a level announces are of, framed with no label, as its text calls them by the frame. */
function casesFrame(contradiction: Contradiction): Highlight[] {
  return contradiction.cases?.length && contradiction.casesAre ? contradiction.highlights.map((h) => ({ ...h, role: "focus" as const, label: undefined })) : [];
}

/** How many steps the level goes through, one at a time. */
export function hintSteps(hint: Hint, level: number): number {
  if (hint.type === "hypothesis") {
    const { steps, contradiction } = hint.hypothesis;
    return level === hintLevels(hint) ? stepViews(steps).length - 1 + contradictionViews(contradiction, steps.at(-1)).length : 0;
  }
  if (hint.type === "deduction" && level === hintLevels(hint) - 1) {
    // The slides follow the cases; with none, the first view of the first slide is where the level opens.
    const [cases, slides] = [casesOf(hint.deduction).length, slideViews(hint.deduction).length];
    return cases > 0 ? cases + slides : Math.max(slides - 1, 0);
  }
  return 0;
}

/**
 * What an assumption shows one at a time before its contradiction, from the board assumed: per
 * step what introduces the cases its reason is checked by and those cases, on the board before
 * it, then the step itself.
 */
export function stepViews(steps: Deduction[]): { played: number; reasonCase?: number; intro?: true }[] {
  return [
    { played: 0 },
    ...steps.flatMap((step, k) => [
      ...(step.reasonCases?.length && step.reasonCasesIntro !== undefined ? [{ played: k, intro: true as const }] : []),
      ...(step.reasonCases ?? []).map((_, i) => ({ played: k, reasonCase: i })),
      { played: k + 1 },
    ]),
  ];
}

/**
 * What an assumption shows one at a time after its last step: the ways or cases its
 * contradiction is checked by, by their numbers, and for cases that are introduced, what
 * introduces them before and the contradiction they add up to after. A contradiction is told
 * after the last step, not with it, where both fill cells, as the fills of the two over the same
 * cells would read as one, and where the letters of the two cannot name what they share.
 */
function contradictionViews(contradiction: Contradiction, last: Deduction | undefined): (number | "intro" | "told")[] {
  const cases = casesOf(contradiction).map((_, i) => i);
  if (cases.length === 0) {
    const shown = last ? [...last.reasons, ...(last.fills ?? [])] : [];
    return (fills(shown) && fills(contradiction.highlights)) || lettersCross(contradiction.highlights, shown) ? ["told"] : [];
  }
  return !contradiction.cases?.length && contradiction.reasonCasesIntro !== undefined ? ["intro", ...cases, "told"] : cases;
}

/** Whether a letter naming several places shares some of them with a letter of `shown` that names others as well, so that neither can tell them for the other. */
function lettersCross(highlights: Highlight[], shown: Highlight[]): boolean {
  const lettered = (all: Highlight[]) => [...new Set(all.flatMap((h) => (h.label && /^[A-Z]$/.test(h.label) ? [h.label] : [])))].map((label) => all.filter((h) => h.label === label));
  const elementsOf = (places: Highlight[]) => places.flatMap((h) => [h.index, ...(h.rest ?? [])].map((index) => placeOf({ ...h, index })));
  const others = lettered(shown).map(elementsOf);
  return lettered(highlights).some((places) => {
    const own = new Set(elementsOf(places));
    return places.length > 1 && others.some((other) => other.some((element) => own.has(element)) && !other.every((element) => own.has(element)));
  });
}

function fills(highlights: Highlight[]): boolean {
  return withoutFills(highlights).length < highlights.length;
}

/** The cases after what introduces them and what they do, to letter them together in the order they are read, and back. */
function withIntro(cases: ContradictionCase[] | undefined, intro: string | undefined, lead: string | undefined): ContradictionCase[] | undefined {
  const told = [intro, lead].flatMap((message) => (message === undefined ? [] : [{ changes: [], message, highlights: [] }]));
  return told.length === 0 ? cases : [...told, ...(cases ?? [])];
}

function withoutIntro(cases: ContradictionCase[], intro: string | undefined, lead: string | undefined): { intro?: string; lead?: string; cases: ContradictionCase[] } {
  const rest = [...cases];
  return { ...(intro === undefined ? {} : { intro: rest.shift()!.message }), ...(lead === undefined ? {} : { lead: rest.shift()!.message }), cases: rest };
}

function reasonCaseParagraph(c: ContradictionCase, index: number, count: number): string {
  return `ケース ${index + 1}/${count}: ${c.message}。`;
}

/** The places among the fills of a deduction that its message names, which are lettered with its reasons. */
function letteredFills(fills: Highlight[] | undefined): Highlight[] {
  return (fills ?? []).filter((h) => h.label);
}

function withoutFills(highlights: Highlight[]): Highlight[] {
  return highlights.filter((h) => h.role !== "shape" && h.role !== "room" && h.role !== "way");
}

/** The highlights without the labeled ones the text does not name. */
function withoutUnnamed(highlights: Highlight[], paragraphs: HintText[]): Highlight[] {
  const text = paragraphs.map((p) => (typeof p === "string" ? p : p.filter((part) => typeof part === "string").join(""))).join("");
  const named = (label: string) => new RegExp(`(?<![A-Za-z])${label.replace(/[?!]/, "\\$&")}(?![A-Za-z])`).test(text);
  return highlights.filter((h) => !h.label || named(h.label));
}

/** The highlights the text names, without the fills, as a case shows its own. */
function shownWithCase(highlights: Highlight[], paragraphs: HintText[]): Highlight[] {
  return withoutUnnamed(withoutFills(highlights), paragraphs);
}

/**
 * What is told once the cases of a reason have been gone through: what they lead to in place of
 * the whole message, where the puzzle tells it.
 */
function afterCases<T extends { message: string; afterCases?: string; reasonCases?: ContradictionCase[] }>(told: T): T {
  return told.reasonCases?.length && told.afterCases !== undefined ? { ...told, message: told.afterCases } : told;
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

function caseParagraph(c: ContradictionCase, index: number, count: number, numbered = true, noun = "置き方"): string {
  const mark = marksError(c.highlights) ? `（盤面の ${CONTRADICTION_LABEL}）` : "";
  return count === 1 || !numbered ? `${c.message}${mark}。` : `${noun} ${index + 1}${mark}: ${c.message}。`;
}

/** Labels the first error, unless the puzzle has labeled the places its message points at itself. */
function labelFirstError(highlights: Highlight[]): Highlight[] {
  if (highlights.some((h) => h.role === "error" && h.label)) return highlights;
  const first = highlights.findIndex((h) => h.role === "error");
  return highlights.map((h, i) => (i === first ? { ...h, label: CONTRADICTION_LABEL } : h));
}

/**
 * Letters the places of the contradiction from the first letter the step shown with it leaves free,
 * in its message as well. A place of a letter naming several that the step or the assumption names already is told by that
 * name beside the letter, and a letter naming the one place a letter of the step names is told by
 * that letter, as one place carries one label. The names a letter comes to are told as one beside
 * other letters, as 「A・B と C」, but for places apart of which the message has one chosen, which
 * join that list: 「A、B、C のどれか」.
 */
function relabelApart(problem: Problem, contradiction: Contradiction, shownWith: Highlight[]): Contradiction {
  const named = new Map(shownWith.flatMap((h): [string, string][] => (h.label && (/^[A-Z]$/.test(h.label) || h.label === ASSUMPTION_LABEL) ? [[placeOf(h), h.label]] : [])));
  const namesOne = (label: string) => new Set(shownWith.filter((h) => h.label === label).map(placeOf)).size === 1;
  const taken = new Set(shownWith.flatMap((h) => (h.label ? [h.label] : [])));
  const own = [...new Set(contradiction.highlights.flatMap((h) => (h.label && /^[A-Z]$/.test(h.label) ? [h.label] : [])))].sort();
  const alsoNamed = new Map<string, string[]>();
  let highlights = letteredOffAssumed(contradiction.highlights, shownWith);
  for (const l of own) {
    const places = highlights.filter((h) => h.label === l);
    // The assumed place is a cell, which names no block lettered on it that holds more cells.
    const names = [...new Set(places.flatMap((h) => named.get(placeOf(h)) ?? []))].filter((name) => name !== ASSUMPTION_LABEL || places.every((h) => !h.rest?.length)).sort(byLetter);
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
  const namesOf = (label: string) => [...(alsoNamed.get(label) ?? []), ...(left.has(label) || !alsoNamed.has(label) ? [rename(label)] : [])];
  const tell = (label: string) => (own.length > 1 ? namesOf(label).join("・") : listedLabels(namesOf(label)));
  const inOnePiece = (label: string) => {
    const places = contradiction.highlights.filter((h) => h.label === label);
    return places.every((h) => h.kind === "cell") && cellGroups(problem, places.flatMap((h) => [h.index, ...(h.rest ?? [])])).length === 1;
  };
  const retold = (message: string) =>
    message.replace(LETTER_OR_CHOICE, (told, choice?: string) => {
      const letters = choice?.match(LETTER) ?? [];
      const names = letters.flatMap((l) => (namesOf(l).length < 2 || inOnePiece(l) ? [tell(l)] : namesOf(l)));
      return names.length === letters.length ? told.replace(LETTER, tell) : `${listedLabels(names)} のど${names.length > 2 ? "れ" : "ちら"}`;
    });
  return {
    ...contradiction,
    message: retold(contradiction.message),
    cases: contradiction.cases?.map((c) => ({ ...c, message: retold(c.message) })),
    reasonCases: contradiction.reasonCases?.map((c) => ({ ...c, message: retold(c.message) })),
    highlights: highlights.map((h) => (h.label ? { ...h, label: rename(h.label) } : h)),
  };
}

/** The assumed place first, then the letters as in the alphabet. */
function byLetter(a: string, b: string): number {
  return Number(b === ASSUMPTION_LABEL) - Number(a === ASSUMPTION_LABEL) || a.localeCompare(b);
}

/**
 * The highlights with the letter of a place of several elements that is drawn on the assumed one
 * moved to another of them, the first carrying no label that names it alone, as the letter
 * would read as naming the assumed element.
 */
function letteredOffAssumed(highlights: Highlight[], shownWith: Highlight[]): Highlight[] {
  const assumed = new Set(shownWith.filter((h) => h.label === ASSUMPTION_LABEL).map(placeOf));
  const alone = new Set(shownWith.filter((h) => h.label && shownWith.filter((o) => o.label === h.label).length === 1).map(placeOf));
  let moved = highlights;
  for (const from of highlights) {
    if (!from.label || !from.rest?.length || !assumed.has(placeOf(from))) continue;
    const others = from.rest.flatMap((index) => moved.find((h) => h.kind === from.kind && h.index === index && h.role === from.role && !h.label) ?? []);
    const to = others.find((h) => !alone.has(placeOf(h)));
    if (!to) continue;
    const rest = [from.index, ...from.rest.filter((index) => index !== to.index)];
    moved = moved.map((h) => (h === from ? { ...h, label: undefined, rest: undefined } : h === to ? { ...h, label: from.label, rest } : h));
  }
  return moved;
}

const LETTER = /(?<![A-Za-z])[A-Z](?![A-Za-z0-9])/g;

/** A letter, or letters the text has one chosen of. */
const LETTER_OR_CHOICE = /(?<![A-Za-z])(?:([A-Z](?:(?:、| と )[A-Z])*) のど(?:れ|ちら)|[A-Z](?![A-Za-z]))/g;

const LETTERS_LISTED = /(?<![A-Za-z])[A-Z](?:、[A-Z])*(?:、| と )[A-Z](?![A-Za-z])/g;

/**
 * The letters given again from A in the order a player reading the texts one after another first
 * meets them, so that a sentence names its places in the order of the alphabet: how a text and
 * the highlights of those texts read with the letters so given. With `listsSorted`, for texts
 * that list letters in no order of their own, as 「B、C と D のどれか」, a list is told in the
 * order of the alphabet too, where a letter met before the list would come after a new one.
 */
export function lettersAsRead(
  texts: string[],
  drawn: Highlight[],
  listsSorted = false,
): { retell: (text: string) => string; relabel: (highlights: Highlight[]) => Highlight[]; rename: (label: string) => string } {
  const letters = new Set(drawn.flatMap((h) => (h.label && /^[A-Z]$/.test(h.label) ? [h.label] : [])));
  const met = [...new Set(texts.flatMap((text) => text.match(LETTER) ?? []))].filter((l) => letters.has(l));
  const renamed = new Map([...met, ...[...letters].filter((l) => !met.includes(l)).sort()].map((l, i) => [l, String.fromCharCode("A".charCodeAt(0) + i)]));
  const rename = (label: string) => renamed.get(label) ?? label;
  return {
    rename,
    retell: (text) => {
      const renamed = text.replace(LETTER, rename);
      if (!listsSorted) return renamed;
      return renamed.replace(LETTERS_LISTED, (list) => {
        const sorted = (list.match(LETTER) ?? []).sort();
        return list.replace(LETTER, () => sorted.shift()!);
      });
    },
    relabel: (highlights) => highlights.map((h) => (h.label && renamed.has(h.label) ? { ...h, label: rename(h.label) } : h)),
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
function tellRefuted(def: PuzzleDefinition<Problem>, problem: Problem, step: Deduction, letter: string, shownWith: Highlight[]): { text: (string | TechniqueRef)[]; highlights: Highlight[] } | null {
  if (!step.refuted || !step.assumed) return null;
  const { techniqueIds } = step.refuted;
  const contradiction = relabelApart(problem, step.refuted.contradiction, shownWith);
  const labelAt = new Map(shownWith.flatMap((h): [string, string][] => (h.label ? [[placeOf(h), h.label]] : [])));
  const taken = new Set([...shownWith, ...contradiction.highlights].flatMap((h) => (h.label ? [h.label] : [])));
  let code = "A".charCodeAt(0);
  while (taken.has(String.fromCharCode(code))) code++;
  const free = String.fromCharCode(code);
  const marksItself = contradiction.highlights.filter((h) => h.label === CONTRADICTION_LABEL);
  const markedAlready = marksItself.length === 1 && !marksItself[0].rest?.length ? labelAt.get(placeOf(marksItself[0])) : undefined;
  const itself = markedAlready !== undefined && shownWith.filter((h) => h.label === markedAlready).length === 1 ? markedAlready : free;
  const errors = contradiction.highlights.some((h) => h.label) ? [] : contradiction.highlights.filter((h) => h.role === "error");
  const marked = errors.find((h) => !labelAt.has(placeOf(h)));
  // A contradiction lying only where the step is already labeled is pointed at by that label.
  const mark = marksItself.length > 0 || marked ? free : errors.map((h) => labelAt.get(placeOf(h))).find((l) => l === letter);
  const message = replaceLabel(contradiction.message, CONTRADICTION_LABEL, () => itself);
  const pointed = mark && message === contradiction.message ? `（盤面の ${mark}）` : "";
  const techniques = [...new Set(techniqueIds)].flatMap((id) => def.techniques.find((t) => t.id === id) ?? []);
  return {
    text: [
      ...(techniques.length > 0 ? [`矛盾までの ${techniqueIds.length} 手は、`, ...techniques.flatMap((t, i) => [...(i > 0 ? ["、"] : []), ...named(t)]), "で進めます。"] : []),
      `${letter} が${describe(def, step.assumed.layer, step.assumed.value)}のときの矛盾${pointed}: ${message}`,
    ],
    highlights: contradiction.highlights.map((h) => ({ ...h, role: "reason" as const, ...(h === marked ? { label: free } : h.label === CONTRADICTION_LABEL ? { label: itself === free ? free : undefined } : {}) })),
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
    return own.length === 1 && !own[0].rest?.length && places.has(placeOf(own[0]));
  });
}

/** Calls the assumed place by its own label where a letter would name it again, as one place carries one label. */
function nameAssumed<T extends { message: string; highlights: Highlight[]; reasonCases?: ContradictionCase[] }>(told: T, assumed: Highlight[]): T {
  const places = new Set(assumed.map(placeOf));
  const letters = lettersOnlyAt(told.highlights, places);
  const retold = (message: string, named: string[]) => named.reduce((text, l) => replaceLabel(text, l, () => ASSUMPTION_LABEL), message);
  const kept = (highlights: Highlight[], named: string[]) => highlights.filter((h) => !(h.label && named.includes(h.label)));
  // A case names places of its own beside those of what it is a case of.
  const reasonCases = told.reasonCases?.map((c) => {
    const named = [...letters, ...lettersOnlyAt(c.highlights, places)];
    return named.length > 0 ? { ...c, message: retold(c.message, named), highlights: kept(c.highlights, named) } : c;
  });
  if (letters.length === 0 && !reasonCases?.some((c, i) => c !== told.reasonCases![i])) return told;
  return { ...told, message: retold(told.message, letters), highlights: kept(told.highlights, letters), ...(reasonCases ? { reasonCases } : {}) };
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
 * Where it tells of `?` as well, only what is decided whole and alike is told by its label: the
 * other places of a room it names are the `?`.
 */
function targetsOf(deduction: Deduction): Highlight[] {
  const targets = highlightsOfChanges(deduction.changes, "target");
  const values = new Map(targets.map((h, i) => [placeOf(h), deduction.changes[i].value]));
  const labeled = deduction.tellsValue ? deduction.reasons.filter((h) => h.label) : [];
  const alike = (label: string | undefined) => {
    const own = labeled.filter((h) => h.label === label).map((h) => values.get(placeOf(h)));
    return own[0] !== undefined && own.every((value) => value === own[0]);
  };
  const tellsTarget = replaceLabel(deduction.message, TARGET_LABEL, () => "") !== deduction.message;
  const named = new Set(labeled.filter((h) => !tellsTarget || alike(h.label)).map(placeOf));
  return targets.map((h) => (named.has(placeOf(h)) ? h : { ...h, label: TARGET_LABEL }));
}

/** The step told without `?` where it makes changes only at places its reasons name. */
function withoutTarget(step: Deduction): Deduction {
  return step.messageOfReasons === undefined || targetsOf(step).some((h) => h.label === TARGET_LABEL) ? step : { ...step, message: step.messageOfReasons };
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
    highlights: [...(deduction.fills ?? []), ...deduction.reasons, ...targetsOf(deduction)],
  };
}

function decidedSentence(values: string[]): string {
  return values.length > 1 ? `${TARGET_LABEL} は盤面に示したとおりに決まります。` : `${TARGET_LABEL} は${values[0]}に決まります。`;
}

/**
 * The sentence telling what `?` becomes, for a step of an assumption whose message leaves `?` out, as a step there tells its message alone,
 * or for one told by what its cases lead to, which is what `?` becomes.
 */
function stepDecides(def: PuzzleDefinition<Problem>, step: Deduction, message: string, concludes: boolean): string[] {
  if (step.tellsValue || (!concludes && replaceLabel(message, TARGET_LABEL, () => "", true) !== message)) return [];
  return [decidedSentence([...new Set(step.changes.map((ch) => describe(def, ch.layer, ch.value)))])];
}

/** The cells in groups of cells side by side, each from its first cell, in the order of their first cells. */
function cellGroups(problem: Problem, cells: number[]): number[][] {
  const left = new Set(cells);
  const groups: number[][] = [];
  for (const start of [...cells].sort((a, b) => a - b)) {
    if (!left.delete(start)) continue;
    const group = [start];
    for (let i = 0; i < group.length; i++) {
      for (const n of problem.grid.cellNeighbors[group[i]]) if (left.delete(n)) group.push(n);
    }
    groups.push(group);
  }
  return groups;
}

/** Labels in a row, as 「C と D」 and 「C、D、E」. */
function listedLabels(labels: string[]): string {
  return labels.length === 2 ? labels.join(" と ") : labels.join("、");
}

/**
 * The step of an assumption with what it decides named by a letter rather than `?`, the first its
 * reasons, cases and words leave free. `?` asks what a place becomes before the answer is told,
 * while the step is told with its answer already on the board. Cells decided apart from each other
 * that only the sentence telling what they become names are lettered group by group, as a letter
 * drawn in two places reads as two places of one name.
 */
function letterTargets(
  def: PuzzleDefinition<Problem>,
  problem: Problem,
  step: Deduction,
  told: { message: string; highlights: Highlight[]; reasonCases?: ContradictionCase[] },
  concludes: boolean,
): { message: string; targets: Highlight[]; letters: string[] } {
  const decides = stepDecides(def, step, told.message, concludes).join("");
  const message = `${told.message}。${decides}`.replace(/。$/, "");
  const targets = targetsOf(step);
  const asked = new Set(targets.filter((h) => h.label === TARGET_LABEL).map(placeOf));
  const placesOf = (l: string) => new Set(told.highlights.filter((h) => h.label === l).map(placeOf));
  // Places a reason names already, all of them and no more, keep that name, as one place carries one label.
  const same = [...new Set(told.highlights.flatMap((h) => (h.label ? [h.label] : [])))].find((l) => {
    const places = placesOf(l);
    return places.size === asked.size && [...asked].every((p) => places.has(p));
  });
  let code = "A".charCodeAt(0);
  const inCases = new Set((told.reasonCases ?? []).flatMap((c) => c.highlights.flatMap((h) => (h.label ? [h.label] : []))));
  const used = (l: string) => placesOf(l).size > 0 || inCases.has(l) || replaceLabel(message, l, () => "") !== message;
  const free = () => {
    while (used(String.fromCharCode(code))) code++;
    return String.fromCharCode(code++);
  };
  const cells = targets.filter((h) => h.label === TARGET_LABEL && h.kind === "cell").map((h) => h.index);
  const apart = !same && decides !== "" && cells.length === asked.size && replaceLabel(told.message, TARGET_LABEL, () => "") === told.message;
  const groups = apart && cells.length > 1 ? cellGroups(problem, cells) : [];
  const letters = same ? [same] : groups.length > 1 ? groups.map(free) : [free()];
  const letterOf = new Map(groups.flatMap((group, i) => group.map((cell): [number, string] => [cell, letters[i] ?? letters[0]])));
  return {
    message: replaceLabel(message, TARGET_LABEL, () => listedLabels(letters)),
    targets: targets.map((h) => (h.label !== TARGET_LABEL ? h : same ? { ...h, label: undefined } : { ...h, label: letterOf.get(h.index) ?? letters[0] })),
    letters,
  };
}

/**
 * @param level 1-based hint level.
 * @param step The view shown of a level going through several, from 0 (defaults to the last).
 */
export function presentHint(
  def: PuzzleDefinition<Problem>,
  problem: Problem,
  state: BoardState,
  hint: Hint,
  level: number,
  step?: number,
  lastMove?: readonly Change[],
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
      const reasonCases = deduction.cases?.length ? [] : (deduction.reasonCases ?? []);
      const checked = level === pointers.length + 2 && level < hintLevels(hint);
      const total = hintSteps(hint, level);
      const slides = slideViews(deduction);
      const counted = casesOf(deduction).length;
      // The step of the first view of the slides: right after the cases, or where the level opens.
      const opening = counted > 0 ? counted + 1 : 0;
      if (checked && slides.length > 0 && Math.min(step ?? total, total) >= opening) {
        const shown = Math.min(step ?? total, total);
        const { slide: k, stop } = slides[shown - opening];
        const slide = deduction.slides![k];
        const opens = opening + slides.findIndex((view) => view.slide === k);
        const paragraphs = [slide.message];
        const count = slide.stops.length;
        return {
          title: count > 1 ? "ずらして重ねる" : "重ねて確かめる",
          paragraphs,
          highlights: [
            ...slide.room.map((index): Highlight => ({ kind: "cell", index, role: "room" })),
            ...slide.shape.map((index): Highlight => ({ kind: "cell", index, role: "shape" })),
            ...shownWithCase([...deduction.reasons, ...letteredFills(deduction.fills), ...targets], paragraphs),
          ],
          techniqueIds: [technique.id],
          steps: { current: shown, total, caption: stop < 0 ? `重ね方 ${count} 通り` : count > 1 ? `重ね方 ${stop + 1} / ${count}` : "重ね方 1 通り" },
          stepLabel: slides[shown - opening + 1]?.slide === k ? "次の重ね方" : "次へ",
          slide: { shape: slide.shape, ...(stop < 0 ? {} : { stop: slide.stops[stop] }), opens, ends: opens + (count > 1 ? count : 0) },
        };
      }
      if (reasonCases.length > 0 && checked) {
        const shown = Math.min(step ?? reasonCases.length, reasonCases.length);
        const shownCase = shown > 0 ? reasonCases[shown - 1] : undefined;
        const board = cloneState(state);
        if (shownCase) for (const ch of shownCase.changes) board[ch.layer][ch.index] = ch.value;
        const introduced = deduction.reasonCasesIntro !== undefined ? `${deduction.reasonCasesIntro}。` : reasonCases.length === 1 ? "盤面に置いて確かめてみましょう。" : `${reasonCases.length} 通りのケースに分けて、順に盤面で確かめてみましょう。`;
        const paragraphs = [shownCase ? reasonCaseParagraph(shownCase, shown - 1, reasonCases.length) : introduced];
        return {
          title: "ケースに分けて確かめる",
          paragraphs,
          highlights: shownCase
            ? [...shownWithCase([...deduction.reasons, ...letteredFills(deduction.fills), ...targets], paragraphs), ...shownCase.highlights]
            : [...unlabelUnnamed(withoutFills([...deduction.reasons, ...targets]), paragraphs), ...withoutUnnamed(letteredFills(deduction.fills), paragraphs)],
          hypotheticalState: board,
          techniqueIds: [technique.id],
          steps: { current: shown, total, caption: `${shown} / ${reasonCases.length}` },
          stepLabel: shown < reasonCases.length ? "次のケース" : "次へ",
        };
      }
      const cases = deduction.cases ?? [];
      if (cases.length > 0 && checked) {
        const shown = Math.min(step ?? cases.length, cases.length);
        const shownCase = shown > 0 ? cases[shown - 1] : undefined;
        const board = cloneState(state);
        if (shownCase) for (const ch of shownCase.changes) board[ch.layer][ch.index] = ch.value;
        const assuming = deduction.assumingCases;
        const noun = deduction.waysNoun ?? "置き方";
        const put = deduction.waysNoun ? "盤面で確かめて" : "盤面に置いて";
        const paragraphs = shownCase
            ? [caseParagraph(shownCase, shown - 1, cases.length, !assuming, noun)]
            : [
                assuming ??
                (cases.every((c) => c.highlights.some((h) => h.role === "error"))
                  ? cases.length === 1
                    ? `ルールに反する${noun}を、${put}みましょう。`
                    : `ルールに反する${noun} ${cases.length} 通りを、順に${put}みましょう。`
                  : cases.length === 1
                    ? `${noun}を盤面で確かめてみましょう。`
                    : `${cases.length} 通りの${noun}を順に見てみましょう。`),
              ];
        return {
          title: assuming ? "仮に置いて確かめる" : `${noun}を確かめる`,
          paragraphs,
          highlights: unlabelUnnamed([...deduction.reasons, ...targets, ...(shownCase ? labelFirstError(shownCase.highlights) : [])], paragraphs),
          hypotheticalState: board,
          techniqueIds: [technique.id],
          steps: { current: shown, total, caption: `${shown} / ${cases.length}` },
          stepLabel: shown === cases.length ? "次へ" : assuming ? "次のマス" : `次の${noun}`,
        };
      }
      const concluded = reasonCases.length > 0 ? afterCases(deduction) : deduction;
      const explained = explainDeduction(def, concluded);
      const preview = cloneState(state);
      for (const ch of deduction.changes) preview[ch.layer][ch.index] = ch.value;
      return {
        title: named(technique),
        paragraphs: explained.paragraphs,
        highlights: concluded === deduction ? explained.highlights : withoutUnnamed(explained.highlights, explained.paragraphs),
        ...(explained.showsBoard ? { hypotheticalState: preview, previewsChanges: true } : {}),
        applicable: deduction.changes,
        techniqueIds: [technique.id],
      };
    }
    case "hypothesis": {
      const { hypothesis } = hint;
      const { assumption, others, steps, conclusion } = hypothesis;
      const assumed = labelAll(highlightsOfChanges([assumption], "assume"), ASSUMPTION_LABEL);
      const reason = def.describeAssumption?.(problem, withEvidentMarks(def, problem, state), assumption, lastMove) ?? null;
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
      const cases = casesOf(hypothesis.contradiction);
      const views = stepViews(steps);
      const after = contradictionViews(hypothesis.contradiction, steps.at(-1));
      const apart = cases.length === 0 && after.length > 0;
      const total = views.length - 1 + after.length;
      const shown = Math.min(step ?? total, total);
      const { played, reasonCase, intro } = views[Math.min(shown, views.length - 1)];
      const board = cloneState(state);
      board[assumption.layer][assumption.index] = assumption.value;
      for (const s of steps.slice(0, played)) for (const ch of s.changes) board[ch.layer][ch.index] = ch.value;
      const afterSteps = shown >= views.length ? after[shown - views.length] : undefined;
      const caseIndex = typeof afterSteps === "number" ? afterSteps : -1;
      const shownCase = caseIndex >= 0 ? cases[caseIndex] : undefined;
      if (shownCase) for (const ch of shownCase.changes) board[ch.layer][ch.index] = ch.value;
      const reached = shown >= views.length - 1;
      const finished = shown === total;
      const paragraphs: HintText[] = [`${ASSUMPTION_LABEL} を${describe(def, assumption.layer, assumption.value)}と仮定した場合の盤面です。`];
      const ways = hypothesis.contradiction.casesAre !== undefined;
      const next = after[shown - views.length + 1];
      const stepLabel = shown < views.length - 1 ? (views[shown + 1].reasonCase !== undefined ? "次のケース" : "次の手") : typeof next !== "number" ? "次へ" : ways ? "次の置き方" : "次のケース";
      const caption = (hand: number) => `${hand} / ${steps.length} 手`;
      const byCases = (count: number) => `${count} つのケースに分けて確かめます。`;
      const techniqueLed = (s: Deduction, number: number): (string | TechniqueRef)[] => {
        const technique = techniqueOf(def, s);
        return [`${number} 手目`, ...(technique ? ["（", ...named(technique), "）"] : [])];
      };
      // The letters go by the order the step is read in: what introduces its cases, the cases, then its message.
      const lettering = (step: Deduction) => {
        const s = withoutTarget(step);
        const concluded = afterCases(s);
        const named = nameAssumed({ message: concluded.message, highlights: [...s.reasons, ...letteredFills(s.fills)], reasonCases: withIntro(s.reasonCases, s.reasonCasesIntro, s.reasonCasesLead) }, assumed);
        const { message, targets, letters } = letterTargets(def, problem, s, named, concluded !== s);
        const read = (named.reasonCases ?? []).map((c) => ({ ...c, message: replaceLabel(c.message, TARGET_LABEL, () => listedLabels(letters)) }));
        const { retell, relabel, rename } = lettersAsRead([...read.map((c) => c.message), message], [...named.highlights, ...targets, ...read.flatMap((c) => c.highlights)]);
        const retold = withoutIntro(read.map((c) => ({ ...c, message: retell(c.message), highlights: relabel(c.highlights) })), s.reasonCasesIntro, s.reasonCasesLead);
        const reasons = relabel(named.highlights);
        return {
          told: { highlights: reasons, reasonCases: retold.cases, intro: retold.intro, lead: retold.lead },
          lettered: { message: retell(message), targets: relabel(targets), letters: letters.map(rename), reasons: [...(s.fills ?? []).filter((h) => !h.label), ...(concluded === s ? reasons : withoutUnnamed(reasons, [retell(message)]))] },
        };
      };
      if (reasonCase !== undefined || intro) {
        const checked = steps[played];
        const { told, lettered } = lettering(checked);
        const reasonCases = told.reasonCases;
        const shownReason = reasonCase !== undefined ? reasonCases[reasonCase] : undefined;
        if (shownReason) for (const ch of shownReason.changes) board[ch.layer][ch.index] = ch.value;
        paragraphs.push(shownReason ? `${shownReason.message}。` : [...techniqueLed(checked, played + 1), `: ${told.intro}。`]);
        return {
          title: "仮定から矛盾を導く",
          paragraphs,
          highlights: [...shownWithCase([...told.highlights, ...lettered.targets], paragraphs), ...(shownReason?.highlights ?? []), ...assumed],
          hypotheticalState: board,
          techniqueIds: [...new Set(steps.slice(0, played + 1).flatMap((s) => [s.techniqueId, ...(s.refuted?.techniqueIds ?? [])]))],
          steps: {
            current: shown,
            total,
            caption: caption(played + 1),
            ...(shownReason ? { within: { lead: [...techniqueLed(checked, played + 1), `: ${told.lead === undefined ? byCases(reasonCases.length) : `${told.lead}。`}`], caption: `ケース ${reasonCase! + 1} / ${reasonCases.length}` } } : {}),
          },
          lead: 1,
          stepLabel,
        };
      }
      // What introduces the cases of a contradiction, each of them and the contradiction told after them are shown without the last step.
      const last = afterSteps === undefined && played > 0 ? steps[played - 1] : undefined;
      const lettered = last ? lettering(last).lettered : undefined;
      let lastTargets = lettered?.targets ?? [];
      const refuted = last && lettered ? tellRefuted(def, problem, last, lettered.letters[0], [...lastTargets, ...assumed]) : null;
      const lastReasons = [...(lettered?.reasons ?? []), ...(refuted?.highlights ?? [])];
      const introduced = after[0] === "intro" ? hypothesis.contradiction.reasonCasesIntro : undefined;
      const leading = introduced !== undefined ? hypothesis.contradiction.reasonCasesLead : undefined;
      const concluded = introduced !== undefined ? afterCases(hypothesis.contradiction) : hypothesis.contradiction;
      const retold = relabelApart(
        problem,
        nameAssumed({ ...concluded, reasonCases: withIntro(concluded.reasonCases, introduced, leading) }, assumed),
        [...lastReasons, ...lastTargets, ...assumed],
      );
      const { intro: contradictionIntro, lead: contradictionLead, cases: contradictionCases } = withoutIntro(retold.reasonCases ?? [], introduced, leading);
      const contradiction = { ...retold, reasonCases: retold.reasonCases && contradictionCases };
      let lastMessage = lettered?.message ?? "";
      // A place the step decides that the contradiction names by a letter of its own is told by
      // that letter too, as one of what the step decides, as one place carries one label.
      if (lettered && reached && cases.length === 0 && !apart) {
        const { letters } = lettered;
        const names = letters.flatMap((letter) => {
          const decided = lettersOnlyAt(contradiction.highlights, new Set(lastTargets.filter((h) => h.label === letter).map(placeOf)));
          if (decided.length === 0) return [letter];
          const places = new Set(contradiction.highlights.filter((h) => h.label && decided.includes(h.label)).map(placeOf));
          lastTargets = lastTargets.map((h) => (places.has(placeOf(h)) ? { ...h, label: undefined } : h));
          return [...(lastTargets.some((h) => h.label === letter) ? [letter] : []), ...decided];
        });
        lastMessage = letters.length > 1 ? lastMessage.replace(listedLabels(letters), listedLabels(names)) : replaceLabel(lastMessage, letters[0], () => listedLabels(names), true);
      }
      if (last) paragraphs.push([...techniqueLed(last, played), `: ${lastMessage}。`, ...(refuted?.text ?? [])]);
      const marked = marksError(contradiction.highlights);
      const led = introduced !== undefined || apart;
      if (afterSteps === "intro") paragraphs.push(`矛盾: ${contradictionIntro}。`);
      else if (led ? afterSteps === "told" : reached && (cases.length === 0 || shownCase)) paragraphs.push(`矛盾${marked && !shownCase ? `（盤面の ${CONTRADICTION_LABEL}）` : ""}: ${contradiction.message}`);
      // Ways of placing something are numbered, while cases that each tell their own value are not.
      if (shownCase) paragraphs.push(contradiction.cases?.length ? caseParagraph(contradiction.cases[caseIndex], caseIndex, cases.length, false) : `${contradiction.reasonCases![caseIndex].message}。`);
      if (finished) {
        const concluded = `${describe(def, conclusion[0].layer, conclusion[0].value)}に決まります。`;
        paragraphs.push(
          others
            ? `したがって、${ASSUMPTION_LABEL} は${describe(def, assumption.layer, assumption.value)}ではありません。${othersFail(def, assumption, others)}ので、残る${concluded}`
            : `したがって、${ASSUMPTION_LABEL} は${concluded}`,
        );
      }
      const contradictionHighlights = shownCase
        ? contradiction.cases?.length
          ? [...contradiction.highlights.map((h) => ({ ...h, role: "focus" as const })), ...labelFirstError(shownCase.highlights)]
          : [...shownWithCase(contradiction.highlights, paragraphs), ...shownCase.highlights]
        : afterSteps === "intro"
          ? shownWithCase(contradiction.highlights, paragraphs)
          : afterSteps === "told" || (reached && cases.length === 0 && !apart)
            ? labelFirstError(concluded === hypothesis.contradiction ? contradiction.highlights : withoutUnnamed(contradiction.highlights, paragraphs))
            : [];
      return {
        title: "仮定から矛盾を導く",
        paragraphs,
        highlights: [...lastReasons, ...lastTargets, ...assumed, ...contradictionHighlights],
        hypotheticalState: board,
        applicable: finished ? conclusion : undefined,
        techniqueIds: [...new Set(steps.slice(0, played).flatMap((s) => [s.techniqueId, ...(s.refuted?.techniqueIds ?? [])]))],
        steps: {
          current: shown,
          total,
          caption: caption(played),
          ...(shownCase
            ? { within: { lead: `矛盾: ${ways ? `${cases.length} 通りの置き方を順に確かめます。` : contradictionLead === undefined ? byCases(cases.length) : `${contradictionLead}。`}`, caption: `${ways ? "置き方" : "ケース"} ${caseIndex + 1} / ${cases.length}` } }
            : {}),
        },
        lead: 1,
        stepLabel,
      };
    }
  }
}
