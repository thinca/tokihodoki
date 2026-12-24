import type { RawDeduction } from "../core/native.ts";
import type { Deduction, Highlight, Technique, Problem } from "../core/types.ts";
import { LINE } from "./center-lines.ts";
import { labeled, pointTo } from "./common.ts";

/** The technique of the parts of the board few ways lead out of, for puzzles drawing one loop. */
export function pocketTechnique(id: string, difficulty: number): Omit<Technique<Problem>, "find" | "example"> {
  return {
    id,
    name: "出入り口の少ない区画",
    kind: "rule",
    lookFor: "線や × に囲まれて、出入りできる場所が 1、2 か所しかない区画を探してみましょう。",
    description:
      "線は 1 つの輪っかになるので、区画に入った線は必ず出ていきます。出入り口が 1 か所しかなければ、中にある線の端の数で決まります。" +
      "端は 2 個ずつつながるので、奇数なら 1 個が出入り口を通り、偶数なら出入り口には線が通りません。" +
      "出入り口が 2 か所で、区画の中だけで輪っかを閉じられないなら、線は両方を通ります。",
    difficulty,
    onlyTowardKeyChange: true,
  };
}

/** Tells a part the compiled engine found (`pockets`), of cells or of points. */
export function explainPocket(place: "cell" | "vertex") {
  const places = place === "cell" ? "水色のマス" : "水色の点";
  const at = (indices: number[], role: Highlight["role"]): Highlight[] => indices.map((index) => ({ kind: place, index, role }));
  return (_problem: Problem, { facts: [room, ends], changes }: RawDeduction, lookFor: string): Omit<Deduction, "techniqueId" | "changes"> => {
    const pointers = pointTo(lookFor, at(room, "focus"), "枠で囲んだあたりの区画に出入りできる場所を数えてみましょう。");
    if (changes.length === 2) {
      return {
        pointers,
        reasons: at(room, "room"),
        guide: `${places}にこれから線が出入りできるのは ? の 2 か所だけです。${places}の中と外の両方に線を通すには、? がどうなるか考えてみましょう`,
        message: `${places}にこれから線が出入りできるのは ? の 2 か所だけ${ends.length > 0 ? "で、中に端のある線は、どれも両端が中にあります" : "です"}。${places}だけで輪っかを閉じると、外にある線の通る場所が取り残されてしまうので、? の両方に線が通ります`,
        tellsValue: true,
      };
    }
    const count = ends.length;
    const line = changes[0].value === LINE;
    const told =
      count === 0
        ? "? から線が入ると、外へ出られなくなってしまいます"
        : count === 1
          ? "線の端 A は途切れないように、? から外へ出るしかありません"
          : `中には線の端 A が ${count} 個あり、${places}の中では 2 個ずつつながります。${line ? "1 個余るので、その端は ? から外へ出ます" : "? から外へ出る端があると、1 個余ってしまいます"}`;
    return {
      pointers,
      reasons: [...at(room, "room"), ...labeled("A", at(ends, "reason"))],
      guide: `${places}にこれから線が出入りできるのは ? だけです。${count === 0 ? "? から線が入ったらどうなるか" : "中にある線の端 A がどうつながるか考えて、? がどうなるか"}考えてみましょう`,
      message: `${places}にこれから線が出入りできるのは ? だけです。${told}`,
    };
  };
}
