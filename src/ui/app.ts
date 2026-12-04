import { findHint, findMistakes, solve, type Hint } from "../core/engine.ts";
import { hintLevels, presentHint, type HintView } from "../core/hint-presenter.ts";
import { parsePzprUrl, type PzprUrl } from "../core/pzpr-url.ts";
import { cloneState, statesEqual, type BoardState, type Change, type Highlight, type InputContext, type Problem, type PuzzleDefinition } from "../core/types.ts";
import { findPuzzleByPzprId, puzzles } from "../puzzles/registry.ts";
import { samples } from "../samples.ts";
import { SvgBuilder } from "./svg.ts";

interface Session {
  def: PuzzleDefinition<Problem>;
  problem: Problem;
  url: PzprUrl;
  state: BoardState;
  undo: BoardState[];
  redo: BoardState[];
  cursor: number | null;
  svg: SvgBuilder;
  solution?: BoardState | null;
}

interface HintSession {
  hint: Hint;
  level: number;
  step?: number;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function $(id: string): HTMLElement {
  return document.getElementById(id)!;
}

export class App {
  private session: Session | null = null;
  private hint: HintSession | null = null;
  private notice: { message: string; highlights: Highlight[] } | null = null;
  private gestureStarted = false;

  start(): void {
    this.setupImport();
    this.setupToolbar();
    this.setupKeyboard();
    const query = location.search.slice(1);
    if (query) this.load(query);
    else this.renderEmpty();
  }

  private setupImport(): void {
    const form = $("import-form") as HTMLFormElement;
    const input = $("import-url") as HTMLInputElement;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (this.load(input.value)) input.value = "";
    });
    const select = $("sample-select") as HTMLSelectElement;
    for (const sample of samples) select.append(el("option", { value: sample.url }, sample.name));
    select.addEventListener("change", () => {
      if (select.value) this.load(select.value);
      select.value = "";
    });
  }

  private setupToolbar(): void {
    $("btn-undo").addEventListener("click", () => this.undo());
    $("btn-redo").addEventListener("click", () => this.redo());
    $("btn-reset").addEventListener("click", () => this.reset());
    $("btn-check").addEventListener("click", () => this.checkAnswer());
    $("btn-mistakes").addEventListener("click", () => this.checkMistakes());
    $("btn-hint").addEventListener("click", () => this.nextHint());
  }

  private setupKeyboard(): void {
    document.addEventListener("keydown", (e) => {
      if (!this.session || (e.target instanceof HTMLElement && e.target.closest("input, textarea, select"))) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        this.redo();
        return;
      }
      if (mod || e.altKey) return;
      const handled = this.withGesture(() => this.session!.def.input.key?.(this.inputContext(), e.key) ?? false);
      if (handled) e.preventDefault();
    });
  }

  load(text: string): boolean {
    const url = parsePzprUrl(text);
    if (!url) {
      alert("URL を読み取れませんでした。");
      return false;
    }
    const def = findPuzzleByPzprId(url.pid);
    if (!def) {
      alert(`「${url.pid}」には対応していません。対応パズル: ${puzzles.map((p) => p.name).join("、")}`);
      return false;
    }
    let problem: Problem;
    try {
      problem = def.decode(url);
    } catch (e) {
      alert(`問題の読み込みに失敗しました: ${e}`);
      return false;
    }
    const svg = new SvgBuilder(problem.grid.cols, problem.grid.rows);
    const state = this.restoreProgress(url, def, problem) ?? def.createState(problem);
    this.session = { def, problem, url, state, undo: [], redo: [], cursor: null, svg };
    this.hint = null;
    this.notice = null;
    history.replaceState(null, "", `?${url.query}`);
    this.setupBoard(svg);
    this.renderPanel();
    this.render();
    return true;
  }

  private progressKey(url: PzprUrl): string {
    return `penpa-tutor:progress:${url.query}`;
  }

  private restoreProgress(url: PzprUrl, def: PuzzleDefinition<Problem>, problem: Problem): BoardState | null {
    try {
      const saved = localStorage.getItem(this.progressKey(url));
      if (!saved) return null;
      const state = JSON.parse(saved) as BoardState;
      const initial = def.createState(problem);
      if (state.cells?.length !== initial.cells.length || state.edges?.length !== initial.edges.length) return null;
      return state;
    } catch {
      return null;
    }
  }

  private saveProgress(): void {
    if (!this.session) return;
    try {
      localStorage.setItem(this.progressKey(this.session.url), JSON.stringify(this.session.state));
    } catch {
      // Progress is a convenience; failing to persist it must not break solving.
    }
  }

  private setupBoard(svg: SvgBuilder): void {
    const container = $("board");
    container.replaceChildren(svg.root);
    const root = svg.root;
    root.addEventListener("contextmenu", (e) => e.preventDefault());
    let activePointer: number | null = null;
    root.addEventListener("pointerdown", (e) => {
      if (!this.session || activePointer !== null || this.currentHintView()?.hypotheticalState) return;
      e.preventDefault();
      activePointer = e.pointerId;
      try {
        root.setPointerCapture(e.pointerId);
      } catch {
        // Capture only keeps the drag going outside the board; input works without it.
      }
      this.gestureStarted = false;
      const { x, y } = svg.toBoard(e.clientX, e.clientY);
      this.session.def.input.pointerDown(this.inputContext(), { x, y, button: e.button === 2 ? "secondary" : "primary" });
    });
    root.addEventListener("pointermove", (e) => {
      if (!this.session || e.pointerId !== activePointer) return;
      const { x, y } = svg.toBoard(e.clientX, e.clientY);
      this.session.def.input.pointerMove?.(this.inputContext(), { x, y, button: e.buttons === 2 ? "secondary" : "primary" });
    });
    const end = (e: PointerEvent) => {
      if (!this.session || e.pointerId !== activePointer) return;
      activePointer = null;
      if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
      this.session.def.input.pointerUp?.(this.inputContext());
      this.gestureStarted = false;
    };
    root.addEventListener("pointerup", end);
    root.addEventListener("pointercancel", end);
  }

  private withGesture<T>(body: () => T): T {
    this.gestureStarted = false;
    try {
      return body();
    } finally {
      this.gestureStarted = false;
    }
  }

  private inputContext(): InputContext<Problem> {
    const session = this.session!;
    return {
      problem: session.problem,
      state: session.state,
      cursor: session.cursor,
      setCursor: (cell) => {
        session.cursor = cell;
        this.render();
      },
      apply: (changes) => this.applyChanges(changes),
    };
  }

  private applyChanges(changes: Change[]): void {
    const session = this.session!;
    const effective = changes.filter(
      (ch) => session.def.isEditable(session.problem, ch.layer, ch.index) && session.state[ch.layer][ch.index] !== ch.value,
    );
    if (effective.length === 0) return;
    if (!this.gestureStarted) {
      session.undo.push(cloneState(session.state));
      session.redo = [];
      this.gestureStarted = true;
    }
    for (const ch of effective) session.state[ch.layer][ch.index] = ch.value;
    this.onStateChanged();
  }

  private onStateChanged(): void {
    this.hint = null;
    this.notice = null;
    this.saveProgress();
    this.render();
  }

  private undo(): void {
    const session = this.session;
    const previous = session?.undo.pop();
    if (!session || !previous) return;
    session.redo.push(session.state);
    session.state = previous;
    this.onStateChanged();
  }

  private redo(): void {
    const session = this.session;
    const next = session?.redo.pop();
    if (!session || !next) return;
    session.undo.push(session.state);
    session.state = next;
    this.onStateChanged();
  }

  private reset(): void {
    const session = this.session;
    if (!session) return;
    const initial = session.def.createState(session.problem);
    if (statesEqual(initial, session.state) || !confirm("盤面を最初の状態に戻しますか？")) return;
    session.undo.push(session.state);
    session.redo = [];
    session.state = initial;
    this.onStateChanged();
  }

  private checkAnswer(): void {
    const session = this.session;
    if (!session) return;
    const result = session.def.check(session.problem, session.state);
    this.hint = null;
    this.notice = result.solved
      ? { message: "正解です！おめでとうございます。", highlights: [] }
      : { message: result.errors[0].message, highlights: result.errors[0].highlights };
    this.render();
  }

  private solution(): BoardState | null {
    const session = this.session!;
    if (session.solution === undefined) {
      const result = solve(session.def, session.problem, session.def.createState(session.problem));
      session.solution = result.status === "solved" ? result.state : null;
    }
    return session.solution;
  }

  private checkMistakes(): void {
    const session = this.session;
    if (!session) return;
    this.hint = null;
    this.withBusy(() => {
      const solution = this.solution();
      if (!solution) {
        this.notice = { message: "この問題の解を求められなかったため、ミスを確認できませんでした。", highlights: [] };
      } else {
        const mistakes = findMistakes(session.state, solution);
        this.notice =
          mistakes.length === 0
            ? { message: "今のところ間違いはありません。", highlights: [] }
            : { message: `${mistakes.length} か所に間違いがあります。`, highlights: mistakes };
      }
      this.render();
    });
  }

  private nextHint(): void {
    const session = this.session;
    if (!session) return;
    this.notice = null;
    if (this.hint && this.hint.level < hintLevels(this.hint.hint)) {
      this.hint.level++;
      if (this.hint.hint.type === "hypothesis" && this.hint.level === hintLevels(this.hint.hint)) this.hint.step = 0;
      this.render();
      return;
    }
    if (this.hint) return;
    this.withBusy(() => {
      this.hint = { hint: findHint(session.def, session.problem, session.state), level: 1 };
      this.render();
    });
  }

  private withBusy(body: () => void): void {
    document.body.classList.add("busy");
    setTimeout(() => {
      try {
        body();
      } finally {
        document.body.classList.remove("busy");
      }
    }, 10);
  }

  private currentHintView(): HintView | null {
    if (!this.session || !this.hint) return null;
    return presentHint(this.session.def, this.session.state, this.hint.hint, this.hint.level, this.hint.step);
  }

  private renderEmpty(): void {
    $("board").replaceChildren(el("p", { class: "placeholder" }, "puzz.link などの問題 URL を貼り付けるか、サンプルを選んでください。"));
    $("puzzle-info").replaceChildren();
    $("hint-panel").replaceChildren();
    $("techniques").replaceChildren();
    $("keypad").replaceChildren();
    document.body.classList.add("empty");
  }

  private renderPanel(): void {
    const session = this.session!;
    const { def, problem, url } = session;
    document.body.classList.remove("empty");
    const external = `https://puzz.link/p?${url.query}`;
    $("puzzle-info").replaceChildren(
      el("h2", {}, `${def.name}`, el("span", { class: "size" }, ` ${problem.grid.cols}×${problem.grid.rows}`)),
      el("details", {}, el("summary", {}, "ルール"), el("ul", {}, ...def.rules.map((r) => el("li", {}, r)))),
      el("details", {}, el("summary", {}, "操作方法"), el("ul", {}, ...def.inputHelp.map((r) => el("li", {}, r)))),
      el("p", { class: "external" }, el("a", { href: external, target: "_blank", rel: "noopener" }, "puzz.link で開く")),
    );

    const keypad = $("keypad");
    keypad.replaceChildren(
      ...(def.input.keypad?.(problem) ?? []).map(({ label, key }) => {
        const button = el("button", { type: "button" }, label);
        button.addEventListener("click", () => this.withGesture(() => def.input.key?.(this.inputContext(), key)));
        return button;
      }),
    );

    $("techniques").replaceChildren(
      el("h3", {}, "定石集"),
      ...def.techniques
        .slice()
        .sort((a, b) => a.difficulty - b.difficulty)
        .map((t) => el("details", { "data-technique": t.id }, el("summary", {}, t.name), el("p", {}, t.description))),
    );
  }

  private render(): void {
    const session = this.session;
    if (!session) return;
    const view = this.currentHintView();
    const highlights = view?.highlights ?? this.notice?.highlights ?? [];
    const hypothetical = view?.hypotheticalState;
    this.drawBoard(session, hypothetical ?? session.state, highlights, hypothetical !== undefined);
    this.renderHintPanel(view);
    ($("btn-undo") as HTMLButtonElement).disabled = session.undo.length === 0;
    ($("btn-redo") as HTMLButtonElement).disabled = session.redo.length === 0;
    ($("btn-hint") as HTMLButtonElement).textContent =
      this.hint && this.hint.level < hintLevels(this.hint.hint) ? "もっとヒント" : "ヒント";
    ($("btn-hint") as HTMLButtonElement).disabled = this.hint !== null && this.hint.level >= hintLevels(this.hint.hint);
    for (const details of document.querySelectorAll<HTMLDetailsElement>("#techniques details")) {
      details.classList.toggle("active", view?.techniqueIds.includes(details.dataset.technique!) ?? false);
    }
  }

  private drawBoard(session: Session, state: BoardState, highlights: Highlight[], hypothetical: boolean): void {
    const { svg, def, problem } = session;
    const { grid } = problem;
    svg.clear();
    svg.root.classList.toggle("hypothetical", hypothetical);
    def.draw(svg, { problem, state, cursor: session.cursor, hypothetical });
    svg.group("highlight-cells", () => {
      for (const h of highlights) {
        if (h.kind !== "cell") continue;
        const { r, c } = grid.cellPosition(h.index);
        svg.rect(c, r, 1, 1, { class: `hl hl-${h.role}` });
      }
    });
    svg.group("highlight-edges", () => {
      for (const h of highlights) {
        if (h.kind === "edge") {
          const { r, c, horizontal } = grid.edgePosition(h.index);
          if (horizontal) svg.line(c, r, c + 1, r, { class: `hl-edge hl-${h.role}` });
          else svg.line(c, r, c, r + 1, { class: `hl-edge hl-${h.role}` });
        } else if (h.kind === "vertex") {
          const { r, c } = grid.vertexPosition(h.index);
          svg.circle(c, r, 0.16, { class: `hl-vertex hl-${h.role}` });
        }
      }
    });
  }

  private renderHintPanel(view: HintView | null): void {
    const panel = $("hint-panel");
    if (!view) {
      panel.replaceChildren(...(this.notice ? [el("div", { class: "notice" }, this.notice.message)] : []));
      panel.classList.toggle("visible", this.notice !== null);
      return;
    }
    const hint = this.hint!;
    const levels = hintLevels(hint.hint);
    const children: Node[] = [
      el("div", { class: "hint-level" }, levels > 1 ? `ヒント ${hint.level} / ${levels}` : "ヒント"),
      el("h3", {}, view.title),
      ...view.paragraphs.map((p) => el("p", {}, p)),
    ];
    if (view.steps) {
      const prev = el("button", { type: "button" }, "◀ 前の手");
      const next = el("button", { type: "button" }, "次の手 ▶");
      (prev as HTMLButtonElement).disabled = view.steps.current === 0;
      (next as HTMLButtonElement).disabled = view.steps.current === view.steps.total;
      prev.addEventListener("click", () => this.stepHypothesis(-1));
      next.addEventListener("click", () => this.stepHypothesis(1));
      children.push(el("div", { class: "steps" }, prev, el("span", {}, `${view.steps.current} / ${view.steps.total} 手`), next));
    }
    const actions = el("div", { class: "hint-actions" });
    if (view.applicable) {
      const apply = el("button", { type: "button", class: "primary" }, "盤面に反映");
      const changes = view.applicable;
      apply.addEventListener("click", () => this.withGesture(() => this.applyChanges(changes)));
      actions.append(apply);
    }
    const close = el("button", { type: "button" }, "閉じる");
    close.addEventListener("click", () => {
      this.hint = null;
      this.render();
    });
    actions.append(close);
    children.push(actions);
    panel.replaceChildren(...children);
    panel.classList.add("visible");
  }

  private stepHypothesis(delta: number): void {
    if (!this.hint || this.hint.hint.type !== "hypothesis") return;
    const total = this.hint.hint.hypothesis.steps.length;
    const current = this.hint.step ?? total;
    this.hint.step = Math.max(0, Math.min(total, current + delta));
    this.render();
  }
}
