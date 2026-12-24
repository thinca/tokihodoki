export interface Point {
  x: number;
  y: number;
}

const MAX_SCALE = 4;
/** Pinching back close to the original size snaps to it, as exactly 1 is hard to hit by hand. */
const SNAP_SCALE = 1.05;

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Enlarges the board with two fingers on touch screens, where one finger is taken by input and the
 * page itself cannot be pinched over the board. The board grows inside its container, which keeps
 * its size and scrolls, and the point between the fingers stays under them. Pinching it back
 * restores the original size; a button for that would cover the board.
 */
export class BoardZoom {
  scale = 1;
  private container: HTMLElement;
  private board: SVGSVGElement;
  /** Width of the board at the original size. */
  private baseWidth = 0;
  private start: { scale: number; distance: number; fx: number; fy: number } | null = null;

  constructor(container: HTMLElement, board: SVGSVGElement) {
    this.container = container;
    this.board = board;
  }

  begin(a: Point, b: Point): void {
    const rect = this.board.getBoundingClientRect();
    const mid = midpoint(a, b);
    this.start = { scale: this.scale, distance: distance(a, b), fx: (mid.x - rect.left) / rect.width, fy: (mid.y - rect.top) / rect.height };
  }

  move(a: Point, b: Point): void {
    const start = this.start;
    if (!start || start.distance === 0) return;
    const scale = Math.min(MAX_SCALE, (start.scale * distance(a, b)) / start.distance);
    this.apply(scale < SNAP_SCALE ? 1 : scale);
    const rect = this.board.getBoundingClientRect();
    const mid = midpoint(a, b);
    this.container.scrollLeft += rect.left + start.fx * rect.width - mid.x;
    this.container.scrollTop += rect.top + start.fy * rect.height - mid.y;
  }

  /**
   * Scrolls an enlarged board so that the box, in client coordinates, comes into view, centered,
   * unless it is in view already.
   */
  reveal(box: { left: number; top: number; right: number; bottom: number }): void {
    if (this.scale === 1) return;
    const view = this.container.getBoundingClientRect();
    if (box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom) return;
    this.container.scrollBy({
      left: (box.left + box.right) / 2 - (view.left + view.right) / 2,
      top: (box.top + box.bottom) / 2 - (view.top + view.bottom) / 2,
      behavior: "smooth",
    });
  }

  reset(): void {
    this.start = null;
    this.apply(1);
  }

  private apply(scale: number): void {
    const zoomed = scale > 1;
    if (zoomed && this.scale === 1) this.holdSize();
    this.scale = scale;
    this.container.classList.toggle("zoomed", zoomed);
    this.board.style.width = zoomed ? `${this.baseWidth * scale}px` : "";
    if (!zoomed) this.sizeContainer("", "");
  }

  /** Fixes the size of the container, which would grow along with the board. */
  private holdSize(): void {
    this.baseWidth = this.board.getBoundingClientRect().width;
    const { width, height } = this.container.getBoundingClientRect();
    this.sizeContainer(`${width}px`, `${height}px`);
  }

  private sizeContainer(width: string, height: string): void {
    this.container.style.width = width;
    this.container.style.height = height;
  }
}
