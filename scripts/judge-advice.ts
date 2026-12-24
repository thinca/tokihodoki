/**
 * Asks Claude whether each suggestion of `rediscover.ts --advice --flags=<file>` or
 * `check-hints.ts --flags=<file>` holds for a player, from the boards and hints it rests on,
 * and tells those that hold apart from the noise.
 *
 * With `--cli`, it asks through the Claude Code CLI (`claude -p`) under its login instead of the API.
 *
 *   node scripts/judge-advice.ts [--cli] <flags file>...
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";

export interface FlagRecord {
  kind: "shared" | "more" | "long" | "early" | "reason" | "independent" | "needless" | "shorter" | "easier" | "follows" | "incomplete" | "repeat" | "review";
  line: string;
  cases: string[];
}

export interface Verdict {
  verdict: "real" | "noise";
  reason: string;
  suggestion: string;
  /** The judgment of `docs/hint-guidelines.md` that the suggestion or its fix would go against, if any, which a person should weigh. */
  conflict: string;
}

/** The judgments made so far on how hints are written. */
export const GUIDELINES = readFileSync(new URL("../docs/hint-guidelines.md", import.meta.url), "utf8");

const PROMPT = `あなたはペンシルパズルのヒントアプリの開発を手伝うレビュアーです。アプリは手筋ごとにヒントを出し、ヒントは盤面上の要素を A・B などのラベルで、決まる要素を ? で示しながら、推論を日本語の文で説明します。

ヒントの改善点を探す解析器が、制約モデルでヒントの推論をたどり直した結果や、仮定のヒントの手順を調べ直した結果から、次の種類の指摘を出します。解析器は推論の形や手数を機械的に比べるので、プレイヤーには別の推論に見えるものを同じとみなしたり、たまたま形が合っただけのものを拾ったりします。あなたの仕事は、示された盤面とヒントを読み、指摘がプレイヤーにとって本当に改善点か（real）、解析器の雑音か（noise）を判定することです。

- more（同じ推論で決まるマスのまとめ）: ヒントが決める要素（盤面の ?）のほかに、同じ推論で決まると解析器が言う要素（盤面の +）がある、という指摘です。そのヒントの推論を理解したプレイヤーが、同じ理由のまま + も決まると自然に気づくなら real です。たとえば、同じ連鎖・同じ橋・同じ部屋の置き方から、ヒントと同じ理屈で + も決まる場合です。+ が別の手がかり（別の島や部屋の数字など）から決まる場合、ヒントの推論に手順を足さないと決まらない場合、ずっと易しい別の手筋で決まるだけの場合は noise です。+ をあとで決めるヒントも参考に示します。
- shared（同じ原理の手筋）: 別々の手筋のヒントが、解析器では同じ形の推論になった、という指摘です。プレイヤーから見ても同じ原理で、一方を他方の一例として説明したり統合したりすると理解が深まるなら real です。解析器の抽象化でたまたま形が一致しただけで、プレイヤーの考え方が違うなら noise です。
- long（長すぎる説明）: 同じ形の推論について、ある手筋のヒントが別の手筋のヒントよりずっと長い、という指摘です。長い方が同じことを冗長に言っている（言い換えの繰り返し、一文で言えることを分けている、不要な前置きがある）なら real です。長い方がより多くの推論を説明する必要があって長いなら noise です。
- early（矛盾のあとも続く仮定）: 仮定のヒントが、途中の手でもう盤面がルールを破っているのに、そのあとも手を続けている、という指摘です。指摘された手のあとの盤面が、プレイヤーに見てわかる形でルールを破っているなら real です。破っていることを確かめるのに場合分けや追加の推論が要るなら noise です。
- reason（矛盾の理由の取り違え）: early と同じく途中で矛盾しているうえに、ヒントが最後に示す矛盾の理由が、途中で先に起きた矛盾とは別のものになっている、という指摘です。判定の基準は early と同じです。
- independent（仮定によらない手）: 仮定のヒントの手順のうち、指摘された手は仮定をしなくても今の盤面で導ける、という指摘です。その手が本当に仮定前の盤面で決まるなら、仮定より先にふつうのヒントとして示すべきなので real です。示された盤面で見ると仮定や前の手が要るなら noise です。
- needless（要らない手）: 仮定のヒントの手順のうち、指摘された手を抜いても、残りの手がそのまま導けて同じように矛盾に着く、という指摘です。その手がなくてもプレイヤーが残りの手順を追えるなら real です。その手があるほうが盤面が読みやすくなる（次の手の理由が目に見える、手を置いた直後に誰もが書き込む印である、など）なら noise です。
- easier（易しい手筋で決まる部分）: 手筋のヒントが決める要素の一部を、もっと易しい手筋でも同じ盤面で決められる、という指摘です。易しい手筋で決まる部分を、難しい手筋のヒントで一緒に決めていて、プレイヤーにはそちらを先に（または別に）示すほうがわかりやすいなら real です。難しい手筋のヒントの推論にその部分が欠かせない、易しい手筋が決めるのは別の理由による同じ値で、どちらで決めても読み方が変わらない、といった場合は noise です。
- follows（直前の手のおかげという誤り）: ヒントが「直前の手によって、枠で囲んだところが進められるようになりました」と言っているのに、直前の手を戻した盤面でも同じ手筋で同じことが決まる、という指摘です。直前の手がなくても同じ推論が成り立つなら、その一文は事実と違うので real です。直前の手が推論の見え方を大きく変えていて、その一文がプレイヤーの助けになるなら noise です。
- incomplete（決めきっていない）: ヒントを盤面に反映した直後に、同じ手筋がヒントと同じ理由の要素だけで、さらに要素を決められる、という指摘です。ヒントの推論を理解したプレイヤーが、同じ理由でその要素も決まると自然に気づくなら、同じヒントで決めるべきなので real です。理由の要素は同じでも推論が実際には別物で、次のヒントとして示すほうがわかりやすいなら noise です。
- repeat（続けて同じ理由）: 直前のヒントと同じ手筋・同じ理由の要素で、次のヒントも決めている、という指摘です。直前のヒントを理解したプレイヤーが、同じ理由で次の分も決まると自然に気づくなら、1 つのヒントにまとめるべきなので real です。直前のヒントで決めたことが新しい理由になっていて、推論が実際には違うなら noise です。
- review（読み手の指摘）: 解析器ではなく、別のレビュアーがヒントを読んで挙げた問題です。示された盤面とヒントの文に照らして、その指摘が正しく、直すとプレイヤーにとってよくなるなら real です。盤面を読み違えている、ヒントの文を取り違えている、好みの問題にすぎない、といった場合は noise です。
- shorter（短くできる仮定）: 同じ仮定からもっと少ない手で、または別の場所を仮定するともっと少ない手で矛盾に着ける、という指摘です。短い方の手順がプレイヤーにとって自然に追えるもので、短い方を示すほうがわかりやすいなら real です。短い方が見つけにくい場所の仮定である、使う手筋が難しい、手数は少なくても一手ずつの推論がずっと重い、といった理由で長い方が追いやすいなら noise です。

判定は、示された盤面とヒントの文だけを根拠にしてください。reason には、判定の決め手を、盤面の位置やヒントの文を引いて日本語で簡潔に書いてください。suggestion には、real ならヒントをどう直すとよいかを日本語で 1〜2 文で、noise なら解析器がどういう場合を指摘しないようにするとよいかを日本語で 1〜2 文で書いてください。

最後に、これまでの判断をまとめたヒントの指針を示します。判定と直し方は指針に沿わせてください。指摘を real とすることや直し方が、指針のどれかの判断と食い違う場合（指針が良しとしている書き方を改めることになる、指針が求めていることをやめることになる、など）は、conflict に食い違う指針の項目と理由を日本語で書いてください。食い違わなければ conflict は空文字にしてください。食い違う場合は人が判断するので、無理にどちらかに寄せる必要はありません。`;

// The judgments made so far, so that a suggestion is weighed against them rather than turning one back.
const SYSTEM = `${PROMPT}\n\n${GUIDELINES}`;

const SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["real", "noise"] },
    reason: { type: "string" },
    suggestion: { type: "string" },
    conflict: { type: "string" },
  },
  required: ["verdict", "reason", "suggestion", "conflict"],
  additionalProperties: false,
};

let client: Anthropic | null = null;

function viaCli<T>(system: string, schema: object, content: string): Promise<T | string> {
  const args = ["-p", "--model", "claude-opus-5-5", "--effort", "high", "--tools", "", "--system-prompt", system, "--output-format", "json", "--json-schema", JSON.stringify(schema)];
  return new Promise((resolve) => {
    const child = execFile("claude", args, { maxBuffer: 1 << 26 }, (error, stdout) => {
      if (error) return resolve(`failed: ${error.message}`);
      const result = JSON.parse(stdout) as { is_error: boolean; result: string; structured_output?: T };
      resolve(result.is_error || !result.structured_output ? `failed: ${result.result}` : result.structured_output);
    });
    child.stdin!.end(content);
  });
}

/** Claude's answer in the shape of `schema`, through the API or with `cli` the Claude Code CLI, or why there is none. */
export async function ask<T>(system: string, schema: object, content: string, cli: boolean): Promise<T | string> {
  if (cli) return viaCli<T>(system, schema, content);
  try {
    client ??= new Anthropic();
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "high", format: { type: "json_schema", schema: schema as Record<string, unknown> } },
      system,
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") return `refused: ${response.stop_details?.explanation ?? ""}`;
    const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    return JSON.parse(text) as T;
  } catch (error) {
    // An answer cut off or a request that failed must not lose those had before.
    return `failed: ${error instanceof Error ? error.message : error}`;
  }
}

function judge(flag: FlagRecord, cli: boolean): Promise<Verdict | string> {
  const content = [`指摘の種類: ${flag.kind}`, `解析器の指摘: ${flag.line.trim()}`, ...flag.cases.map((c, i) => `--- 例 ${i + 1} ---\n${c}`)].join("\n\n");
  return ask<Verdict>(SYSTEM, SCHEMA, content, cli);
}

/** The verdict on each flag, or why there is none. */
export async function judgeAll(flags: FlagRecord[], cli: boolean): Promise<(Verdict | string)[]> {
  // A few at a time, as each CLI call is a process of its own.
  const verdicts: (Verdict | string)[] = [];
  for (let i = 0; i < flags.length; i += 4) verdicts.push(...(await Promise.all(flags.slice(i, i + 4).map((flag) => judge(flag, cli)))));
  return verdicts;
}

export function readFlags(file: string): FlagRecord[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as FlagRecord);
}

/** The flags judged so, each with the reason and the fix. */
export function verdictLines(flags: FlagRecord[], verdicts: (Verdict | string)[], verdict: Verdict["verdict"]): string[] {
  return flags.flatMap((flag, i) => {
    const v = verdicts[i];
    return typeof v !== "string" && v.verdict === verdict ? [`  [${flag.kind}] ${flag.line.trim()}\n      ${v.reason}\n      → ${v.suggestion}${v.conflict ? `\n      ! against the guidelines: ${v.conflict}` : ""}`] : [];
  });
}

if (import.meta.main) {
  const flags = process.argv.slice(2).filter((a) => !a.startsWith("--")).flatMap(readFlags);
  const verdicts = await judgeAll(flags, process.argv.includes("--cli"));
  for (const verdict of ["real", "noise"] as const) console.log([`\n${verdict}:`, ...verdictLines(flags, verdicts, verdict)].join("\n"));
  const failed = flags.flatMap((flag, i) => (typeof verdicts[i] === "string" ? [`  [${flag.kind}] ${flag.line.trim()}: ${verdicts[i]}`] : []));
  if (failed.length) console.log(`\nnot judged:\n${failed.join("\n")}`);
}
