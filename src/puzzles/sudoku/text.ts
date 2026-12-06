import { encodeNumber16 } from "../../core/pzpr-url.ts";

/** Digits, "." or "0" for blanks, and the separators solvers print grids with. */
const GRID_TEXT = /^[0-9.\s|+\-]+$/;

/**
 * Reads a sudoku written as 81 characters, row by row, on one line or several, and returns it as a
 * pzprjs query. In a URL, the 81 characters are looked for in its parameters and path.
 */
export function sudokuQueryFromText(input: string): string | null {
  for (const candidate of candidates(input.trim())) {
    if (!GRID_TEXT.test(candidate)) continue;
    const cells = candidate.replace(/[^0-9.]/g, "");
    if (cells.length !== 81) continue;
    const clues = [...cells].map((ch) => (ch === "." || ch === "0" ? -1 : Number(ch)));
    return `sudoku/9/9/${encodeNumber16(clues)}`;
  }
  return null;
}

function candidates(text: string): string[] {
  if (!/^https?:\/\//.test(text)) return [text];
  try {
    const url = new URL(text);
    return [...url.searchParams.values(), ...url.pathname.split("/"), url.hash.slice(1)];
  } catch {
    return [];
  }
}
