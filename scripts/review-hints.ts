/**
 * Has Claude read hints as the page shows them, every level and every step of an assumption, with
 * the board they are given on, and tell what is wrong with them: what a person reading them would
 * see at once, which no check of `check-hints.ts` looks for yet. Along the hints through each
 * puzzle, it takes up to `--per` hints of each puzzle, those that assume something first, then
 * one of each technique in turn. Written as suggestions (`review`) for `judge-advice.ts`, as
 * `rediscover.ts --flags` writes them, so that another reading weighs each.
 *
 * With `--cli`, it asks through the Claude Code CLI (`claude -p`) under its login instead of the API.
 *
 * With `--recheck=<entry.json>`, given a suggestion of a report of `find-improvements.ts`, it reads
 * again each hint its cases show, on the same board as the code now gives it, and tells as JSON
 * whether the problem is still there and what problems the hint has that it had not before, to
 * check a fix of what a reading found, which no check would find again.
 *
 *   node scripts/review-hints.ts [--cli] [--per=8] [--flags=<file>] url... | @file...
 *   node scripts/review-hints.ts [--cli] --recheck=<entry.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import "../src/core/native-node.ts";
import { decodeSharedBoard, encodeBoard } from "../src/core/board-code.ts";
import { findHint, type Hint } from "../src/core/engine.ts";
import { hintLevels, hintSteps, presentHint, stepViews, type HintText } from "../src/core/hint-presenter.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import type { BoardState, Change, Highlight, Problem, PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { hintsOf, placeName, type Puzzle } from "./check-hints.ts";
import { targetsOf } from "./grade-puzzles.ts";
import { ask, GUIDELINES, type FlagRecord } from "./judge-advice.ts";
import { readingOf } from "./rediscover.ts";

const PROMPT = `あなたはペンシルパズルのヒントアプリのヒントを読んで、問題点を見つけるレビュアーです。アプリは手筋ごとにヒントを出し、ヒントは盤面上の要素を A・B などのラベルで、決まる要素を ? で、仮定する要素を「仮」で示しながら、推論を日本語の文で説明します。ヒントは段階を追って詳しくなり、仮定のヒントは最後の段階で仮定から矛盾までの手順を 1 手ずつ示します。

示された盤面と、プレイヤーが読むとおりのヒントの文を読み、盤面に照らして確かめてください。特に次の点を見てください。

- 論理: ヒントの主張が盤面で本当に成り立つか。理由として示した要素だけで結論が出るか。決まると言っていないことを決めていないか。
- 手順: 仮定のヒントで、どの手も矛盾に必要か（その手を抜いても残りの手が成り立つなら要らない手です）。矛盾が起きたあとも手を続けていないか。示す矛盾が手順の行き着く先と合っているか。盤面を見て、もっと直接矛盾に着く仮定や手順がすぐ見つかるなら、それも問題です。
- 範囲: ヒントの理由で決まることを全部決めているか。もっと易しい手筋で決まることまで、このヒントで決めていないか。
- 文: 最後に示すヒントの指針に沿っているか。ラベルが盤面の示す場所と合っているか。

人が読めば一目でわかる問題を見逃さないことが大事です。ただし、盤面とヒントの文から確かに言えることだけを挙げ、好みの問題や推測は挙げないでください。問題がなければ issues は空にしてください。各 issue の problem には、盤面の位置やヒントの文を引いて何が問題かを日本語で簡潔に書き、fix にはどう直すとよいかを日本語で 1〜2 文で書いてください。`;

const SYSTEM = `${PROMPT}\n\n${GUIDELINES}`;

const SCHEMA = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          category: { type: "string", enum: ["logic", "steps", "scope", "wording", "other"] },
          problem: { type: "string" },
          fix: { type: "string" },
        },
        required: ["category", "problem", "fix"],
        additionalProperties: false,
      },
    },
  },
  required: ["issues"],
  additionalProperties: false,
};

const RECHECK = `あなたはペンシルパズルのヒントアプリのヒントを読むレビュアーです。以前、あるヒントに問題があると判断され、ヒントのコードが直されました。直す前のヒントと、同じ盤面で今のコードが出すヒントを比べて、次の 2 点を答えてください。

- remains: 指摘された問題が、今のヒントにまだ残っているか。今のヒントが別の手筋や別の場所のヒントになっていて、その問題が当てはまらないなら false です。why には、そう判断した理由を、今のヒントの文を引いて日本語で簡潔に書いてください。
- introduced: 直す前のヒントにはなく、今のヒントに新しく生じた問題。直す前からあった問題や、指摘された問題そのものは含めません。盤面とヒントの文から確かに言えることだけを挙げ、好みの問題や推測は挙げないでください。なければ空にしてください。

${GUIDELINES}`;

const RECHECK_SCHEMA = {
  type: "object",
  properties: {
    remains: { type: "boolean" },
    why: { type: "string" },
    introduced: { type: "array", items: { type: "string" } },
  },
  required: ["remains", "why", "introduced"],
  additionalProperties: false,
};

export interface Recheck {
  remains: boolean;
  why: string;
  introduced: string[];
}

/** The hint a case of a suggestion shows, as the code now gives it on the same board. */
function againOf(text: string): string | null {
  const [, name, index] = /^puzzle: (.+), hint (\d+)$/m.exec(text) ?? [];
  const [, query, code] = /^shared board: \?([^#\s]+)#(\S+)$/m.exec(text) ?? [];
  const parsed = query ? parsePzprUrl(query) : null;
  const def = parsed && (findPuzzleByPzprId(parsed.pid) as PuzzleDefinition<Problem> | undefined);
  if (!parsed || !def) return null;
  const problem = def.decode(parsed);
  const shared = decodeSharedBoard(def, problem, code);
  if (!shared) return null;
  const hint = findHint(def, problem, shared.state, { lastMove: shared.lastMove });
  return transcript({ name, url: `https://puzz.link/p?${query}`, def, problem }, Number(index) - 1, shared.state, shared.lastMove, hint);
}

/** For each case of the suggestion that shows a hint, whether its problem remains and what is new. */
export async function recheck(entry: { line: string; suggestion: string; cases: string[] }, cli: boolean): Promise<(Recheck | string)[]> {
  const pairs = entry.cases.flatMap((before) => {
    const now = againOf(before);
    return now === null ? [] : [{ before, now }];
  });
  return Promise.all(
    pairs.map(({ before, now }) =>
      ask<Recheck>(RECHECK, RECHECK_SCHEMA, [`指摘された問題: ${entry.line}`, `直し方: ${entry.suggestion}`, `--- 直す前のヒント ---\n${before}`, `--- 今のヒント ---\n${now}`].join("\n\n"), cli),
    ),
  );
}

interface Review {
  issues: { category: string; problem: string; fix: string }[];
}

function plain(def: PuzzleDefinition<Problem>, text: HintText): string {
  if (typeof text === "string") return text;
  return text.map((part) => (typeof part === "string" ? part : (def.techniques.find((t) => t.id === part.technique)?.name ?? part.technique))).join("");
}

/** The hint as the page shows it, every level and step, with the board and where each label is. */
export function transcript(puzzle: Puzzle, index: number, state: BoardState, lastMove: Change[], hint: Hint): string {
  const { def, problem, url } = puzzle;
  const reading = readingOf(parsePzprUrl(url)!.pid, problem);
  const layerOf = (h: Highlight) => (h.kind === "edge" ? "edges" : "cells") as Change["layer"];
  const nameOf = (layer: Change["layer"], i: number) => {
    const e = reading?.facts({ layer, index: i, value: 1 })[0]?.element;
    return e === undefined || !reading ? placeName(problem, layer, i) : reading.name(e);
  };
  const told = (changes: Change[]) => changes.map((ch) => `${nameOf(ch.layer, ch.index)} = ${def.describeValue(ch.layer, ch.value)}`).join(", ");
  const decided = hint.type === "deduction" ? hint.deduction.changes : hint.type === "hypothesis" ? hint.hypothesis.conclusion : [];
  const marks = new Map<number, string>();
  for (const ch of decided) {
    const e = reading?.facts({ ...ch, value: 1 })[0]?.element;
    if (e !== undefined) marks.set(e, "?");
  }
  const query = url.slice(url.indexOf("?") + 1);
  const lines = [
    `puzzle: ${puzzle.name}, hint ${index + 1}`,
    `shared board: ?${query}#${encodeBoard(def, problem, state, lastMove, { level: hintLevels(hint) })}`,
    ...(reading ? ["board before the hint (? marks what the hint decides):", reading.draw(state, marks)] : []),
  ];
  const stepsShown = hint.type === "hypothesis" ? stepViews(hint.hypothesis.steps) : [];
  const placed = Math.max(stepsShown.length - 1, 0);
  // A case of the contradiction shows its own board, which no step of the hypothesis puts.
  const differences = (from: BoardState, to: BoardState) =>
    (["cells", "edges"] as const).flatMap((layer) => to[layer].flatMap((value, index) => (value === from[layer][index] ? [] : [{ layer, index, value }])));
  for (let level = 1; level <= hintLevels(hint); level++) {
    const steps = hintSteps(hint, level);
    let afterSteps: BoardState | undefined;
    for (let step = steps > 0 ? 0 : steps; step <= steps; step++) {
      const view = presentHint(def, problem, state, hint, level, steps > 0 ? step : undefined, lastMove);
      if (step === placed) afterSteps = view.hypotheticalState;
      const shown = step > placed && afterSteps && view.hypotheticalState ? told(differences(afterSteps, view.hypotheticalState)) : "";
      const labels = new Map<string, string[]>();
      for (const h of view.highlights) if (h.label) labels.set(h.label, [...(labels.get(h.label) ?? []), nameOf(layerOf(h), h.index)]);
      lines.push(
        "",
        `[level ${level}${steps > 0 ? `, step ${step} of ${steps}` : ""}] ${plain(def, view.title)}`,
        ...view.paragraphs.map((p) => plain(def, p)),
        ...(labels.size ? [`labels: ${[...labels].map(([label, at]) => `${label}=${[...new Set(at)].join(" ")}`).join(", ")}`] : []),
        ...(hint.type === "hypothesis" && steps > 0 && step > 0 && step <= placed && !stepsShown[step].intro
          ? stepsShown[step].reasonCase === undefined
            ? [`the step puts on the board: ${told(hint.hypothesis.steps[stepsShown[step].played - 1].changes)}`]
            : [`the case shows on the board: ${told(hint.hypothesis.steps[stepsShown[step].played].reasonCases![stepsShown[step].reasonCase!].changes)}`]
          : []),
        ...(shown ? [`the case shows on the board: ${shown}`] : []),
      );
    }
  }
  lines.push("", `the hint decides: ${told(decided) || "nothing"}`);
  return lines.join("\n");
}

/** Up to `per` hints of the puzzle to read: those that assume something first, then one of each technique in turn. */
function chosen(hints: { index: number; hint: Hint }[], per: number): Set<number> {
  const taken = hints.filter(({ hint }) => hint.type === "hypothesis").slice(0, per).map(({ index }) => index);
  const byTechnique = new Map<string, number[]>();
  for (const { index, hint } of hints) {
    if (hint.type === "deduction") byTechnique.set(hint.deduction.techniqueId, [...(byTechnique.get(hint.deduction.techniqueId) ?? []), index]);
  }
  const queues = [...byTechnique.values()];
  for (let round = 0; taken.length < per && queues.some((q) => q.length > round); round++) {
    for (const q of queues) if (round < q.length && taken.length < per) taken.push(q[round]);
  }
  return new Set(taken);
}

/** The hints of the puzzle chosen to read, each as the page shows it. */
export function transcriptsOf(puzzle: Puzzle, per: number): { index: number; text: string }[] {
  const hints = [...hintsOf(puzzle)];
  const taken = chosen(hints, per);
  return hints.filter(({ index }) => taken.has(index)).map(({ index, hint, state, lastMove }) => ({ index, text: transcript(puzzle, index, state, lastMove, hint) }));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const per = Number(option("per") ?? 8);
  const cli = args.includes("--cli");
  const entryFile = option("recheck");
  if (entryFile) {
    console.log(JSON.stringify(await recheck(JSON.parse(readFileSync(entryFile, "utf8")), cli)));
    process.exit(0);
  }
  const read: { puzzle: string; index: number; text: string }[] = [];
  for (const { name, url } of targetsOf(args.filter((a) => !a.startsWith("--")))) {
    const parsed = parsePzprUrl(url);
    const def = parsed && findPuzzleByPzprId(parsed.pid);
    if (!parsed || !def) continue;
    read.push(...transcriptsOf({ name, url, def: def as PuzzleDefinition<Problem>, problem: def.decode(parsed) }, per).map((t) => ({ puzzle: name, ...t })));
  }
  const flags: FlagRecord[] = [];
  // A few at a time, as each CLI call is a process of its own.
  for (let i = 0; i < read.length; i += 4) {
    const reviews = await Promise.all(read.slice(i, i + 4).map((r) => ask<Review>(SYSTEM, SCHEMA, r.text, cli)));
    reviews.forEach((review, k) => {
      const { puzzle, index, text } = read[i + k];
      if (typeof review === "string") return console.log(`${puzzle} hint ${index + 1}: not read: ${review}`);
      for (const issue of review.issues) {
        const line = `${puzzle} hint ${index + 1}: [${issue.category}] ${issue.problem}`;
        console.log(`${line}\n    → ${issue.fix}`);
        flags.push({ kind: "review", line, cases: [text, `the reviewer's fix: ${issue.fix}`] });
      }
    });
  }
  const out = option("flags");
  if (out) writeFileSync(out, flags.map((flag) => `${JSON.stringify(flag)}\n`).join(""));
}
