import { bugReportUrl, describeError, unexpectedError } from "./report.ts";

/** Tells of an error that nothing else tells of, with a way to report it. Later ones give way to the first, which often causes them. */
export function showError(error: unknown, boardUrl: string | null): void {
  showErrorText(describeError(error), boardUrl);
}

function showErrorText(text: string, boardUrl: string | null): void {
  const notice = document.getElementById("error-notice")!;
  if (!notice.hidden) return;
  const report = document.getElementById("error-report") as HTMLAnchorElement;
  report.href = bugReportUrl(boardUrl, navigator.userAgent, text);
  notice.hidden = false;
}

export function watchErrors(boardUrl: () => string | null): void {
  const board = () => {
    try {
      return boardUrl();
    } catch {
      return null;
    }
  };
  window.addEventListener("error", (event) => {
    const text = unexpectedError(event, location.origin);
    if (text) showErrorText(text, board());
  });
  window.addEventListener("unhandledrejection", ({ reason }) => showError(reason, board()));
  document.getElementById("error-reload")!.addEventListener("click", () => location.reload());
  document.getElementById("error-close")!.addEventListener("click", () => (document.getElementById("error-notice")!.hidden = true));
}
