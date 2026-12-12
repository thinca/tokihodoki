/**
 * Times how long the hints take to lead through puzzles, assumptions included, to tell whether a
 * change makes them faster or slower.
 *
 *   node scripts/bench.ts [--limit=<seconds>] [url... | @file...]    (defaults to the samples)
 */
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";
import { grade, targetsOf } from "./grade-puzzles.ts";

if (import.meta.main) {
  const args = process.argv.slice(2);
  const limit = Number(args.find((a) => a.startsWith("--limit="))?.slice(8) ?? 60);
  const rest = args.filter((a) => !a.startsWith("--"));
  const targets = rest.length > 0 ? targetsOf(rest) : samples;
  let total = 0;
  for (const { name, url } of targets) {
    const parsed = parsePzprUrl(url)!;
    const def = findPuzzleByPzprId(parsed.pid);
    if (!def) continue;
    const problem = def.decode(parsed);
    const start = performance.now();
    const g = grade(def, problem, { timeLimitMs: limit * 1000 });
    const ms = performance.now() - start;
    total += ms;
    console.log(`${String(Math.round(ms)).padStart(7)} ms  ${g.solved ? "solved" : "stopped"}  ${String(g.hypotheses.length).padStart(3)} assumptions  ${name}`);
  }
  console.log(`${String(Math.round(total)).padStart(7)} ms  in all`);
}
