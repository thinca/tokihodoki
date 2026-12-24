import { expect, it } from "vitest";
import { findHint } from "../src/core/engine.ts";
import { HintStats } from "../src/core/hint-stats.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState } from "../src/core/types.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { FOLLOWING_TIMEOUT } from "./hint-views.ts";

it("counts the hints by kind and the steps of the assumptions advancing by hints to the end", { timeout: FOLLOWING_TIMEOUT }, () => {
  const problem = slither.decode(parsePzprUrl("?slither/10/10/g3726c11ch71bh617bg1513ci5011125bi2163bg816ch26dh10b6273c")!);
  let state = slither.createState(problem);
  const stats = HintStats.of(slither);
  const lengths: number[] = [];
  let deductions = 0;
  for (;;) {
    const hint = findHint(slither, problem, state);
    if (hint.type !== "deduction" && hint.type !== "hypothesis") {
      expect(hint.type).toBe("solved");
      break;
    }
    stats.add(hint, 0);
    const changes = hint.type === "deduction" ? hint.deduction.changes : hint.hypothesis.conclusion;
    if (hint.type === "deduction") deductions++;
    else lengths.push(hint.hypothesis.steps.length + 1);
    state = cloneState(state);
    for (const ch of changes) state[ch.layer][ch.index] = ch.value;
  }
  expect(lengths.length).toBeGreaterThan(0);
  const lines = stats.lines();
  const total = lengths.reduce((sum, v) => sum + v, 0);
  expect(lines[0]).toMatch(new RegExp(`^ヒント ${deductions + lengths.length} 回（手筋 ${deductions} 回、うち定石 \\d+ 回／仮置き ${lengths.length} 回）$`));
  expect(lines[1]).toBe(`仮置きの手数: 合計 ${total}、最大 ${Math.max(...lengths)}、平均 ${(total / lengths.length).toFixed(1)}`);
  expect(lines.at(-1)).toBe("探索時間: 合計 0.0 秒、最長 0.0 秒");
});

it("tells there were no assumptions before any hint", () => {
  expect(HintStats.of(slither).lines()).toEqual([
    "ヒント 0 回（手筋 0 回、うち定石 0 回／仮置き 0 回）",
    "仮置きの手数: なし",
    "決めた要素: 手筋で 0、仮置きの結論で 0",
    "使った手筋: 0 種類",
    "探索時間: 合計 0.0 秒、最長 0.0 秒",
  ]);
});
