/**
 * Solves puzzles in the smallest steps available (`scripts/discovery/engine.ts`) and tells what
 * the steps are made of: which kinds of rule instances they combine, and what knowledge of the
 * elements they rely on, to find out the techniques of a puzzle and what a player needs to note.
 *
 *   node scripts/discover.ts [--level=3] [--global-level=2] [--rederive=2] [--scope=12] [--global-scope=8] [--steps] [--forms] url... | @file...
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
import { allowedByOne, bit, fullMasks, maskName, popcount, rederivable, trace, type ConstraintModel, type Fact, type Step } from "./discovery/engine.ts";
import { hashiModel } from "./discovery/hashi.ts";
import { heyawakeModel } from "./discovery/heyawake.ts";
import { decodeHeyawake } from "../src/puzzles/heyawake/model.ts";

function modelOf(url: string): ConstraintModel | null {
  const parsed = parsePzprUrl(url);
  if (!parsed) return null;
  const grid = new Grid(parsed.cols, parsed.rows);
  if (parsed.pid === "hashikake") return hashiModel(decodeHashi(grid, parsed.body));
  if (parsed.pid === "heyawake") return heyawakeModel(decodeHeyawake(grid, parsed.body));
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

function signature(model: ConstraintModel, step: Step): string {
  const kinds = step.constraints.map((c) => model.constraints[c].kind).sort();
  return [...kinds, ...(step.globals ? model.globals.map((g) => g.kind) : [])].join("+");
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
  const showSteps = args.includes("--steps");
  const signatures = new Map<string, number>();
  const knowledgeKinds = new Map<string, number>();
  const hiddenOrigins = new Map<string, number>();
  const missing = new Map<string, number>();
  const missingAgain = new Map<string, number>();
  const forms = new Map<string, number>();
  const formExample = new Map<string, string>();
  const rederive = Number(option("rederive") ?? 2);
  let needed = 0;
  let solved = 0;
  let total = 0;
  for (const { name, url } of targetsOf(args.filter((a) => !a.startsWith("--")))) {
    const model = modelOf(url);
    if (!model) continue;
    total++;
    const start = performance.now();
    const result = trace(model, fullMasks(model), { maxLevel, maxGlobalLevel, maxScope, maxGlobalScope });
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
        const known = [...knowledge(model, step.needs[i])].map(([element, mask]) => `${maskName(model, mask)}${popcount(step.before[element]) === 1 ? "" : "*"}`).sort();
        const form = `${step.constraints.map((c) => model.constraints[c].label).sort().join(" + ")}${step.globals ? " + connectivity" : ""} | knowing ${known.join(" ") || "nothing"} | rules out ${model.values[fact.value]}`;
        count(forms, form);
        if (!formExample.has(form)) formExample.set(form, `${name}: ${model.elementName(fact.element)} by ${step.constraints.map((c) => model.constraints[c].name).join(", ")}`);
        if (showSteps) {
          console.log(`    ${sig}: ${model.elementName(fact.element)}≠${model.values[fact.value]} by ${step.constraints.map((c) => model.constraints[c].name).join(", ")} needs ${parts.join(" ") || "nothing"}`);
        }
      });
      for (const fact of step.ruledOut) origin.set(`${fact.element}:${fact.value}`, sig);
    }
  }
  if (args.includes("--forms")) {
    console.log("\nforms of steps (* marks knowledge of an undecided element):");
    for (const [form, n] of [...forms].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${form}\n         e.g. ${formExample.get(form)}`);
  }
  console.log(`\n${solved} of ${total} solved\n\nsteps by kind:\n${table(signatures)}\n\nknowledge the steps need, by what is known and how:\n${table(knowledgeKinds)}\n\nhidden knowledge by the steps it comes from:\n${table(hiddenOrigins)}\n\nof ${needed} pieces of knowledge needed, those that each notation neither records nor shows through one rule instance:\n${table(missing)}\n\nof those, the ones steps up to level ${rederive} do not tell again from what the notation records:\n${table(missingAgain)}`);
}
