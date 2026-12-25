/**
 * Solves puzzles in the smallest steps available (`scripts/discovery/engine.ts`) and tells what
 * the steps are made of: which kinds of rule instances they combine, and what knowledge of the
 * elements they rely on, to find out the techniques of a puzzle and what a player needs to note.
 *
 *   node scripts/discover.ts [--level=3] [--global-level=2] [--count=0] [--packing] [--branch=0] [--eliminate] [--relate=0] [--rederive=2] [--scope=12] [--global-scope=8] [--steps] [--forms] [--families] url... | @file...
 *
 * A file lists puzzles one per line, the first word that is a puzzle URL being taken.
 *
 * Knowledge of an element that a step needs is told as the set of values it is known to be among,
 * and counted apart by how the player would know it: the element decided, or else seen at once
 * from the decided elements by one rule instance ("visible"), or else only known from earlier
 * reasoning ("hidden"), the knowledge a player would need to note down.
 */
import { readFileSync } from "node:fs";
import { Grid } from "../src/core/grid.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { decodeHashi } from "../src/puzzles/hashi/model.ts";
import { allowedByOne, bit, countRulesOut, fullMasks, initialMasks, maskName, popcount, rederivable, scopeOf, supported, trace, type ConstraintModel, type Fact, type Step } from "./discovery/engine.ts";
import { aqreModel } from "./discovery/aqre.ts";
import { decodeEvolmino, evolminoModel } from "./discovery/evolmino.ts";
import { hashiModel } from "./discovery/hashi.ts";
import { heyawakeModel } from "./discovery/heyawake.ts";
import { lightUpModel } from "./discovery/lightup.ts";
import { slitherModel } from "./discovery/slither.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import type { LightUpProblem } from "../src/puzzles/lightup/model.ts";
import type { SlitherProblem } from "../src/puzzles/slither/model.ts";
import { decodeHeyawake } from "../src/puzzles/heyawake/model.ts";

function modelOf(url: string): ConstraintModel | null {
  const parsed = parsePzprUrl(url);
  if (!parsed) return null;
  const grid = new Grid(parsed.cols, parsed.rows);
  if (parsed.pid === "hashikake") return hashiModel(decodeHashi(grid, parsed.body));
  if (parsed.pid === "heyawake") return heyawakeModel(decodeHeyawake(grid, parsed.body));
  if (parsed.pid === "evolmino") return evolminoModel(decodeEvolmino(grid, parsed.body));
  if (parsed.pid === "aqre") return aqreModel(decodeHeyawake(grid, parsed.body));
  if (["akari", "lightup", "bijutsukan"].includes(parsed.pid)) return lightUpModel(findPuzzleByPzprId(parsed.pid)!.decode(parsed) as LightUpProblem);
  if (parsed.pid === "slither") return slitherModel(findPuzzleByPzprId(parsed.pid)!.decode(parsed) as SlitherProblem);
  return null;
}

function targetsOf(args: string[]): { name: string; url: string }[] {
  return args.flatMap((arg) => {
    if (!arg.startsWith("@")) return [{ name: arg, url: arg }];
    return readFileSync(arg.slice(1), "utf8")
      .split("\n")
      .flatMap((line) => {
        const url = line.split(/\s+/).find((w) => parsePzprUrl(w) && /\/\d+\/\d+\//.test(w));
        return url ? [{ name: line.replace(url, "").trim().replace(/\s+/g, " ") || url, url }] : [];
      });
  });
}

/**
 * The values one rule instance alone allows the element, from what the board shows of the others:
 * by default only the decided elements, or else as a notation records them.
 */
function seenAtOnce(model: ConstraintModel, masks: Uint8Array, element: number, maxScope: number, recorded?: (mask: number) => number): number {
  const full = bit(model.values.length) - 1;
  const shown = Uint8Array.from(masks, (m) => (recorded ? recorded(m) : popcount(m) === 1 ? m : full));
  if (!recorded) shown[element] = full;
  return allowedByOne(model, shown, element, maxScope);
}

/** What a step needs to know of each element, as the mask of values it is known to be among. */
function knowledge(model: ConstraintModel, needs: Fact[]): Map<number, number> {
  const full = bit(model.values.length) - 1;
  const known = new Map<number, number>();
  for (const { element, value } of needs) known.set(element, (known.get(element) ?? full) & ~bit(value));
  return known;
}

/** What the step is made of: its rule instances, or the sums it counts with, as "+island -island". */
function partsOf(model: ConstraintModel, step: Step, part: "kind" | "label" | "name"): string[] {
  if (step.kind === "local" || step.kind === "branch" || step.kind === "relate") return step.constraints.map((c) => model.constraints[c][part]);
  return step.sums!.map(({ constraint, sign }) => `${sign > 0 ? "+" : "-"}${model.linear![constraint][part]}`);
}

/**
 * The form of the step for its i-th value ruled out, or for a relating step the relation: the
 * labels of its rule instances, what it needs to know (* where the element is undecided), and the
 * value or the relation.
 */
export function formOf(model: ConstraintModel, step: Step, i: number): string {
  const board = formBoard(model, step.needs[i]);
  const tied = step.derived === undefined ? undefined : model.constraints[step.derived];
  const target = tied ? tied.scope[0] : step.ruledOut[i].element;
  const told = new Set<number>();
  let labels = partsOf(model, step, "label");
  if (step.kind === "local" || step.kind === "branch" || step.kind === "relate") {
    labels = step.constraints.map((c) => {
      const constraint = model.constraints[c];
      if (!constraint.labelOn) return constraint.label;
      for (const e of constraint.scope) told.add(e);
      return constraint.labelOn(board, target);
    });
  }
  const listed = [...knowledge(model, step.needs[i])].filter(([element]) => !told.has(element)).map(([element, mask]) => `${maskName(model, mask)}${popcount(step.before[element]) === 1 ? "" : "*"}`).sort();
  // What the global rules need lies along a wall or a path, whose length does not change the form.
  const known = step.globals ? [...new Set(listed)] : listed;
  const outcome = tied ? `ties ${tied.label}` : `rules out ${model.values[step.ruledOut[i].value]}`;
  return `${step.kind === "local" ? "" : `${step.kind}: `}${labels.sort().join(step.kind === "local" || step.kind === "relate" ? " + " : " ")}${step.globals ? " + connectivity" : ""} | knowing ${known.join(" ") || "nothing"} | ${outcome}`;
}

function signature(model: ConstraintModel, step: Step): string {
  const kinds = partsOf(model, step, "kind").sort();
  if (step.kind === "branch") return `branch ${kinds.join(" ")} ${step.alive}/${step.level}`;
  if (step.kind !== "local") return `${step.kind} ${kinds.join(" ")}`;
  return [...kinds, ...(step.globals ? model.globals.map((g) => g.kind) : [])].join("+");
}

/** The board knowing only what the step needs, as the form of the step has it. */
function formBoard(model: ConstraintModel, needs: Fact[]): Uint8Array {
  const masks = fullMasks(model);
  for (const { element, value } of needs) masks[element] &= ~bit(value);
  return masks;
}

/**
 * The numbers of the step's rules for which its form, taken alone, rules the value out the same
 * way: for local steps each combination of the numbers of its rule instances, as "1,1"; for
 * counting steps the totals of the sums (added and subtracted), as "=0", which is all their
 * bounds depend on. Null when its rules have no numbers.
 */
function generalize(model: ConstraintModel, step: Step, i: number): string[] | null {
  const fact = step.ruledOut[i];
  const masks = formBoard(model, step.needs[i]);
  if (step.kind === "branch" || step.kind === "relate") return null;
  if (step.kind !== "local") {
    const sums = step.sums!;
    const [first] = sums;
    const base = sums.reduce((t, { constraint, sign }) => t + sign * model.linear![constraint].least, 0);
    const own = model.linear![first.constraint].least;
    const totals: string[] = [];
    for (let n = 0; n <= 16; n++) {
      if (countRulesOut(model, masks, sums, step.kind, fact, new Map([[first.constraint, n]])) === true) totals.push(`=${base + first.sign * (n - own)}`);
    }
    return totals;
  }
  const numbered = step.constraints.filter((c) => model.numbersOf?.(c));
  if (numbered.length === 0) return null;
  const choices = numbered.map((c) => model.numbersOf!(c)!);
  if (choices.reduce((n, c) => n * c.length, 1) > 4000) return null;
  const found: string[] = [];
  const walk = (at: number, picked: number[]) => {
    if (at === numbered.length) {
      const constraints = model.constraints.slice();
      numbered.forEach((c, j) => (constraints[c] = model.withNumber!(c, picked[j])!));
      const varied = { ...model, constraints };
      const rulesOut = (set: number[], globals: boolean) => {
        const within = scopeOf(varied, set);
        if (!within.includes(fact.element)) return false;
        const support = supported(varied, masks, set, within, globals);
        return support !== null && !(support[within.indexOf(fact.element)] & bit(fact.value));
      };
      // Only where the whole form is needed: less of it would be another, smaller form.
      const smaller = [...step.constraints.map((c) => [step.constraints.filter((d) => d !== c), step.globals] as const), ...(step.globals ? [[step.constraints, false] as const] : [])];
      if (rulesOut(step.constraints, step.globals) && !smaller.some(([set, globals]) => (set.length > 0 || globals) && rulesOut(set, globals))) found.push(picked.join(","));
      return;
    }
    for (const n of choices[at]) walk(at + 1, [...picked, n]);
  };
  walk(0, []);
  return found;
}

function count<K>(map: Map<K, number>, key: K, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

function table<K>(map: Map<K, number>): string {
  return [...map]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `  ${String(n).padStart(6)}  ${k}`)
    .join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const maxLevel = Number(option("level") ?? 3);
  const maxGlobalLevel = Number(option("global-level") ?? 2);
  const maxScope = Number(option("scope") ?? 12);
  const maxGlobalScope = Number(option("global-scope") ?? 8);
  const maxCountLevel = Number(option("count") ?? 0);
  const packing = args.includes("--packing");
  const maxBranch = Number(option("branch") ?? 0);
  const eliminate = args.includes("--eliminate");
  const maxRelateLevel = Number(option("relate") ?? 0);
  const showSteps = args.includes("--steps");
  const signatures = new Map<string, number>();
  const knowledgeKinds = new Map<string, number>();
  const hiddenOrigins = new Map<string, number>();
  const missing = new Map<string, number>();
  const missingAgain = new Map<string, number>();
  const forms = new Map<string, number>();
  const formExample = new Map<string, string>();
  const families = new Map<string, { forms: number; steps: number; numbers: Set<string>; seen: Set<string> }>();
  const showFamilies = args.includes("--families");
  const rederive = Number(option("rederive") ?? 2);
  let needed = 0;
  let solved = 0;
  let total = 0;
  for (const { name, url } of targetsOf(args.filter((a) => !a.startsWith("--")))) {
    const given = modelOf(url);
    if (!given) continue;
    total++;
    const start = performance.now();
    const result = trace(given, initialMasks(given), { maxLevel, maxGlobalLevel, maxScope, maxGlobalScope, maxCountLevel, packing, maxBranch, eliminate, maxRelateLevel });
    const { model } = result;
    if (result.solved) solved++;
    const left = [...result.masks].filter((m) => popcount(m) > 1).length;
    const valueOf = (e: number) => model.values[Math.log2(result.masks[e])];
    if (result.solved && (!model.constraints.every((c) => c.holds(c.scope.map(valueOf))) || model.globals.some((g) => g.broken(result.masks)))) {
      console.log(`WRONG: the board solved breaks a rule, so the model is wrong  ${name}`);
    }
    console.log(`${result.broken ? "BROKEN" : result.solved ? "solved" : `stuck (${left} left)`}  ${result.steps.length} steps  ${Math.round(performance.now() - start)} ms  ${name}`);
    const origin = new Map<string, string>();
    for (const step of result.steps) {
      const sig = `L${step.level} ${signature(model, step)}`;
      count(signatures, sig);
      step.ruledOut.forEach((fact, i) => {
        const parts: string[] = [];
        for (const [element, mask] of knowledge(model, step.needs[i])) {
          const before = step.before[element];
          const how = popcount(before) === 1 ? "decided" : (seenAtOnce(model, step.before, element, maxScope) & ~mask) === 0 ? "visible" : "hidden";
          count(knowledgeKinds, `${maskName(model, mask)} ${how}`);
          needed++;
          for (const [notation, recorded] of Object.entries(model.notations ?? {})) {
            if ((seenAtOnce(model, step.before, element, maxScope, recorded) & ~mask) === 0) continue;
            count(missing, `${notation.padEnd(28)} ${maskName(model, mask)}`);
            if (rederive > 0) {
              const shown = step.before.map(recorded);
              if ((rederivable(model, Uint8Array.from(shown), element, rederive) & ~mask) !== 0) count(missingAgain, `${notation.padEnd(28)} ${maskName(model, mask)}`);
            }
          }
          const from = step.needs[i].filter((f) => f.element === element).map((f) => origin.get(`${f.element}:${f.value}`) ?? "?");
          if (how === "hidden") count(hiddenOrigins, `${maskName(model, mask)} from ${[...new Set(from)].join(" & ")}`);
          parts.push(`${model.elementName(element)}∈${maskName(model, mask)}(${how}${how === "hidden" ? ` from ${from.join(" & ")}` : ""})`);
        }
        const form = formOf(model, step, i);
        count(forms, form);
        if (showFamilies && !formExample.has(form)) {
          const family = form.replace(/\d+(?=\/| in)/g, "n");
          const general = generalize(model, step, i);
          const entry = families.get(family) ?? { forms: 0, steps: 0, numbers: new Set<string>(), seen: new Set<string>() };
          entry.forms++;
          for (const n of general ?? []) entry.numbers.add(n);
          families.set(family, entry);
        }
        if (showFamilies) {
          const family = form.replace(/\d+(?=\/| in)/g, "n");
          const entry = families.get(family)!;
          entry.steps++;
          entry.seen.add(partsOf(model, step, "label").map((l) => l.match(/\d+(?=\/| in)/)?.[0] ?? "").filter(Boolean).join(","));
        }
        if (!formExample.has(form)) formExample.set(form, `${name}: ${model.elementName(fact.element)} by ${partsOf(model, step, "name").join(", ")}`);
        if (showSteps) {
          console.log(`    ${sig}: ${model.elementName(fact.element)}≠${model.values[fact.value]} by ${partsOf(model, step, "name").join(", ")} needs ${parts.join(" ") || "nothing"}`);
        }
      });
      for (const fact of step.ruledOut) origin.set(`${fact.element}:${fact.value}`, sig);
    }
  }
  if (args.includes("--forms")) {
    console.log("\nforms of steps (* marks knowledge of an undecided element):");
    for (const [form, n] of [...forms].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${form}\n         e.g. ${formExample.get(form)}`);
  }
  if (showFamilies) {
    console.log("\nfamilies of forms, with the numbers seen and those for which the form alone rules the same out:");
    for (const [family, { forms: n, steps, numbers, seen }] of [...families].sort((a, b) => b[1].steps - a[1].steps)) {
      console.log(`  ${String(steps).padStart(5)}  ${family}\n         ${n} forms, seen ${[...seen].join(" ")}; holds for ${[...numbers].join(" ") || "-"}`);
    }
  }
  console.log(`\n${solved} of ${total} solved\n\nsteps by kind:\n${table(signatures)}\n\nknowledge the steps need, by what is known and how:\n${table(knowledgeKinds)}\n\nhidden knowledge by the steps it comes from:\n${table(hiddenOrigins)}\n\nof ${needed} pieces of knowledge needed, those that each notation neither records nor shows through one rule instance:\n${table(missing)}\n\nof those, the ones steps up to level ${rederive} do not tell again from what the notation records:\n${table(missingAgain)}`);
}
