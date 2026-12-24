export type ElementKind = "cell" | "edge" | "vertex";

/** Larger boards than any puzzle has would hang the page or run out of memory. */
const MAX_CELLS = 40_000;

/** A line from (x1, y1) to (x2, y2) in cell units. */
export type Segment = [x1: number, y1: number, x2: number, y2: number];

/**
 * Rectangular grid geometry.
 *
 * Edge indices: horizontal edges first (`(rows + 1) * cols`, row-major,
 * edge `r * cols + c` is the top edge of cell (r, c)), then vertical edges
 * (`rows * (cols + 1)`, edge `H + r * (cols + 1) + c` is the left edge of
 * cell (r, c)).
 */
export class Grid {
  readonly cols: number;
  readonly rows: number;
  readonly cellCount: number;
  readonly hEdgeCount: number;
  readonly edgeCount: number;
  readonly vertexCount: number;

  readonly cellNeighbors: readonly (readonly number[])[];
  /** [top, bottom, left, right] */
  readonly cellEdges: readonly (readonly [number, number, number, number])[];
  /** [top-left, top-right, bottom-left, bottom-right] */
  readonly cellVertices: readonly (readonly [number, number, number, number])[];
  readonly edgeVertices: readonly (readonly [number, number])[];
  readonly edgeCells: readonly (readonly number[])[];
  readonly vertexEdges: readonly (readonly number[])[];
  readonly vertexCells: readonly (readonly number[])[];

  constructor(cols: number, rows: number) {
    if (cols * rows > MAX_CELLS) throw new Error(`盤面が大きすぎます（${MAX_CELLS} マスまで）。`);
    this.cols = cols;
    this.rows = rows;
    this.cellCount = cols * rows;
    this.hEdgeCount = (rows + 1) * cols;
    this.edgeCount = this.hEdgeCount + rows * (cols + 1);
    this.vertexCount = (rows + 1) * (cols + 1);

    const cellNeighbors: number[][] = [];
    const cellEdges: [number, number, number, number][] = [];
    const cellVertices: [number, number, number, number][] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const n: number[] = [];
        if (r > 0) n.push(this.cell(r - 1, c));
        if (r < rows - 1) n.push(this.cell(r + 1, c));
        if (c > 0) n.push(this.cell(r, c - 1));
        if (c < cols - 1) n.push(this.cell(r, c + 1));
        cellNeighbors.push(n);
        cellEdges.push([this.hEdge(r, c), this.hEdge(r + 1, c), this.vEdge(r, c), this.vEdge(r, c + 1)]);
        cellVertices.push([this.vertex(r, c), this.vertex(r, c + 1), this.vertex(r + 1, c), this.vertex(r + 1, c + 1)]);
      }
    }

    const edgeVertices: [number, number][] = [];
    const edgeCells: number[][] = [];
    const vertexEdges: number[][] = Array.from({ length: this.vertexCount }, () => []);
    for (let e = 0; e < this.edgeCount; e++) {
      const { r, c, horizontal } = this.edgePosition(e);
      const vs: [number, number] = horizontal
        ? [this.vertex(r, c), this.vertex(r, c + 1)]
        : [this.vertex(r, c), this.vertex(r + 1, c)];
      edgeVertices.push(vs);
      vertexEdges[vs[0]].push(e);
      vertexEdges[vs[1]].push(e);
      const cs: number[] = [];
      if (horizontal) {
        if (r > 0) cs.push(this.cell(r - 1, c));
        if (r < rows) cs.push(this.cell(r, c));
      } else {
        if (c > 0) cs.push(this.cell(r, c - 1));
        if (c < cols) cs.push(this.cell(r, c));
      }
      edgeCells.push(cs);
    }

    const vertexCells: number[][] = [];
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const cs: number[] = [];
        for (const [dr, dc] of [[-1, -1], [-1, 0], [0, -1], [0, 0]]) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) cs.push(this.cell(rr, cc));
        }
        vertexCells.push(cs);
      }
    }

    this.cellNeighbors = cellNeighbors;
    this.cellEdges = cellEdges;
    this.cellVertices = cellVertices;
    this.edgeVertices = edgeVertices;
    this.edgeCells = edgeCells;
    this.vertexEdges = vertexEdges;
    this.vertexCells = vertexCells;
  }

  cell(r: number, c: number): number {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return -1;
    return r * this.cols + c;
  }

  cellPosition(i: number): { r: number; c: number } {
    return { r: Math.floor(i / this.cols), c: i % this.cols };
  }

  hEdge(r: number, c: number): number {
    if (r < 0 || r > this.rows || c < 0 || c >= this.cols) return -1;
    return r * this.cols + c;
  }

  vEdge(r: number, c: number): number {
    if (r < 0 || r >= this.rows || c < 0 || c > this.cols) return -1;
    return this.hEdgeCount + r * (this.cols + 1) + c;
  }

  edgePosition(e: number): { r: number; c: number; horizontal: boolean } {
    if (e < this.hEdgeCount) {
      return { r: Math.floor(e / this.cols), c: e % this.cols, horizontal: true };
    }
    const i = e - this.hEdgeCount;
    return { r: Math.floor(i / (this.cols + 1)), c: i % (this.cols + 1), horizontal: false };
  }

  edgeSegment(e: number): Segment {
    const { r, c, horizontal } = this.edgePosition(e);
    return horizontal ? [c, r, c + 1, r] : [c, r, c, r + 1];
  }

  vertex(r: number, c: number): number {
    if (r < 0 || r > this.rows || c < 0 || c > this.cols) return -1;
    return r * (this.cols + 1) + c;
  }

  vertexPosition(v: number): { r: number; c: number } {
    return { r: Math.floor(v / (this.cols + 1)), c: v % (this.cols + 1) };
  }

  /** Edge shared by two orthogonally adjacent cells, or -1. */
  edgeBetween(a: number, b: number): number {
    const pa = this.cellPosition(a);
    const pb = this.cellPosition(b);
    if (pa.r === pb.r && Math.abs(pa.c - pb.c) === 1) return this.vEdge(pa.r, Math.max(pa.c, pb.c));
    if (pa.c === pb.c && Math.abs(pa.r - pb.r) === 1) return this.hEdge(Math.max(pa.r, pb.r), pa.c);
    return -1;
  }

  /** Nearest element of each kind to a point given in cell units. */
  nearestEdge(x: number, y: number): { edge: number; distance: number } {
    const candidates: { edge: number; distance: number }[] = [];
    const r = Math.round(y);
    const c = Math.floor(x);
    const he = this.hEdge(r, c);
    if (he >= 0) candidates.push({ edge: he, distance: Math.hypot(x - (c + 0.5), y - r) });
    const vr = Math.floor(y);
    const vc = Math.round(x);
    const ve = this.vEdge(vr, vc);
    if (ve >= 0) candidates.push({ edge: ve, distance: Math.hypot(x - vc, y - (vr + 0.5)) });
    candidates.sort((a, b) => a.distance - b.distance);
    return candidates[0] ?? { edge: -1, distance: Infinity };
  }

  nearestVertex(x: number, y: number): { vertex: number; distance: number } {
    const r = Math.round(y);
    const c = Math.round(x);
    const v = this.vertex(r, c);
    return { vertex: v, distance: v >= 0 ? Math.hypot(x - c, y - r) : Infinity };
  }

  cellAt(x: number, y: number): number {
    return this.cell(Math.floor(y), Math.floor(x));
  }
}
