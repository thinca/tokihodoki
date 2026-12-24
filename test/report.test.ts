import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_VERSION, bugReportUrl, hintReportUrl, unexpectedError } from "../src/ui/report.ts";

const BOARD = "https://example.com/tokihodoki/?slither/5/5/cbcbcddad#1Ab_-";

function issueOf(url: string): { template: string; title: string; fields: Record<string, string> } {
  const { origin, pathname, searchParams } = new URL(url);
  expect(origin + pathname).toBe("https://github.com/thinca/tokihodoki/issues/new");
  const { template, title, ...fields } = Object.fromEntries(searchParams);
  return { template, title, fields };
}

function fieldsOf(template: string): string[] {
  const form = readFileSync(new URL(`../.github/ISSUE_TEMPLATE/${template}`, import.meta.url), "utf8");
  return [...form.matchAll(/^    id: (\S+)$/gm)].map(([, id]) => id);
}

describe("a report", () => {
  it("on a hint carries the board, which hint it was and the version", () => {
    const { title, fields } = issueOf(hintReportUrl("ましゅ", BOARD, { level: "ヒント 2 / 4", title: "基本ルール「白丸」" }));
    expect(title).toContain("ましゅ");
    expect(fields).toEqual({ board: BOARD, hint: "ヒント 2 / 4: 基本ルール「白丸」", version: APP_VERSION });
  });

  it("on a bug leaves out what is not there", () => {
    const { fields } = issueOf(bugReportUrl(null, "Browser/1"));
    expect(fields).toEqual({ version: APP_VERSION, browser: "Browser/1" });
  });

  it.each([
    ["a hint", hintReportUrl("ましゅ", BOARD, { level: "ヒント 1 / 1", title: "" })],
    ["a bug", bugReportUrl(BOARD, "Browser/1", "broken")],
  ])("on %s fills only fields its form has", (_, url) => {
    const { template, fields } = issueOf(url);
    expect(fieldsOf(template)).toEqual(expect.arrayContaining(Object.keys(fields)));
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
