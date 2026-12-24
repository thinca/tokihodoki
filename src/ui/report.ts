declare const __APP_VERSION__: string;

export const REPOSITORY_URL = "https://github.com/thinca/tokihodoki";

/** The hash of the commit the page was built from, with "-dirty" when the files differed from it. */
export const APP_VERSION = __APP_VERSION__;

/** GitHub refuses addresses of about 8 KB, which leaves this much for the error as written in one. */
const LONGEST_ERROR_IN_URL = 4000;

export interface ReportedHint {
  /** Where the hint was, as the panel tells it. */
  level: string;
  title: string;
}

function issueUrl(title: string, sections: [heading: string, text: string][]): string {
  const body = sections.map(([heading, text]) => `### ${heading}\n\n${text}\n`).join("\n");
  return `${REPOSITORY_URL}/issues/new?${new URLSearchParams({ title, body })}`;
}

function fittingUrl(error: string): string {
  let text = error;
  while (new URLSearchParams({ text }).toString().length > LONGEST_ERROR_IN_URL) text = text.slice(0, Math.floor(text.length * 0.9));
  return text;
}

export function hintReportUrl(puzzle: string, boardUrl: string, hint: ReportedHint): string {
  return issueUrl(`${puzzle}のヒント: `, [
    ["どこがわかりにくいか、どうなるとよいか", ""],
    ["盤面とヒント", `${boardUrl}\n\n${hint.level}: ${hint.title}`],
    ["バージョン", APP_VERSION],
  ]);
}

export function bugReportUrl(boardUrl: string | null, browser: string, error?: string): string {
  return issueUrl("不具合: ", [
    ["何をしたら、どうなったか", ""],
    ...(boardUrl ? [["盤面", boardUrl] satisfies [string, string]] : []),
    ...(error ? [["エラー", `\`\`\`\n${fittingUrl(error)}\n\`\`\``] satisfies [string, string]] : []),
    ["バージョン", APP_VERSION],
    ["ブラウザ", browser],
  ]);
}

/**
 * The text of an error the page did not expect, or null for one that is not of the page: those of
 * browser extensions, and the notice that a ResizeObserver goes on in the next frame.
 */
export function unexpectedError(event: { message: string; filename: string; error: unknown }, origin: string): string | null {
  if (event.message.startsWith("ResizeObserver loop")) return null;
  if (!event.error || (event.filename && !event.filename.startsWith(origin))) return null;
  return describeError(event.error);
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const what = `${error.name}: ${error.message}`;
  // Only some browsers start the stack with the message.
  return error.stack ? (error.stack.startsWith(what) ? error.stack : `${what}\n${error.stack}`) : what;
}
