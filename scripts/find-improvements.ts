/**
 * Finds what the hints could do better with no one pointing it out: runs the analysis on each set
 * of puzzles for all its suggestions (`rediscover.ts --advice --loose`, and the checks of
 * `check-hints.ts`), has Claude judge each (`judge-advice.ts`), and reports those that hold.
 * Given the report of an earlier run, it tells which of those are gone, which are new, and which
 * are left, to check a fix.
 *
 * With `--generate=<puzzle>:<size>:<count>[:<tier>]`, it first makes that many new puzzles of the
 * tier, standard unless given (`generate-samples.ts`), as a set of their own, kept beside the
 * report, so that each run meets boards no one has looked at. Only the hard tier needs
 * assumptions, so it is the one that the checks of assumptions meet.
 *
 * With `--review[=<per>]`, Claude also reads up to that many hints of each puzzle
 * (`review-hints.ts`), and what it finds is judged with the rest. With `--known=<report.json>`,
 * suggestions that report judged keep its verdict rather than being judged again.
 *
 *   node scripts/find-improvements.ts [--cli] [--out=<report.json>] [--against=<report.json>] [--generate=<puzzle>:<size>:<count>[:<tier>]]... [--review[=<per>]] [--known=<report.json>] url... | @file...
 */
import { execFile } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { judgeAll, readFlags, verdictLines, type FlagRecord, type Verdict } from "./judge-advice.ts";

export interface Report {
  sets: string[];
  entries: { key: string; kind: FlagRecord["kind"]; line: string; verdict: Verdict["verdict"] | "not judged"; reason: string; suggestion: string; conflict: string; cases: string[] }[];
}

/** What a suggestion is about, apart from how often and where it was seen, to match it across runs. */
export function keyOf(flag: Pick<FlagRecord, "kind" | "line">): string {
  const line = flag.line.trim();
  if (flag.kind === "shared") return `shared:${line.split("\n")[0].trim()}`;
  if (flag.kind === "more") return `more:${line.slice(0, line.indexOf(":"))}`;
  if (flag.kind === "review") return `review:${line}`;
  // The checks of check-hints.ts, by the puzzle and what the hint is about but not where it comes.
  if (flag.kind !== "long") return `${flag.kind}:${line.slice(0, line.indexOf(": ")).replace(/ hint \d+/, "")}`;
  const long = /^(.*?): \d+ chars against (.*?) \d+, .*, for (.*)$/.exec(line);
  return long ? `long:${long[1]}>${long[2]}:${long[3]}` : `long:${line}`;
}

function run(args: string[], timeout = 0): Promise<string> {
  return new Promise((resolve, reject) => execFile("node", args, { maxBuffer: 1 << 26, timeout }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
}

/** Runs the tasks, as many at a time as there are processors. */
async function inParallel(tasks: (() => Promise<unknown>)[]): Promise<void> {
  const queue = [...tasks];
  await Promise.all(Array.from({ length: Math.min(queue.length, availableParallelism()) }, async () => {
    for (let task = queue.shift(); task; task = queue.shift()) await task();
  }));
}

/** How long one try of the generator may take; some seeds take far longer than others. */
const GENERATE_MS = 90_000;

/** Puzzles of `spec` (`<puzzle>:<size>:<count>[:<tier>]`) newly made, appended to `file` as a set. */
async function generate(spec: string, file: string): Promise<void> {
  const [puzzle, size, count, tier = "standard"] = spec.split(":");
  const start = Date.now() >>> 0;
  let made = 0;
  // Twice as many tries as puzzles wanted, as a try may run out of time.
  await inParallel(Array.from({ length: 2 * Number(count) }, (_, k) => async () => {
    if (made >= Number(count)) return;
    const seed = (start + k) >>> 0;
    const url = await run(["scripts/generate-samples.ts", puzzle, size, size, tier, String(seed)], GENERATE_MS).catch(() => "");
    const line = url.split("\n").find((l) => parsePzprUrl(l));
    if (line && made < Number(count)) {
      made++;
      appendFileSync(file, `${puzzle}\tgen${seed}\thttps://puzz.link/p?${line}\n`);
    }
  }));
}

/** The suggestions of the analysis on each set, run a few sets at a time, and with `review`, of Claude reading the hints. */
async function flagsOf(sets: string[], review: { per: number; cli: boolean } | null): Promise<FlagRecord[]> {
  const dir = mkdtempSync(join(tmpdir(), "find-improvements-"));
  try {
    const advice = sets.map((_, i) => join(dir, `${i}.jsonl`));
    const checks = sets.map((_, i) => join(dir, `${i}.checks.jsonl`));
    await inParallel([
      ...sets.map((set, i) => () => run(["scripts/rediscover.ts", "--relate=2", "--advice", "--loose", `--flags=${advice[i]}`, set])),
      ...sets.map((set, i) => () => run(["scripts/check-hints.ts", `--flags=${checks[i]}`, set])),
    ]);
    const reviews = sets.map((_, i) => join(dir, `${i}.reviews.jsonl`));
    // One set after another, as each set already asks Claude a few at a time.
    if (review) for (const [i, set] of sets.entries()) await run(["scripts/review-hints.ts", ...(review.cli ? ["--cli"] : []), `--per=${review.per}`, `--flags=${reviews[i]}`, set]);
    return [...advice, ...checks, ...(review ? reviews : [])].flatMap((file) => readFlags(file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const sets = args.filter((a) => !a.startsWith("--"));
  const out = option("out");
  const specs = args.filter((a) => a.startsWith("--generate=")).map((a) => a.slice("--generate=".length));
  if (specs.length && !out) throw new Error("--generate keeps the puzzles beside the report, so --out is needed");
  for (const [i, spec] of specs.entries()) {
    const file = `${out}.${i}.puzzles.txt`;
    writeFileSync(file, "");
    await generate(spec, file);
    sets.push(`@${file}`);
  }
  const reviewing = args.find((a) => a === "--review" || a.startsWith("--review="));
  const flags = await flagsOf(sets, reviewing ? { per: Number(option("review") ?? 8), cli: args.includes("--cli") } : null);
  // Suggestions an earlier report judged are not judged again, as most stay when a fix changes a few.
  const known = new Map((option("known") ? (JSON.parse(readFileSync(option("known")!, "utf8")) as Report).entries : []).filter((e) => e.verdict !== "not judged").map((e) => [e.key, e]));
  const unknown = flags.filter((flag) => !known.has(keyOf(flag)));
  const judged = await judgeAll(unknown, args.includes("--cli"));
  const verdicts = flags.map((flag) => {
    const k = known.get(keyOf(flag));
    return k ? { verdict: k.verdict as Verdict["verdict"], reason: k.reason, suggestion: k.suggestion, conflict: k.conflict } : judged[unknown.indexOf(flag)];
  });
  const report: Report = {
    sets,
    entries: flags.map((flag, i) => {
      const v = verdicts[i];
      return typeof v === "string"
        ? { key: keyOf(flag), kind: flag.kind, line: flag.line.trim(), verdict: "not judged", reason: v, suggestion: "", conflict: "", cases: flag.cases }
        : { key: keyOf(flag), kind: flag.kind, line: flag.line.trim(), ...v, cases: flag.cases };
    }),
  };
  console.log(`${flags.length} suggestions of the analysis, ${report.entries.filter((e) => e.verdict === "real").length} judged to hold:`);
  console.log(verdictLines(flags, verdicts, "real").join("\n"));
  const failed = report.entries.filter((e) => e.verdict === "not judged");
  if (failed.length) console.log(`\nnot judged:\n${failed.map((e) => `  [${e.kind}] ${e.line}: ${e.reason}`).join("\n")}`);
  const against = option("against");
  if (against) {
    const real = (r: Report) => new Set(r.entries.filter((e) => e.verdict === "real").map((e) => e.key));
    const [before, after] = [real(JSON.parse(readFileSync(against, "utf8")) as Report), real(report)];
    const list = (keys: string[]) => (keys.length ? keys.map((k) => `  ${k}`).join("\n") : "  (none)");
    console.log(`\ngone since ${against}:\n${list([...before].filter((k) => !after.has(k)))}`);
    console.log(`new:\n${list([...after].filter((k) => !before.has(k)))}`);
    console.log(`left:\n${list([...after].filter((k) => before.has(k)))}`);
  }
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
}
