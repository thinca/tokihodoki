/**
 * Fixes what a report of `find-improvements.ts` found, with no one at hand: for each suggestion
 * judged to hold that goes against none of `docs/hint-guidelines.md`, Claude Code fixes the hints
 * on a copy of the branch and commits. The commits come onto the branch only when the tests pass,
 * the analysis, judged again on the same sets, no longer finds the suggestion and finds no new one,
 * and Claude, reading again the hints the suggestion shows (`review-hints.ts --recheck`), finds
 * the problem gone and none new; otherwise they are dropped and the reason told. The reading again
 * is what checks a suggestion of a reading, which the analysis does not find again. Suggestions that go against the
 * guidelines are left for a person.
 *
 * With `--only`, it fixes only the suggestions of those keys, the rest of the report telling what
 * the analysis found before.
 *
 *   node scripts/improve-hints.ts --report=<report.json> [--only=<key>,...] [--budget=<USD per fix>]
 */
import { execFile, type ExecFileOptions } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Report } from "./find-improvements.ts";
import type { Recheck } from "./review-hints.ts";

type Entry = Report["entries"][number];

function sh(command: string, args: string[], options: ExecFileOptions = {}, input = ""): Promise<string> {
  return new Promise((done, fail) => {
    const child = execFile(command, args, { maxBuffer: 1 << 28, ...options }, (error, stdout, stderr) => (error ? fail(new Error(`${command} ${args.slice(0, 3).join(" ")}: ${error.message}\n${stderr}`)) : done(String(stdout))));
    // Commands that read nothing close their input at once.
    child.stdin!.on("error", () => {});
    child.stdin!.end(input);
  });
}

const TOOLS = [
  "Read", "Edit", "Write", "Grep", "Glob",
  "Bash(npm run wasm*)", "Bash(npx vitest *)", "Bash(npx tsc *)", "Bash(node scripts/*)",
  "Bash(git status*)", "Bash(git diff*)", "Bash(git log*)", "Bash(git show*)", "Bash(git add *)", "Bash(git commit *)",
];

function promptOf(entry: Entry): string {
  return `This repository is a pencil-puzzle hint app. The analysis (scripts/rediscover.ts, the checks of scripts/check-hints.ts, or a reading of the hints by scripts/review-hints.ts) suggested an improvement to its hints, and a reviewer judged that it holds. Fix the hints accordingly.

Suggestion (${entry.kind}): ${entry.line}

Why it holds: ${entry.reason}

How to fix it: ${entry.suggestion}

The hints and boards it rests on:

${entry.cases.join("\n\n---\n\n")}

Do this:
1. Read README.md and docs/hint-guidelines.md first, and follow them and the repository's conventions. The guidelines record the judgments made so far; do not turn one back. If fixing this would go against them, or on a closer look it does not hold, make no commit and say why.
2. Find where the technique is: its explanation in src/puzzles/<puzzle>/techniques.ts, and what it decides in wasm/src/<puzzle>.rs (run \`npm run wasm\` after changing Rust). For a hint that assumes something, the search and the steps it tells are in src/core/engine.ts, the search also in wasm/src/engine.rs, which has to choose exactly as engine.ts does, and the places to assume in each puzzle's assumption candidates.
3. Fix it, keeping the change to this suggestion. Add a test in test/ that fails before the fix and passes after. Use the board of a case above only if its puzzle is named gen<number> (made by scripts/generate-samples.ts); other puzzles are someone else's work and must not be committed, so for them build a small board of your own that shows the same thing, as the other tests do.
4. The fix is then checked by reading again the hint of every case above on its board: the problem has to be gone from each, and none may have a problem it did not have before, so look at each case, not only at one.
5. Run \`npx tsc --noEmit -p .\` and \`npx vitest run --dir test\` until both pass. Make scratch files only under .tmp/, which git ignores; untracked files are removed before the fix is checked, and a fix that leaves a tracked file changed and uncommitted is dropped.
6. Commit with a subject in the imperative telling what the hints now do, a body telling why the old ones fell short, and the line "Co-authored-by: Claude <noreply@anthropic.com>" at the end.`;
}

async function fix(repo: string, sets: string[], before: string, entry: Entry, index: number, budget: string): Promise<string> {
  const base = (await sh("git", ["rev-parse", "HEAD"], { cwd: repo })).trim();
  const dir = join(repo, ".tmp", `improve-${process.pid}-${index}`);
  await sh("git", ["worktree", "add", "-q", "--detach", dir, base], { cwd: repo });
  try {
    symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
    // Not the branch's own target: cargo takes what it built here for up to date there, as the
    // sources of the branch are older than the build.
    const env = { ...process.env, CARGO_TARGET_DIR: join(repo, ".tmp", "improve-target") };
    await sh("npm", ["run", "wasm"], { cwd: dir, env });
    const said = await sh("claude", ["-p", "--model", "claude-opus-5-5", "--permission-mode", "dontAsk", "--allowedTools", ...TOOLS, "--max-budget-usd", budget], { cwd: dir, env }, promptOf(entry));
    const commits = (await sh("git", ["rev-list", "--reverse", `${base}..HEAD`], { cwd: dir })).trim().split("\n").filter(Boolean);
    if (commits.length === 0) return `no fix: ${said.trim().split("\n").slice(-3).join(" ")}`;
    // Untracked files never reach the cherry-pick, and the checks below run without them.
    await sh("git", ["clean", "-fdq"], { cwd: dir });
    const left = (await sh("git", ["status", "--porcelain"], { cwd: dir })).split("\n").filter((line) => line.trim());
    if (left.length) return `dropped: changes left uncommitted: ${left.join(", ")}`;
    // The engine lying there may be of another state of the sources than the one committed.
    await sh("npm", ["run", "wasm"], { cwd: dir, env });
    await sh("npx", ["tsc", "--noEmit", "-p", "."], { cwd: dir });
    await sh("npx", ["vitest", "run", "--dir", "test"], { cwd: dir, env });
    const after = join(dir, "after.json");
    await sh("node", ["scripts/find-improvements.ts", "--cli", `--out=${after}`, `--known=${before}`, ...sets], { cwd: dir, env });
    const real = (r: Report) => new Set(r.entries.filter((e) => e.verdict === "real").map((e) => e.key));
    const [was, now] = [real(JSON.parse(readFileSync(before, "utf8")) as Report), real(JSON.parse(readFileSync(after, "utf8")) as Report)];
    // A key ending in ":" stands for every suggestion it starts, as one fix for one cause takes them all.
    const still = entry.key.endsWith(":") ? [...now].some((k) => k.startsWith(entry.key)) : now.has(entry.key);
    if (still) return "dropped: the analysis still finds it";
    const added = [...now].filter((k) => !was.has(k));
    if (added.length) return `dropped: brings new suggestions: ${added.join("; ")}`;
    const entryFile = join(dir, "entry.json");
    writeFileSync(entryFile, JSON.stringify(entry));
    const read = JSON.parse(await sh("node", ["scripts/review-hints.ts", "--cli", `--recheck=${entryFile}`], { cwd: dir, env })) as (Recheck | string)[];
    const unread = read.find((r) => typeof r === "string");
    if (unread) return `dropped: a hint could not be read again: ${unread}`;
    const readings = read as Recheck[];
    const remaining = readings.find((r) => r.remains);
    if (remaining) return `dropped: the hints still have it: ${remaining.why}`;
    const introduced = readings.flatMap((r) => r.introduced);
    if (introduced.length) return `dropped: brings new problems: ${introduced.join("; ")}`;
    await sh("git", ["cherry-pick", ...commits], { cwd: repo });
    return `fixed in ${commits.length} commit(s)`;
  } catch (error) {
    return `dropped: ${(error as Error).message.split("\n")[0]}`;
  } finally {
    await sh("git", ["worktree", "remove", "--force", dir], { cwd: repo });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const reportFile = resolve(option("report") ?? "");
  if (!existsSync(reportFile)) throw new Error("--report=<report.json> of find-improvements.ts is needed");
  const repo = (await sh("git", ["rev-parse", "--show-toplevel"])).trim();
  mkdirSync(join(repo, ".tmp"), { recursive: true });
  const report = JSON.parse(readFileSync(reportFile, "utf8")) as Report;
  const sets = report.sets.map((s) => (s.startsWith("@") ? `@${resolve(s.slice(1))}` : s));
  const only = option("only")?.split(",");
  const holding = report.entries.filter((e) => e.verdict === "real" && (!only || only.includes(e.key)));
  const seen = new Set<string>();
  for (const [i, entry] of holding.entries()) {
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    if (entry.conflict) {
      console.log(`left for a person: ${entry.key}\n    against the guidelines: ${entry.conflict}`);
      continue;
    }
    console.log(`${entry.key}\n    ${await fix(repo, sets, reportFile, entry, i, option("budget") ?? "5")}`);
  }
}
