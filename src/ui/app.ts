import { decodeBoard, encodeBoard } from "../core/board-code.ts";
import { findHint, findMistakes, solve, type Hint } from "../core/engine.ts";
import { hintLevels, presentHint, type HintView } from "../core/hint-presenter.ts";
import { PlayHistory, type SavedProgress } from "../core/play-history.ts";
import { parsePzprUrl, type PzprUrl } from "../core/pzpr-url.ts";
import { TECHNIQUE_KIND_LABELS, statesEqual, type BoardState, type Change, type Highlight, type Layer, type InputAction, type InputContext, type Problem, type PuzzleDefinition, type Technique } from "../core/types.ts";
import { findPuzzleByPzprId, puzzles } from "../puzzles/registry.ts";
import { sudokuQueryFromText } from "../puzzles/sudoku/text.ts";
import { samples } from "../samples.ts";
import { renderExample } from "./example.ts";
import { drawHighlights } from "./highlights.ts";
import { PlayTimer, formatDuration, type SavedTime } from "./play-timer.ts";
import { SvgBuilder } from "./svg.ts";

interface Session {
  def: PuzzleDefinition<Problem>;
  problem: Problem;
  url: PzprUrl;
  history: PlayHistory;
  cursor: number | null;
  svg: SvgBuilder;
  solution?: BoardState | null;
  solved: boolean;
  /** Changes of the last gesture, to point out what they made possible. */
  lastMove: Change[];
  timer: PlayTimer;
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

function sourceOf(technique: Technique<Problem>): HTMLElement[] {
  const { source } = technique;
  if (!source) return [];
  const pdf = new URL(source.url).pathname.endsWith(".pdf") ? "（PDF）" : "";
  return [el("p", { class: "technique-source" }, "出典: ", el("a", { href: source.url, target: "_blank", rel: "noopener" }, source.title), pdf)];
}

/** Matches the CSS breakpoint where the hint panel becomes a sheet over the bottom of the screen. */
const NARROW_SCREEN = window.matchMedia("(max-width: 720px)");

/** Options go before the puzzle as "key=value&", the only form pzprjs skips over. */
const LEADING_OPTIONS = /^(?:\w+=\w*(?:&|$))+/;

function splitSearch(search: string): { options: URLSearchParams; puzzle: string } {
  const query = search.slice(1);
  const options = query.match(LEADING_OPTIONS)?.[0] ?? "";
  return { options: new URLSearchParams(options), puzzle: query.slice(options.length) };
}

/** "?debug=1&<puzzle>" enables debugging features. The flag stays in the URL across puzzles. */
const DEBUG = splitSearch(location.search).options.get("debug") === "1";

const STORAGE_PREFIX = "tokihodoki:";

/** Moves data saved under the former name of the app, so that players keep their progress. */
function migrateStorage(): void {
  const formerPrefix = "penpa-tutor:";
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(formerPrefix)) continue;
      const newKey = STORAGE_PREFIX + key.slice(formerPrefix.length);
      if (localStorage.getItem(newKey) === null) localStorage.setItem(newKey, localStorage.getItem(key)!);
      localStorage.removeItem(key);
    }
  } catch {
    // Storage may be unavailable; saving fails the same way and is handled there.
  }
}

function pageSearch(query: string): string {
  return `?${DEBUG ? "debug=1&" : ""}${query}`;
}

type InputMode = "primary" | "secondary" | "cycle";

/** "push" adds an entry to the browser history, "replace" overwrites the current one and "keep" leaves it, as when going back. */
type HistoryMode = "push" | "replace" | "keep";

const INPUT_MODES: InputMode[] = ["cycle", "primary", "secondary"];

/**
 * With a mouse, the two buttons can enter the two marks directly; touch has a single action,
 * so it cycles through the marks.
 */
const DEFAULT_INPUT_MODE: InputMode = window.matchMedia("(pointer: coarse)").matches ? "cycle" : "primary";

/** What a right click does in each mode. */
const ALTERNATE_ACTION: Record<InputMode, InputAction> = { primary: "secondary", secondary: "primary", cycle: "cycleBack" };

function $(id: string): HTMLElement {
  return document.getElementById(id)!;
}

export class App {
  private session: Session | null = null;
  private hint: HintSession | null = null;
  private boardResizeObserver: ResizeObserver | null = null;
  /** `board` replaces the player's board while the notice is shown. */
  private notice: { message: string; highlights: Highlight[]; success?: boolean; board?: BoardState } | null = null;
  private gestureStarted = false;
  /** Whether the last hint was just applied, to offer the next one in the same place. */
  private hintApplied = false;
  private inputMode: InputMode = DEFAULT_INPUT_MODE;
  private noteMode = false;

  start(): void {
    this.setupImport();
    this.setupToolbar();
    this.setupAbout();
    this.setupKeyboard();
    window.addEventListener("popstate", () => this.loadFromLocation("keep"));
    window.addEventListener("hashchange", () => this.loadFromLocation("replace"));
    migrateStorage();
    this.setupTimer();
    document.body.classList.toggle("debug", DEBUG);
    this.loadFromLocation("replace");
  }

  private loadFromLocation(historyMode: HistoryMode): void {
    const query = splitSearch(location.search).puzzle;
    if (query) {
      this.load(query + location.hash, historyMode);
    } else {
      this.saveTime();
      this.session = null;
      this.renderEmpty();
    }
  }

  private setupImport(): void {
    const form = $("import-form") as HTMLFormElement;
    const input = $("import-url") as HTMLInputElement;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (this.load(input.value)) input.value = "";
    });
    this.setupSampleSelect($("sample-select") as HTMLSelectElement);
  }

  private setupAbout(): void {
    $("supported-puzzles").textContent = puzzles.map((p) => p.name).join("、");
    $("about-samples").replaceChildren(this.setupSampleSelect(el("select", { "aria-label": "サンプル問題" })));
    $("btn-about").addEventListener("click", () => this.showAbout());
  }

  private showAbout(): void {
    const dialog = $("about") as HTMLDialogElement;
    dialog.showModal();
    // The close button at the bottom gets the focus, and the dialog scrolls down to it.
    dialog.scrollTop = 0;
  }

  /** Samples are for trying the app out, so they are offered on the first screen and in the dialog about it. */
  private setupSampleSelect(select: HTMLSelectElement): HTMLSelectElement {
    select.replaceChildren(el("option", { value: "" }, "サンプル問題を選ぶ…"));
    for (const puzzle of puzzles) {
      const group = el("optgroup", { label: puzzle.name });
      for (const sample of samples.filter((s) => puzzle.pzprIds.includes(parsePzprUrl(s.url)?.pid ?? ""))) {
        group.append(el("option", { value: sample.url }, sample.name.replace(`${puzzle.name} `, "")));
      }
      if (group.childElementCount) select.append(group);
    }
    select.addEventListener("change", () => {
      const url = select.value;
      select.value = "";
      if (!url) return;
      ($("about") as HTMLDialogElement).close();
      this.load(url);
    });
    return select;
  }

  private setupToolbar(): void {
    const more = $("more-menu");
    // Anchor positioning is not available everywhere yet.
    more.addEventListener("beforetoggle", (e) => {
      if ((e as ToggleEvent).newState !== "open") return;
      const anchor = $("btn-more").getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const upward = anchor.top > clientHeight / 2;
      more.style.top = upward ? "auto" : `${anchor.bottom + 4}px`;
      more.style.bottom = upward ? `${clientHeight - anchor.top + 4}px` : "auto";
      more.style.right = `${clientWidth - anchor.right}px`;
    });
    more.addEventListener("click", (e) => {
      if (e.target instanceof HTMLButtonElement && more.matches(":popover-open")) more.hidePopover();
    });
    $("btn-undo").addEventListener("click", () => this.undo());
    $("btn-redo").addEventListener("click", () => this.redo());
    $("btn-reset").addEventListener("click", () => this.reset());
    $("btn-share").addEventListener("click", () => this.shareBoard());
    $("btn-mode-primary").addEventListener("click", () => this.setInputMode("primary"));
    $("btn-mode-secondary").addEventListener("click", () => this.setInputMode("secondary"));
    $("btn-mode-cycle").addEventListener("click", () => this.setInputMode("cycle"));
    $("btn-check").addEventListener("click", () => this.checkAnswer());
    $("btn-mistakes").addEventListener("click", () => this.checkMistakes());
    $("btn-answer").addEventListener("click", () => this.showAnswer());
    $("btn-hint").addEventListener("click", () => this.nextHint());
    $("btn-trial").addEventListener("click", () => this.trialAction((h) => h.enterTrial()));
    $("btn-trial-further").addEventListener("click", () => this.trialAction((h) => h.enterTrial()));
    $("btn-trial-accept").addEventListener("click", () => this.trialAction((h) => h.acceptTrial()));
    $("btn-trial-reject").addEventListener("click", () => this.trialAction((h) => h.rejectTrial()));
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
      // With Shift, e.key is the symbol on the digit key, which depends on the keyboard layout.
      const shiftedDigit = e.shiftKey && this.session.def.input.takesNotes ? /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1] : undefined;
      const handled = this.withGesture(() => this.session!.def.input.key?.(this.inputContext(shiftedDigit !== undefined), shiftedDigit ?? e.key) ?? false);
      if (handled) e.preventDefault();
    });
  }

  /**
   * `text` may carry a shared board after "#". `historyMode` tells how the browser history follows
   * the loaded puzzle, whose URL drops the board, as the board is then kept as the progress.
   */
  load(text: string, historyMode: HistoryMode = "push"): boolean {
    const url = parsePzprUrl(sudokuQueryFromText(text) ?? text);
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
    const shared = this.sharedBoard(def, problem, text);
    const history = (shared && this.acceptShared(url, def, problem, shared)) || this.restoreProgress(url, def, problem) || new PlayHistory(def.createState(problem));
    const solved = def.check(problem, history.state).solved;
    const timer = new PlayTimer(this.restoreTime(url));
    if (solved) timer.finish(performance.now());
    this.saveTime();
    this.session = { def, problem, url, history, cursor: null, svg, solved, lastMove: [], timer };
    this.updateTimer();
    this.hint = null;
    this.notice = null;
    if (historyMode === "replace" || (historyMode === "push" && location.search === pageSearch(url.query))) {
      window.history.replaceState(null, "", pageSearch(url.query));
    } else if (historyMode === "push") {
      window.history.pushState(null, "", pageSearch(url.query));
    }
    if (location.hash) window.history.replaceState(null, "", pageSearch(url.query));
    if (shared) this.saveProgress();
    this.setupBoard(svg);
    this.renderPanel();
    this.render();
    return true;
  }

  private sharedBoard(def: PuzzleDefinition<Problem>, problem: Problem, text: string): BoardState | null {
    const hashIndex = text.indexOf("#");
    const code = hashIndex >= 0 ? text.slice(hashIndex + 1) : "";
    if (!code) return null;
    const board = decodeBoard(def, problem, code);
    if (!board) alert("共有された盤面を読み取れませんでした。問題だけを開きます。");
    return board;
  }

  /** A history starting from the shared board, unless the player keeps their own board instead. */
  private acceptShared(url: PzprUrl, def: PuzzleDefinition<Problem>, problem: Problem, shared: BoardState): PlayHistory | null {
    const own = this.restoreProgress(url, def, problem)?.state;
    const untouched = !own || statesEqual(own, def.createState(problem)) || statesEqual(own, shared);
    if (!untouched && !confirm("共有された盤面を開きます。この問題を解いている途中の盤面は、共有された盤面に置き換わります。よろしいですか？")) return null;
    return new PlayHistory(shared);
  }

  private async shareBoard(): Promise<void> {
    const session = this.session;
    if (!session) return;
    const link = `${location.origin}${location.pathname}?${session.url.query}#${encodeBoard(session.def, session.problem, session.history.state)}`;
    this.hint = null;
    try {
      await navigator.clipboard.writeText(link);
      this.notice = { message: "今の盤面を開く URL をコピーしました。", highlights: [] };
    } catch {
      prompt("今の盤面を開く URL です。コピーしてください。", link);
    }
    this.render();
  }

  private progressKey(url: PzprUrl): string {
    return `${STORAGE_PREFIX}progress:${url.query}`;
  }

  private restoreProgress(url: PzprUrl, def: PuzzleDefinition<Problem>, problem: Problem): PlayHistory | null {
    try {
      const saved = localStorage.getItem(this.progressKey(url));
      if (!saved) return null;
      const progress = JSON.parse(saved) as SavedProgress;
      const initial = def.createState(problem);
      const fits = (state: BoardState | undefined) => {
        // Progress saved before notes existed has none.
        if (state && !state.notes) state.notes = initial.notes.slice();
        return state?.cells?.length === initial.cells.length && state?.edges?.length === initial.edges.length && state?.notes?.length === initial.notes.length;
      };
      if (!fits(progress.state) || !Array.isArray(progress.trials) || !progress.trials.every((t) => fits(t.base))) return null;
      return PlayHistory.restore(progress);
    } catch {
      return null;
    }
  }

  private timeKey(url: PzprUrl): string {
    return `${STORAGE_PREFIX}time:${url.query}`;
  }

  private restoreTime(url: PzprUrl): SavedTime | undefined {
    try {
      const saved = JSON.parse(localStorage.getItem(this.timeKey(url)) ?? "null") as SavedTime | null;
      return typeof saved?.elapsedMs === "number" ? { elapsedMs: saved.elapsedMs, finished: saved.finished === true } : undefined;
    } catch {
      return undefined;
    }
  }

  private saveTime(): void {
    if (!this.session) return;
    try {
      localStorage.setItem(this.timeKey(this.session.url), JSON.stringify(this.session.timer.save(performance.now())));
    } catch {
      // The time is a convenience; failing to persist it must not break solving.
    }
  }

  /** The timer runs only while the page is visible, and is saved whenever it may be left. */
  private setupTimer(): void {
    document.addEventListener("visibilitychange", () => {
      this.updateTimer();
      this.saveTime();
    });
    window.addEventListener("pagehide", () => this.saveTime());
    window.setInterval(() => this.renderTimer(), 250);
  }

  private updateTimer(): void {
    const timer = this.session?.timer;
    if (!timer) return;
    if (document.visibilityState === "visible") timer.resume(performance.now());
    else timer.pause(performance.now());
    this.renderTimer();
  }

  private renderTimer(): void {
    const timer = this.session?.timer;
    const node = $("timer");
    node.hidden = !timer;
    if (!timer) return;
    node.textContent = `${timer.finished ? "クリアタイム" : "プレイ時間"} ${formatDuration(timer.elapsedMs(performance.now()))}`;
    node.classList.toggle("finished", timer.finished);
  }

  private saveProgress(): void {
    if (!this.session) return;
    try {
      localStorage.setItem(this.progressKey(this.session.url), JSON.stringify(this.session.history.save()));
    } catch {
      // Progress is a convenience; failing to persist it must not break solving.
    }
  }

  private setupBoard(svg: SvgBuilder): void {
    const container = $("board");
    container.replaceChildren(svg.root);
    const root = svg.root;
    const { width, height } = root.viewBox.baseVal;
    root.style.setProperty("--aspect", String(width / height));
    this.boardResizeObserver?.disconnect();
    this.boardResizeObserver = new ResizeObserver(() => {
      document.body.style.setProperty("--board-height", `${root.getBoundingClientRect().height}px`);
    });
    this.boardResizeObserver.observe(root);
    root.addEventListener("contextmenu", (e) => e.preventDefault());
    let activePointer: number | null = null;
    root.addEventListener("pointerdown", (e) => {
      if (!this.session || activePointer !== null || this.currentHintView()?.hypotheticalState || this.notice?.board) return;
      e.preventDefault();
      activePointer = e.pointerId;
      try {
        root.setPointerCapture(e.pointerId);
      } catch {
        // Capture only keeps the drag going outside the board; input works without it.
      }
      this.gestureStarted = false;
      const { x, y } = svg.toBoard(e.clientX, e.clientY);
      this.session.def.input.pointerDown(this.inputContext(), { x, y, action: this.pointerAction(e.button === 2) });
    });
    root.addEventListener("pointermove", (e) => {
      if (!this.session || e.pointerId !== activePointer) return;
      const { x, y } = svg.toBoard(e.clientX, e.clientY);
      this.session.def.input.pointerMove?.(this.inputContext(), { x, y, action: this.pointerAction(e.buttons === 2) });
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

  /** `switchNotes` turns to the other of values and notes for one input, as Shift does. */
  private inputContext(switchNotes = false): InputContext<Problem> {
    const session = this.session!;
    return {
      problem: session.problem,
      state: session.history.state,
      cursor: session.cursor,
      notes: (session.def.input.takesNotes ?? false) && this.noteMode !== switchNotes,
      setCursor: (cell) => {
        session.cursor = cell;
        this.render();
      },
      apply: (changes) => this.applyChanges(changes),
    };
  }

  private applyChanges(changes: Change[]): void {
    const session = this.session!;
    const { def, problem, history } = session;
    const editable = changes.filter((ch) => def.isEditable(problem, ch.layer, ch.index));
    const implied = def.impliedChanges?.(problem, history.state, editable) ?? [];
    if (!history.apply([...editable, ...implied], !this.gestureStarted)) return;
    const moves = editable.filter((ch) => ch.layer !== "notes");
    session.lastMove = this.gestureStarted ? [...session.lastMove, ...moves] : moves;
    this.gestureStarted = true;
    this.onStateChanged();
  }

  private onStateChanged(): void {
    const session = this.session!;
    const wasSolved = session.solved;
    session.solved = session.def.check(session.problem, session.history.state).solved;
    this.hint = null;
    this.hintApplied = false;
    if (session.solved && !wasSolved) session.timer.finish(performance.now());
    this.notice = session.solved && !wasSolved ? this.solvedNotice() : null;
    this.saveProgress();
    this.saveTime();
    this.renderTimer();
    this.render();
  }

  private undo(): void {
    if (this.session?.history.undo()) this.onHistoryMoved();
  }

  private redo(): void {
    if (this.session?.history.redo()) this.onHistoryMoved();
  }

  private trialAction(action: (history: PlayHistory) => void): void {
    if (!this.session) return;
    action(this.session.history);
    this.onHistoryMoved();
  }

  private onHistoryMoved(): void {
    this.session!.lastMove = [];
    this.onStateChanged();
  }

  private reset(): void {
    const session = this.session;
    if (!session || session.history.trialDepth > 0) return;
    const initial = session.def.createState(session.problem);
    if (statesEqual(initial, session.history.state) || !confirm("盤面とプレイ時間を最初の状態に戻しますか？")) return;
    session.history.replace(initial);
    session.timer.reset();
    this.updateTimer();
    this.onHistoryMoved();
  }

  private checkAnswer(): void {
    const session = this.session;
    if (!session) return;
    const result = session.def.check(session.problem, session.history.state);
    this.hint = null;
    this.notice = result.solved
      ? this.solvedNotice()
      : { message: result.errors[0].message, highlights: result.errors[0].highlights };
    this.render();
  }

  private solvedNotice(): { message: string; highlights: Highlight[]; success: boolean } {
    const time = formatDuration(this.session!.timer.elapsedMs(performance.now()));
    const message =
      this.session!.history.trialDepth > 0
        ? `正解です！仮置きを確定すると完成です。（${time}）`
        : `正解です！おめでとうございます。クリアタイムは ${time} です。`;
    return { message, highlights: [], success: true };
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
        const mistakes = findMistakes(session.history.state, solution);
        this.notice =
          mistakes.length === 0
            ? { message: "今のところ間違いはありません。", highlights: [] }
            : { message: `${mistakes.length} か所に間違いがあります。`, highlights: mistakes };
      }
      this.render();
    });
  }

  private showAnswer(): void {
    if (!this.session) return;
    this.hint = null;
    this.withBusy(() => {
      const solution = this.solution();
      this.notice = solution
        ? { message: "答えを表示しています。", highlights: [], board: solution }
        : { message: "この問題の解を求められませんでした。", highlights: [] };
      this.render();
    });
  }

  private applyAnswer(answer: BoardState): void {
    const state = this.session!.history.state;
    const changes: Change[] = [];
    for (const layer of ["cells", "edges"] as const) {
      answer[layer].forEach((value, index) => {
        if (state[layer][index] !== value) changes.push({ layer, index, value });
      });
    }
    this.withGesture(() => this.applyChanges(changes));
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
      this.hint = { hint: findHint(session.def, session.problem, session.history.state, { lastMove: session.lastMove }), level: 1 };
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
    return presentHint(this.session.def, this.session.problem, this.session.history.state, this.hint.hint, this.hint.level, this.hint.step);
  }

  private pointerAction(secondaryButton: boolean): InputAction {
    return secondaryButton ? ALTERNATE_ACTION[this.inputMode] : this.inputMode;
  }

  private setInputMode(mode: InputMode): void {
    this.inputMode = mode;
    this.renderInputMode();
  }

  private renderInputMode(): void {
    const modes = this.session?.def.input.modes;
    $("input-mode").hidden = !modes;
    if (!modes) return;
    $("btn-mode-primary").textContent = modes.primary;
    $("btn-mode-secondary").textContent = modes.secondary;
    $("btn-mode-cycle").title = `なし→${modes.primary}→${modes.secondary}→なし の順に切り替えます`;
    for (const mode of INPUT_MODES) $(`btn-mode-${mode}`).setAttribute("aria-pressed", String(this.inputMode === mode));
  }

  private renderEmpty(): void {
    const about = el("button", { type: "button" }, "解きほどきについて");
    about.addEventListener("click", () => this.showAbout());
    $("board").replaceChildren(
      el(
        "div",
        { class: "placeholder" },
        el("p", {}, "解きたい問題の URL か、数独の盤面を上の欄に貼り付けてください。"),
        el("ul", {}, el("li", {}, `対応パズル: ${puzzles.map((p) => p.name).join("、")}`), el("li", {}, "読み込める URL: puzz.link・pzplus・pzv.jp（数独は 81 マスの盤面も）")),
        about,
        el("h2", {}, "サンプルで試す"),
        this.setupSampleSelect(el("select", { "aria-label": "サンプル問題" })),
      ),
    );
    $("puzzle-info").replaceChildren();
    $("timer").hidden = true;
    $("hint-panel").replaceChildren();
    $("techniques").replaceChildren();
    $("keypad").replaceChildren();
    $("input-mode").hidden = true;
    $("hint-panel").classList.remove("visible");
    document.body.classList.remove("panel-open", "solved", "trial");
    document.body.classList.add("empty");
  }

  private renderPanel(): void {
    const session = this.session!;
    const { def, problem, url } = session;
    document.body.classList.remove("empty");
    const external = `https://puzz.link/p?${url.query}`;
    const { modes } = def.input;
    const inputHelp = modes
      ? [
          ...def.inputHelp,
          `「${modes.primary}」では、左クリック（タップ）で${modes.primary}を、右クリックで${modes.secondary}を付け外しします。「${modes.secondary}」ではその逆です。`,
          `「切り替え」では、タップ（クリック）するたびに なし→${modes.primary}→${modes.secondary}→なし の順に切り替わります。右クリックでは逆順です。`,
          `最初は、マウスでは「${modes.primary}」、タッチでは「切り替え」が選ばれています。`,
        ]
      : def.inputHelp;
    this.inputMode = DEFAULT_INPUT_MODE;
    this.renderInputMode();
    $("puzzle-info").replaceChildren(
      el("h2", {}, `${def.name}`, el("span", { class: "size" }, ` ${problem.grid.cols}×${problem.grid.rows}`)),
      el("details", {}, el("summary", {}, "ルール"), el("ul", {}, ...def.rules.map((r) => el("li", {}, r)))),
      el("details", {}, el("summary", {}, "操作方法"), el("ul", {}, ...inputHelp.map((r) => el("li", {}, r)))),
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
    if (def.input.takesNotes) {
      const notes = el("button", { type: "button", id: "btn-notes", "aria-pressed": String(this.noteMode), title: "数字の候補を小さく書き込みます（Shift + 数字でも書き込めます）" }, "メモ");
      notes.addEventListener("click", () => {
        this.noteMode = !this.noteMode;
        notes.setAttribute("aria-pressed", String(this.noteMode));
      });
      keypad.append(notes);
    }

    const sorted = def.techniques.slice().sort((a, b) => a.difficulty - b.difficulty);
    $("techniques").replaceChildren(
      ...(["rule", "pattern"] as const).flatMap((kind) => {
        const techniques = sorted.filter((t) => t.kind === kind);
        if (techniques.length === 0) return [];
        return [
          el("h3", {}, TECHNIQUE_KIND_LABELS[kind]),
          ...techniques.map((t) => {
            const example = renderExample(def, t);
            return el(
              "details",
              { "data-technique": t.id },
              el("summary", {}, t.name),
              el("p", {}, t.description),
              ...(example ? [example] : []),
              ...sourceOf(t),
            );
          }),
        ];
      }),
    );
  }

  private render(): void {
    const session = this.session;
    if (!session) return;
    const view = this.currentHintView();
    const highlights = view?.highlights ?? this.notice?.highlights ?? [];
    const hypothetical = view?.hypotheticalState ?? this.notice?.board;
    this.drawBoard(session, hypothetical ?? session.history.state, highlights, hypothetical !== undefined);
    const panelWasOpen = $("hint-panel").classList.contains("visible");
    this.renderHintPanel(view);
    const panelOpen = $("hint-panel").classList.contains("visible");
    document.body.classList.toggle("panel-open", panelOpen);
    document.body.classList.toggle("solved", session.solved);
    if (panelOpen && !this.notice?.success && !panelWasOpen && NARROW_SCREEN.matches) $("board").scrollIntoView({ block: "start", behavior: "smooth" });
    const { history } = session;
    ($("btn-undo") as HTMLButtonElement).disabled = !history.canUndo;
    ($("btn-redo") as HTMLButtonElement).disabled = !history.canRedo;
    ($("btn-reset") as HTMLButtonElement).disabled = history.trialDepth > 0;
    this.renderTrialControls(history);
    ($("btn-hint") as HTMLButtonElement).textContent =
      this.hint && this.hint.level < hintLevels(this.hint.hint) ? "もっとヒント" : "ヒント";
    ($("btn-hint") as HTMLButtonElement).disabled = this.hint !== null && this.hint.level >= hintLevels(this.hint.hint);
    for (const details of document.querySelectorAll<HTMLDetailsElement>("#techniques details")) {
      details.classList.toggle("active", view?.techniqueIds.includes(details.dataset.technique!) ?? false);
    }
  }

  private renderTrialControls(history: PlayHistory): void {
    const depth = history.trialDepth;
    document.body.classList.toggle("trial", depth > 0);
    ($("btn-trial") as HTMLButtonElement).hidden = depth > 0;
    $("trial-controls").hidden = depth === 0;
    $("trial-status").textContent = depth > 1 ? `仮置き中（${depth} 段目）` : "仮置き中";
    ($("btn-trial-further") as HTMLButtonElement).disabled = !history.canEnterTrial;
  }

  private drawBoard(session: Session, state: BoardState, highlights: Highlight[], hypothetical: boolean): void {
    const { svg, def, problem, history } = session;
    const { grid } = problem;
    svg.clear();
    svg.root.classList.toggle("hypothetical", hypothetical);
    const isTrial = (layer: Layer, index: number) =>
      history.isTrial(layer, index) && state[layer][index] === history.state[layer][index];
    def.draw(svg, { problem, state, cursor: session.cursor, hypothetical, isTrial });
    if (!hypothetical) this.drawTrialMarkers(session);
    drawHighlights(svg, grid, highlights);
  }

  private drawTrialMarkers({ svg, problem, history }: Session): void {
    const { grid } = problem;
    svg.group("trial-markers", () => {
      for (const { start } of history.trials) {
        if (!start) continue;
        if (start.layer !== "edges") {
          const { r, c } = grid.cellPosition(start.index);
          svg.rect(c + 0.06, r + 0.06, 0.88, 0.88, { class: "trial-marker" });
        } else {
          const { r, c, horizontal } = grid.edgePosition(start.index);
          if (horizontal) svg.rect(c + 0.1, r - 0.18, 0.8, 0.36, { class: "trial-marker" });
          else svg.rect(c - 0.18, r + 0.1, 0.36, 0.8, { class: "trial-marker" });
        }
      }
    });
  }

  private renderHintPanel(view: HintView | null): void {
    const panel = $("hint-panel");
    if (!view && !this.notice && this.hintApplied) {
      const next = this.hintButton("次のヒント", () => this.nextHint());
      panel.replaceChildren(this.hintControls("ヒント", next), el("p", {}, "盤面に反映しました。"));
      panel.classList.add("visible", "showing-hint");
      return;
    }
    const answer = this.notice?.board;
    if (!view && answer) {
      const apply = this.hintButton("盤面に反映", () => this.applyAnswer(answer));
      panel.replaceChildren(this.hintControls("答え", apply), el("p", {}, this.notice!.message));
      panel.classList.add("visible", "showing-hint");
      return;
    }
    if (!view) {
      panel.replaceChildren(...(this.notice ? [el("div", { class: this.notice.success ? "notice success" : "notice" }, this.notice.message)] : []));
      panel.classList.toggle("visible", this.notice !== null);
      panel.classList.remove("showing-hint");
      return;
    }
    const hint = this.hint!;
    const levels = hintLevels(hint.hint);
    const { steps, applicable } = view;
    // One button leads through the whole hint: more levels, then the replay, then applying it.
    let main: HTMLButtonElement;
    if (hint.level < levels) main = this.hintButton("もっとヒント", () => this.nextHint());
    else if (steps && steps.current < steps.total) main = this.hintButton("次の手 ▶", () => this.stepHypothesis(1));
    else if (applicable) main = this.hintButton("盤面に反映", () => this.applyHint(applicable));
    else main = this.hintButton("もっとヒント", null);
    const controls = this.hintControls(levels > 1 ? `ヒント ${hint.level} / ${levels}` : "ヒント", main);
    if (steps) {
      const prev = el("button", { type: "button" }, "◀ 前の手") as HTMLButtonElement;
      const next = el("button", { type: "button" }, "次の手 ▶") as HTMLButtonElement;
      prev.disabled = steps.current === 0;
      next.disabled = steps.current === steps.total;
      prev.addEventListener("click", () => this.stepHypothesis(-1));
      next.addEventListener("click", () => this.stepHypothesis(1));
      controls.append(el("div", { class: "steps" }, prev, el("span", {}, `${steps.current} / ${steps.total} 手`), next));
    }
    const children: Node[] = [controls, el("h3", {}, view.title), ...view.paragraphs.map((p) => el("p", {}, p))];
    const technique = view.explains ? this.session!.def.techniques.find((t) => t.id === view.explains) : undefined;
    if (technique) children.push(...sourceOf(technique));
    panel.replaceChildren(...children);
    panel.classList.add("visible", "showing-hint");
  }

  /** The main button of the hint panel, disabled without an action. */
  private hintButton(label: string, action: (() => void) | null): HTMLButtonElement {
    const button = el("button", { type: "button", class: "primary hint-main" }, label) as HTMLButtonElement;
    button.disabled = !action;
    if (action) button.addEventListener("click", action);
    return button;
  }

  /** Controls come first, so that they stay in place while stepping through. */
  private hintControls(level: string, main: HTMLButtonElement): HTMLElement {
    const close = el("button", { type: "button" }, "閉じる");
    close.addEventListener("click", () => {
      this.hint = null;
      this.hintApplied = false;
      this.notice = null;
      this.render();
    });
    return el("div", { class: "hint-controls" }, el("div", { class: "hint-level" }, level), el("div", { class: "hint-actions" }, main, close));
  }

  private applyHint(changes: Change[]): void {
    this.withGesture(() => this.applyChanges(changes));
    this.hintApplied = true;
    this.render();
  }

  private stepHypothesis(delta: number): void {
    if (!this.hint || this.hint.hint.type !== "hypothesis") return;
    const total = this.hint.hint.hypothesis.steps.length;
    const current = this.hint.step ?? total;
    this.hint.step = Math.max(0, Math.min(total, current + delta));
    this.render();
  }
}
