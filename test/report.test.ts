import { describe, expect, it } from "vitest";
import { APP_VERSION, bugReportUrl, hintReportUrl, unexpectedError } from "../src/ui/report.ts";

const BOARD = "https://example.com/tokihodoki/?slither/5/5/cbcbcddad#1Ab_-";

function issueOf(url: string): { title: string; body: string } {
  const { origin, pathname, searchParams } = new URL(url);
  expect(origin + pathname).toBe("https://github.com/thinca/tokihodoki/issues/new");
  return { title: searchParams.get("title")!, body: searchParams.get("body")! };
}

describe("a report", () => {
  it("on a hint carries the board, which hint it was and the version", () => {
    const { title, body } = issueOf(hintReportUrl("ましゅ", BOARD, { level: "ヒント 2 / 4", title: "基本ルール「白丸」" }));
    expect(title).toContain("ましゅ");
    for (const part of [BOARD, "ヒント 2 / 4", "基本ルール「白丸」", APP_VERSION]) expect(body).toContain(part);
  });

  it("on a bug leaves out what is not there", () => {
    const { body } = issueOf(bugReportUrl(null, "Browser/1"));
    expect(body).toContain("Browser/1");
    expect(body).not.toContain("### 盤面");
    expect(body).not.toContain("### エラー");
  });

  it("keeps its address short enough for GitHub however long the error is", () => {
    for (const line of ["at step (https://example.com/a.js:1:2)\n", "読み込めませんでした。", "𠮷", " 𠮷"]) {
      expect(bugReportUrl(BOARD, "Browser/1", line.repeat(500)).length).toBeLessThan(8000);
    }
  });

  it("names the commit built", () => {
    expect(APP_VERSION).toMatch(/^([0-9a-f]{40}(-dirty)?|unknown)$/);
  });
});

describe("an error of the page", () => {
  const origin = "https://example.com";
  const error = new Error("broken");
  const at = (filename: string, message = "Uncaught Error: broken") => ({ message, filename, error });

  it("is told from those of extensions and from notices of the browser", () => {
    expect(unexpectedError(at(`${origin}/a.js`), origin)).toContain("Error: broken");
    expect(unexpectedError(at("chrome-extension://abc/a.js"), origin)).toBeNull();
    expect(unexpectedError(at(`${origin}/a.js`, "ResizeObserver loop completed with undelivered notifications."), origin)).toBeNull();
    expect(unexpectedError({ message: "Script error.", filename: "", error: null }, origin)).toBeNull();
  });
});
