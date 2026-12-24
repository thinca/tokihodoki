const SVG_NS = "http://www.w3.org/2000/svg";

type Attrs = Record<string, string | number>;

/** In cell units, short enough for a drag not to step over a side or a corner it passes. */
const DRAG_STEP = 0.1;

/** The way of a drag from the first of the points on, which a fast pointer is seen at only now and then. */
export function dragPath([from, ...points]: { x: number; y: number }[]): { x: number; y: number }[] {
  return points.flatMap((to, i) => {
    const { x, y } = i === 0 ? from : points[i - 1];
    const steps = Math.ceil(Math.hypot(to.x - x, to.y - y) / DRAG_STEP);
    return Array.from({ length: steps }, (_, s) => ({ x: x + ((to.x - x) * (s + 1)) / steps, y: y + ((to.y - y) * (s + 1)) / steps }));
  });
}

/** Draws into an SVG element using cell units as coordinates. */
export class SvgBuilder {
  readonly root: SVGSVGElement;
  readonly unit: number;
  readonly margin: number;
  private readonly content: SVGGElement;
  private stack: SVGElement[];

  constructor(cols: number, rows: number, unit = 48, margin = 0.6) {
    this.unit = unit;
    this.margin = margin;
    this.root = document.createElementNS(SVG_NS, "svg");
    const width = (cols + margin * 2) * unit;
    const height = (rows + margin * 2) * unit;
    this.root.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.root.setAttribute("width", String(width));
    this.root.setAttribute("height", String(height));
    this.content = document.createElementNS(SVG_NS, "g");
    this.content.setAttribute("transform", `translate(${margin * unit} ${margin * unit})`);
    this.root.appendChild(this.content);
    this.stack = [this.content];
  }

  clear(): void {
    this.content.replaceChildren();
    this.stack = [this.content];
  }

  /** Converts client coordinates to cell units. */
  toBoard(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.root.getBoundingClientRect();
    const viewBox = this.root.viewBox.baseVal;
    const scale = viewBox.width / rect.width;
    return {
      x: ((clientX - rect.left) * scale) / this.unit - this.margin,
      y: ((clientY - rect.top) * scale) / this.unit - this.margin,
    };
  }

  group(className: string, body: () => void): SVGElement {
    const g = this.element("g", { class: className });
    this.stack.push(g);
    try {
      body();
    } finally {
      this.stack.pop();
    }
    return g;
  }

  rect(x: number, y: number, w: number, h: number, attrs: Attrs = {}): SVGElement {
    return this.element("rect", { x: x * this.unit, y: y * this.unit, width: w * this.unit, height: h * this.unit, ...attrs });
  }

  line(x1: number, y1: number, x2: number, y2: number, attrs: Attrs = {}): SVGElement {
    const u = this.unit;
    return this.element("line", { x1: x1 * u, y1: y1 * u, x2: x2 * u, y2: y2 * u, ...attrs });
  }

  circle(cx: number, cy: number, r: number, attrs: Attrs = {}): SVGElement {
    const u = this.unit;
    return this.element("circle", { cx: cx * u, cy: cy * u, r: r * u, ...attrs });
  }

  polygon(points: [number, number][], attrs: Attrs = {}): SVGElement {
    return this.element("polygon", { points: points.map(([x, y]) => `${x * this.unit},${y * this.unit}`).join(" "), ...attrs });
  }

  text(x: number, y: number, content: string, attrs: Attrs = {}): SVGElement {
    const u = this.unit;
    const el = this.element("text", {
      x: x * u,
      y: y * u,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      ...attrs,
    });
    el.textContent = content;
    return el;
  }

  /** Draws an "×" mark centered at the given point. */
  cross(cx: number, cy: number, size: number, attrs: Attrs = {}): void {
    this.line(cx - size, cy - size, cx + size, cy + size, attrs);
    this.line(cx - size, cy + size, cx + size, cy - size, attrs);
  }

  private element(name: string, attrs: Attrs): SVGElement {
    const el = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    this.stack[this.stack.length - 1].appendChild(el);
    return el;
  }
}
