import { describe, expect, it } from "vitest";
import { lightUp } from "../src/puzzles/lightup/index.ts";
import { LIGHT, NONE } from "../src/puzzles/lightup/model.ts";
import { lightUpExample } from "../src/puzzles/lightup/techniques.ts";

function found(id: string, rows: string[]) {
  const { problem, state } = lightUpExample(rows, []);
  return [...lightUp.techniques.find((t) => t.id === id)!.find(problem, state)];
}

describe("light up ways followed to the numbers near them", () => {
  it("rule out a cell lit whichever way the lights go, telling the number that makes it so", () => {
    const [deduction] = found("lightup.number-ways", ["..1..", "..1..", "..#..", "....."]);
    expect(deduction.changes).toEqual([11, 16].map((index) => ({ layer: "cells", index, value: NONE })));
    expect(deduction.message).toBe("A の 1 のまわりに電球を置く方法は 2 通りあり、どちらでも ? は同じになります");
    expect(deduction.cases!.map((c) => c.message)).toEqual([
      "? は電球の光が届くので、電球を置けません",
      "B の 1 のまわりで電球を置けるのは残りの 1 マスだけになるので、そこに電球を置きます。? は電球の光が届くので、電球を置けません",
    ]);
  });

  it("show only the ways that break a rule where one way is left", () => {
    const deduction = found("lightup.lighter-ways", [".....", "1..2.", "....#", "..#.."]).find((d) => d.message.includes("1 通りだけ"))!;
    expect(deduction.changes).toEqual([{ layer: "cells", index: 9, value: LIGHT }]);
    expect(deduction.message).toBe("? を照らす電球の置き方は 2 通りですが、1 通りはルールに反するので、残るのは 1 通りだけです");
    expect(deduction.cases!.map((c) => c.message)).toEqual([
      "B の 2 のまわりで電球を置けるのは残りの 2 マスだけになるので、すべてに電球を置きます。すると、ほかの数字のまわりに電球を置ける場所が足りなくなります",
    ]);
  });
});
