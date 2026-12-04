/**
 * Parser for pzprjs style puzzle URLs, used by puzz.link, pzplus and pzv.jp.
 *
 *   https://puzz.link/p?slither/10/10/<body>
 *   <pid>/[v:<variant>/][<pflag>/]<cols>/<rows>/<body>
 */
export interface PzprUrl {
  pid: string;
  variant: string;
  pflag: string;
  cols: number;
  rows: number;
  body: string;
  /** `<pid>/...` part, reusable as a query string of pzprjs based sites. */
  query: string;
}

export function parsePzprUrl(input: string): PzprUrl | null {
  let text = input.trim();
  const hashIndex = text.indexOf("#");
  if (hashIndex >= 0) text = text.slice(0, hashIndex);
  const queryIndex = text.indexOf("?");
  if (queryIndex >= 0) text = text.slice(queryIndex + 1);
  text = text.replace(/^(\w+=\w*&)+/, "");

  const parts = text.split("/");
  const pid = parts.shift();
  if (!pid || !/^[\w-]+$/.test(pid)) return null;

  let variant = "";
  if (parts[0]?.startsWith("v:")) {
    variant = parts.shift()!.slice(2);
  }
  let pflag = "";
  if (parts[0] !== undefined && parts[0] !== "" && Number.isNaN(Number(parts[0]))) {
    pflag = parts.shift()!;
  }
  const cols = Number(parts.shift());
  const rows = Number(parts.shift());
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols <= 0 || rows <= 0) return null;
  return { pid, variant, pflag, cols, rows, body: parts.join("/"), query: text };
}

/** pzprjs `decodeNumber16`: returns clue values per cell (-1: none, -2: "?"). */
export function decodeNumber16(body: string, length: number): number[] {
  const result = new Array<number>(length).fill(-1);
  let c = 0;
  let i = 0;
  while (i < body.length && c < length) {
    const ca = body[i];
    if (/[0-9a-f]/.test(ca)) {
      result[c++] = parseInt(ca, 16);
      i += 1;
    } else if (ca === "-") {
      result[c++] = parseInt(body.substr(i + 1, 2), 16);
      i += 3;
    } else if (ca === "+") {
      result[c++] = parseInt(body.substr(i + 1, 3), 16);
      i += 4;
    } else if (ca === "=") {
      result[c++] = parseInt(body.substr(i + 1, 3), 16) + 4096;
      i += 4;
    } else if (ca === "%" || ca === "@") {
      result[c++] = parseInt(body.substr(i + 1, 3), 16) + 8192;
      i += 4;
    } else if (ca === ".") {
      result[c++] = -2;
      i += 1;
    } else if (ca >= "g" && ca <= "z") {
      c += parseInt(ca, 36) - 15;
      i += 1;
    } else {
      i += 1;
    }
  }
  return result;
}

/** pzprjs `decode4Cell`: clue values 0-4 per cell (-1: none, -2: "?"). */
export function decode4Cell(body: string, length: number): number[] {
  const result = new Array<number>(length).fill(-1);
  let c = 0;
  for (let i = 0; i < body.length && c < length; i++) {
    const ca = body[i];
    if (ca >= "0" && ca <= "4") {
      result[c] = parseInt(ca, 16);
    } else if (ca >= "5" && ca <= "9") {
      result[c] = parseInt(ca, 16) - 5;
      c += 1;
    } else if (ca >= "a" && ca <= "e") {
      result[c] = parseInt(ca, 16) - 10;
      c += 2;
    } else if (ca >= "g" && ca <= "z") {
      c += parseInt(ca, 36) - 16;
    } else if (ca === ".") {
      result[c] = -2;
    }
    c += 1;
  }
  return result;
}

export function encodeNumber16(values: number[]): string {
  let out = "";
  let count = 0;
  const flush = () => {
    while (count > 0) {
      const n = Math.min(count, 20);
      out += (n + 15).toString(36);
      count -= n;
    }
  };
  for (const v of values) {
    if (v === -1) {
      count++;
      continue;
    }
    flush();
    if (v === -2) out += ".";
    else if (v < 16) out += v.toString(16);
    else if (v < 256) out += "-" + v.toString(16).padStart(2, "0");
    else out += "+" + v.toString(16).padStart(3, "0");
  }
  flush();
  return out;
}

export function encode4Cell(values: number[]): string {
  let out = "";
  let count = 0;
  const flush = () => {
    while (count > 0) {
      const n = Math.min(count, 20);
      out += (n + 15).toString(36);
      count -= n;
    }
  };
  for (let c = 0; c < values.length; c++) {
    const v = values[c];
    if (v === -1) {
      count++;
      continue;
    }
    flush();
    if (v === -2) {
      out += ".";
    } else if (c + 1 < values.length && values[c + 1] !== -1) {
      out += v.toString(16);
    } else if (c + 2 < values.length && values[c + 2] !== -1) {
      out += (v + 5).toString(16);
      c += 1;
    } else {
      out += (v + 10).toString(16);
      c += 2;
    }
  }
  flush();
  return out;
}

export interface Borders {
  /** Borders between (r, c) and (r, c + 1), index `r * (cols - 1) + c`. */
  vertical: boolean[];
  /** Borders between (r, c) and (r + 1, c), index `r * cols + c`. */
  horizontal: boolean[];
}

/** pzprjs `decodeBorder`. Returns the borders and the rest of the body. */
export function decodeBorder(body: string, cols: number, rows: number): Borders & { rest: string } {
  const read = (start: number, count: number): { bits: boolean[]; end: number } => {
    const chars = Math.ceil(count / 5);
    const bits: boolean[] = [];
    for (let i = 0; i < chars; i++) {
      const value = parseInt(body[start + i] ?? "0", 32) || 0;
      for (let w = 4; w >= 0 && bits.length < count; w--) bits.push((value & (1 << w)) !== 0);
    }
    return { bits, end: start + chars };
  };
  const vertical = read(0, (cols - 1) * rows);
  const horizontal = read(vertical.end, cols * (rows - 1));
  return { vertical: vertical.bits, horizontal: horizontal.bits, rest: body.slice(horizontal.end) };
}

export function encodeBorder({ vertical, horizontal }: Borders): string {
  const write = (bits: boolean[]): string => {
    let out = "";
    for (let i = 0; i < bits.length; i += 5) {
      let value = 0;
      for (let w = 0; w < 5; w++) if (bits[i + w]) value |= 1 << (4 - w);
      out += value.toString(32);
    }
    return out;
  };
  return write(vertical) + write(horizontal);
}
