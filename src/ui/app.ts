import { decodeSharedBoard, encodeBoard, type SharedHint } from "../core/board-code.ts";
import { findMistakes, highlightsOfChanges, type Hint, type SolveResult } from "../core/engine.ts";
import { HintStats } from "../core/hint-stats.ts";
import { hintLevels, hintSteps, presentHint, type HintText, type HintView } from "../core/hint-presenter.ts";
import { PlayHistory, type Move, type PlayRecord, type SavedProgress } from "../core/play-history.ts";
import { TIME_PRECISIONS, decodeRecord, encodeRecord, replay, type TimePrecision } from "../core/play-record.ts";
import { linkIn, parsePzprUrl, splitQuery, type PzprUrl } from "../core/pzpr-url.ts";
import { TECHNIQUE_KIND_LABELS, cloneState, geometryOf, statesEqual, type BoardState, type Change, type Highlight, type Layer, type InputAction, type InputContext, type Problem, type PuzzleDefinition, type SlideStop, type Technique } from "../core/types.ts";
import { findPuzzleByPzprId, hasOtherRules, puzzles } from "../puzzles/registry.ts";
import { sudokuQueryFromText } from "../puzzles/sudoku/text.ts";
import { samples } from "../samples.ts";
import { renderExample } from "./example.ts";
import { BoardZoom, type Point } from "./board-zoom.ts";
import { drawHighlights, extentOf } from "./highlights.ts";
import { HintSearch } from "./hint-search.ts";
import { PlayTimer, formatDuration, type SavedTime } from "./play-timer.ts";
import { sendRecord, sendsRecords, setSendsRecords, type RecordForm } from "./record-form.ts";
import { APP_VERSION, REPOSITORY_URL, bugReportUrl, hintReportUrl } from "./report.ts";
import { STORAGE_PREFIX, forgetAllPuzzles, forgetPuzzle, markMoved, markOpened, savedKey, savedPuzzles, type SavedPuzzle } from "./saved-puzzles.ts";
import { SvgBuilder, dragPath } from "./svg.ts";

/** Null where the site collects no solving records. */
declare const __RECORD_FORM__: RecordForm | null;

interface Session {
  def: PuzzleDefinition<Problem>;
  problem: Problem;
  url: PzprUrl;
  history: PlayHistory;
  cursor: number | null;
  svg: SvgBuilder;
  /** The result of solving the puzzle, once asked for. */
  solveResult?: SolveResult;
  solved: boolean;
  /** Changes of the last gesture, to point out what they made possible. */
  lastMove: Change[];
  timer: PlayTimer;
}

interface ReplaySession {
  record: PlayRecord;
  /** How finely the times of the moves are known. */
  precision: TimePrecision;
  /** The text of a record that came with a URL, kept in the URL while replaying; null for the player's own. */
  code: string | null;
  /** Number of moves played. */
  step: number;
  board: PlayHistory;
  speed: number;
  /** Whether long pauses between moves are cut short. */
  skipPauses: boolean;
  timeout: number | null;
  /** The wait for the next move while playing, over which the time shown runs on. */
  waiting?: { since: number; duration: number; from: number; to: number };
  controls?: ReplayControls;
}

/** What the page history keeps of a replay. */
interface ReplayPosition {
  step: number;
  /** Whether the replay is of the player's own record rather than one in the URL. */
  own: boolean;
}

interface HintControls {
  root: HTMLElement;
  level: HTMLElement;
  replay: HTMLButtonElement;
  back: HTMLButtonElement;
}

interface ReplayControls {
  root: HTMLElement;
  play: HTMLButtonElement;
  playing: HTMLElement;
  first: HTMLButtonElement;
  back: HTMLButtonElement;
  slider: HTMLInputElement;
  forward: HTMLButtonElement;
  end: HTMLButtonElement;
  status: HTMLElement;
}

const PRECISION_LABELS: Record<TimePrecision, string> = {
  none: "含めない",
  rough: "大まか（長考がわかる程度）",
  second: "1 秒単位",
  decisecond: "0.1 秒単位",
  millisecond: "1/1000 秒単位",
};

/** How long the answer may take to find; the page waits meanwhile. */
const SOLVE_TIME_LIMIT_MS = 10000;

/** Pause between moves in replays without time. */
const REPLAY_INTERVAL_MS = 600;
/** Longest pause in replays at the recorded pace when skipping long thoughts. */
const REPLAY_MAX_PAUSE_MS = 3000;

interface HintSession {
  hint: Hint;
  level: number;
  step?: number;
  /** Techniques named in the hint whose descriptions the player opened. */
  opened?: Set<string>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/** Sites where players find puzzles to paste. */
function puzzleNames(): HTMLElement {
  return el("ul", { class: "puzzle-names" }, ...puzzles.map((p) => el("li", {}, p.name)));
}

function puzzleSources(): HTMLElement[] {
  const link = (href: string, text: string) => el("a", { href, target: "_blank", rel: "noopener" }, text);
  return [
    el("li", {}, link("https://puzsq.logicpuzzle.app/", "パズルスクエアJP"), ": 多くの作者がペンシルパズルを投稿しています。"),
    el("li", {}, link("https://puzz.link/db/", "puzz.link puzzle index"), ": puzz.link で遊べる問題の一覧です。"),
  ];
}

/** Without the example board in hints, where a board unrelated to the one being solved would confuse. */
function describeTechnique(def: PuzzleDefinition<Problem>, technique: Technique<Problem>, withExample: boolean): HTMLElement[] {
  const example = withExample ? renderExample(def, technique) : null;
  return [el("p", {}, technique.description), ...(example ? [example] : []), ...sourceOf(technique)];
}

/** The changes of the last move recorded, which hints look around, as when it was just made. */
function lastMoveOf(history: PlayHistory): Change[] {
  const last = history.record.moves.findLast((m) => m.kind === "changes");
  return last?.kind === "changes" ? last.changes.filter((ch) => ch.layer !== "notes" && history.state[ch.layer][ch.index] === ch.value) : [];
}

function sourceOf(technique: Technique<Problem>): HTMLElement[] {
  const { source } = technique;
  if (!source) return [];
  const pdf = new URL(source.url).pathname.endsWith(".pdf") ? "（PDF）" : "";
  return [el("p", { class: "technique-source" }, "出典: ", el("a", { href: source.url, target: "_blank", rel: "noopener" }, source.title), pdf)];
}

/** Matches the CSS breakpoint where the hint panel becomes a sheet over the bottom of the screen. */
const NARROW_SCREEN = window.matchMedia("(max-width: 720px)");

/**
 * Room to be left below the bar for the hint panel when the bar comes right below the board: the
 * controls of the panel and a few lines, the rest of a longer hint scrolling inside it.
 */
const BOARD_FITS_ROOM_PX = 160;

/**
 * Time to look for an assumption. Searched for in the worker, a hint may take long without
 * freezing the page, and where hints stop tells what they miss rather than how long they take.
 */
const HYPOTHESIS_TIME_LIMIT_MS = 30000;

/** With it, the copy of a slide is not moved: its stops are stepped through by hand, each shown at rest. */
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * How long the copy of a slide takes from one stop to the next, how long it rests at a stop
 * before moving on while it plays, counted from when it starts for the stop, and how long the
 * shape is shown unmoved before it is lifted.
 */
const SLIDE_MOVE_MS = 550;
const SLIDE_STOP_MS = 1700;
const SLIDE_OPEN_MS = 900;

/** The shape of a slide to draw at its stop, if it is at one, moved there from where it lay, if it was shown before. */
interface SlideCopy {
  shape: number[];
  stop?: SlideStop;
  from: { dr: number; dc: number } | null;
}

/** A hint found sooner than this shows up without telling that it was searched for, not to flicker. */
const SEARCH_NOTICE_DELAY_MS = 300;

/** "?debug=1&<puzzle>" enables debugging features. The flag stays in the URL across puzzles. */
const DEBUG = splitQuery(location.search.slice(1)).options.get("debug") === "1";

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

const APP_NAME = "解きほどき";

/** Whether the board is solved for good: one solved on trial is not until the trial is accepted, as in puzz.link. */
function isSolved(def: PuzzleDefinition<Problem>, problem: Problem, history: PlayHistory): boolean {
  return history.trialDepth === 0 && def.check(problem, history.state).solved;
}

/** The puzzle first, as the tabs and the history of a browser cut long titles off. */
function pageTitle({ def, problem, solved }: Session): string {
  return `${solved ? "✓ " : ""}${def.name} ${problem.grid.cols}×${problem.grid.rows}${solved ? "（クリア）" : ""} - ${APP_NAME}`;
}

function pageSearch(query: string): string {
  return `?${DEBUG ? "debug=1&" : ""}${query}`;
}

/** "今日 21:30", "昨日 21:30", "12/8 21:30", or with the year when it is another. */
function formatPlayedAt(ms: number, now: number): string {
  const date = new Date(ms);
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  const daysAgo = Math.round((today.getTime() - day.getTime()) / 86400000);
  if (daysAgo === 0) return `今日 ${time}`;
  if (daysAgo === 1) return `昨日 ${time}`;
  const monthDay = `${date.getMonth() + 1}/${date.getDate()}`;
  return date.getFullYear() === today.getFullYear() ? `${monthDay} ${time}` : `${date.getFullYear()}/${monthDay}`;
}

function savedStatus({ moved, time }: SavedPuzzle): string {
  if (time?.finished) return `クリア ${formatDuration(time.elapsedMs)}`;
  if (!moved) return "未着手";
  return time ? `途中 ${formatDuration(time.elapsedMs)}` : "途中";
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
  /** Kept as the panel is filled anew below them, as a press on one of them under way would be lost with it. */
  private readonly hintControls = this.createHintControls();
  private readonly hintSearch = new HintSearch();
  /**
   * The hint being searched for, told once it takes long enough to be noticed, with the time it has
   * taken, ticking each second.
   */
  private searching: { startedAt: number; ticks: number[] } | null = null;
  private boardZoom: BoardZoom | null = null;
  /** The hint view last brought into view on an enlarged board, so that it is scrolled to once. */
  private revealed: HintView | null = null;
  /**
   * The slide shown, told by the level and the step it opens at, with where its copy lies,
   * whether it is playing through its stops, and the timeout that moves it on while it does.
   */
  private slide: { key: string; at: { dr: number; dc: number }; playing: boolean; timeout: number | null } | null = null;
  /**
   * A gesture of a finger or the mouse on the board, until it ends, and whether it changed the board.
   * `panelWas` is the cell whose panel was open when it began, for a tap on it to close it.
   */
  private boardGesture: { changed: boolean; solved: boolean; panelWas: number | null } | null = null;
  /** The hint shown and the last move when a finger last touched the board, for a pinch to bring back. */
  private beforeGesture: { hint: HintSession | null; hintApplied: boolean; notice: App["notice"]; lastMove: Change[] } | null = null;
  private replaying: ReplaySession | null = null;
  /** The solving record sent last, or taken over from a replay, which may be of another player: not to be sent. */
  private settledRecord: string | null = null;
  /** The session being advanced hint by hint for debugging, until it is stopped. */
  private advancing: Session | null = null;
  /** Pending update of the page history with the replay position, which reloading keeps. */
  private replayUrlTimeout: number | null = null;
  /** Whether the replay has moved on since it was last kept in the page history. */
  private replayUrlBehind = false;
  private boardResizeObserver: ResizeObserver | null = null;
  /** `board` replaces the player's board while the notice is shown. */
  private notice: { message: string; highlights: Highlight[]; success?: boolean; board?: BoardState; details?: string[] } | null = null;
  private gestureStarted = false;
  /** Whether the last hint was just applied, to offer the next one in the same place. */
  private hintApplied = false;
  /** What was copied while the panel shows a hint or the search for one, which take the place of notices, and until when to tell it. */
  private copied: { told: string; until: number } | null = null;
  /**
   * The record of the hint shown last and the board it was shown on. The same board gives the same
   * hint, so showing it again, even after closing it, raises the level recorded instead.
   */
  private shownHint: { move: Move; state: BoardState } | null = null;
  /** The puzzle whose hint is searched for to be opened again. */
  private reopeningHint: Session | null = null;
  private inputMode: InputMode = DEFAULT_INPUT_MODE;
  private noteMode = false;
  /** The cell whose panel of keys is open. */
  private cellPanel: number | null = null;

  start(): void {
    // The fixed controls on narrow screens leave the content above them.
    new ResizeObserver(([entry]) => document.body.style.setProperty("--controls-height", `${entry.target.getBoundingClientRect().height}px`)).observe($("controls"));
    new ResizeObserver(() => this.updateBoardFits()).observe($("board-area"));
    window.addEventListener("resize", () => this.updateBoardFits());
    window.addEventListener("scroll", () => this.updateRoomBelowBar(), { passive: true });
    this.setupImport();
    this.setupToolbar();
    this.setupAbout();
    this.setupHome();
    this.setupKeyboard();
    window.addEventListener("popstate", () => this.loadFromLocation("keep"));
    // Changing only the fragment fires popstate before hashchange, and the load on popstate drops a
    // shared board from the URL; loading again without it would forget a shared replay.
    window.addEventListener("hashchange", () => {
      if (location.hash) this.loadFromLocation("replace");
    });
    window.addEventListener("pagehide", () => {
      if (this.replayUrlBehind) this.rememberReplay(true);
    });
    migrateStorage();
    this.setupTimer();
    document.body.classList.toggle("debug", DEBUG);
    this.loadFromLocation("replace");
  }

  /** The first screen where the address names no puzzle, or one that does not open. */
  private loadFromLocation(historyMode: HistoryMode): void {
    const query = splitQuery(location.search.slice(1)).puzzle;
    if (query && this.load(query + location.hash, historyMode)) return;
    this.saveTime();
    this.stopReplay();
    this.stopAdvancing();
    this.replaying = null;
    this.session = null;
    this.renderEmpty();
  }

  private setupImport(): void {
    const form = $("import-form") as HTMLFormElement;
    const input = $("import-url") as HTMLInputElement;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!this.load(input.value)) return;
      input.value = "";
      // Keys pressed next are for the board.
      input.blur();
    });
    const isPuzzle = (text: string) => {
      const url = parsePzprUrl(sudokuQueryFromText(text) ?? text);
      return url !== null && findPuzzleByPzprId(url.pid) !== undefined;
    };
    // Pasting is all there is to do with the field, so text pasted is loaded at once, telling why
    // when it does not open. Not the paste event: keyboards on phones paste from their clipboard
    // bar as text input, without one. Text typed may read as a puzzle before it is complete, so it
    // waits for Enter, also where a keyboard composes words of it, telling each so far as a whole;
    // other text put in at once opens only as a puzzle.
    input.addEventListener("input", (e) => {
      const { inputType, data } = e as InputEvent;
      const pasted = inputType === "insertFromPaste" || inputType === "insertFromDrop";
      const added = data ?? "";
      if (!pasted && inputType !== "insertReplacementText" && !(inputType === "insertText" && added.length > 1)) return;
      // What was pasted alone comes first, as text refused before may still stand beside it.
      const text = [added, input.value].find(isPuzzle) ?? (pasted ? added || input.value : "");
      if (text.trim() === "") return;
      input.value = this.load(text) ? "" : text;
      input.blur();
    });
    this.setupSampleSelect($("sample-select") as HTMLSelectElement);
  }

  private setupSendRecords(): void {
    $("send-records-section").hidden = !__RECORD_FORM__;
    const input = $("send-records") as HTMLInputElement;
    input.addEventListener("change", () => {
      setSendsRecords(input.checked);
      input.checked = sendsRecords();
    });
  }

  private setupAbout(): void {
    this.setupSendRecords();
    $("supported-puzzles").replaceWith(puzzleNames());
    $("puzzle-sources").replaceChildren(...puzzleSources());
    ($("source-code") as HTMLAnchorElement).href = REPOSITORY_URL;
    const version = $("version") as HTMLAnchorElement;
    version.textContent = APP_VERSION.slice(0, 7);
    version.href = `${REPOSITORY_URL}/commit/${APP_VERSION.replace("-dirty", "")}`;
    $("btn-about").addEventListener("click", () => this.showAbout());
  }

  /** The title leads back to the first screen, where the puzzles played lately are listed. */
  private setupHome(): void {
    const link = $("home") as HTMLAnchorElement;
    link.href = DEBUG ? "?debug=1" : location.pathname;
    link.addEventListener("click", (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!this.session) return;
      window.history.pushState(null, "", link.href);
      this.loadFromLocation("keep");
    });
  }

  private showAbout(): void {
    ($("send-records") as HTMLInputElement).checked = sendsRecords();
    ($("report-bug") as HTMLAnchorElement).href = bugReportUrl(this.boardLink(), navigator.userAgent);
    const dialog = $("about") as HTMLDialogElement;
    dialog.showModal();
    // The close button at the bottom gets the focus, and the dialog scrolls down to it.
    dialog.scrollTop = 0;
  }

  /**
   * Samples are for debugging only: they are too few and partly generated to offer as puzzles to
   * solve, so players are pointed to sites with puzzles instead.
   */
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

  /**
   * On narrow screens the hint button joins the bar at the bottom of the screen, and the rest goes
   * into its menu. On wide ones the checks and the hint button stand above the hint panel, and the
   * actions on the puzzle as a whole below its name, where nothing that opens moves them.
   */
  private arrangeToolbar(): void {
    const actions = ["btn-share", "btn-replay", "btn-share-record", "btn-reset", "btn-answer", "btn-advance"].map($);
    if (NARROW_SCREEN.matches) {
      $("controls").insertBefore($("btn-hint"), $("more-menu"));
      $("more-menu").append(...["btn-reset", "btn-share", "btn-replay", "btn-share-record", "btn-check", "btn-mistakes", "btn-answer", "btn-advance"].map($));
    } else {
      $("help").append($("btn-check"), $("btn-mistakes"), $("btn-hint"));
      $("puzzle-actions").append(...actions);
    }
  }

  /**
   * Whether the bar fits right below the board on a narrow screen, with room left below it for the
   * hint panel. The bar is not counted in place, as where it goes depends on this.
   */
  private updateBoardFits(): void {
    const tools = ["board", "board-status"].map($).filter((e) => e.offsetParent !== null);
    const bottom = Math.max(0, ...tools.map((e) => e.getBoundingClientRect().bottom + window.scrollY));
    const bar = $("btn-undo").offsetHeight;
    document.body.classList.toggle("board-fits", bottom + bar + BOARD_FITS_ROOM_PX <= window.innerHeight);
    this.updateRoomBelowBar();
  }

  /** The hint panel below the bar takes the rest of the screen, so that it is seen whole without scrolling the page. */
  private updateRoomBelowBar(): void {
    document.body.style.setProperty("--bar-bottom", `${$("controls").getBoundingClientRect().bottom}px`);
  }

  /** Opens the menu beside its button, upward from the lower half of the screen, and closes it once chosen from. */
  private setupMenu(menu: HTMLElement, button: HTMLElement, align: "left" | "right"): void {
    // Anchor positioning is not available everywhere yet.
    menu.addEventListener("beforetoggle", (e) => {
      if ((e as ToggleEvent).newState !== "open") return;
      const anchor = button.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const upward = anchor.top > clientHeight / 2;
      menu.style.top = upward ? "auto" : `${anchor.bottom + 4}px`;
      menu.style.bottom = upward ? `${clientHeight - anchor.top + 4}px` : "auto";
      menu.style.left = align === "left" ? `${anchor.left}px` : "auto";
      menu.style.right = align === "right" ? `${clientWidth - anchor.right}px` : "auto";
    });
    menu.addEventListener("click", (e) => {
      // Without popovers the menu lies open in the page, and the selector is an error.
      if (e.target instanceof HTMLButtonElement && "popover" in menu && menu.matches(":popover-open")) menu.hidePopover();
    });
  }

  private setupToolbar(): void {
    this.arrangeToolbar();
    NARROW_SCREEN.addEventListener("change", () => this.arrangeToolbar());
    this.setupMenu($("more-menu"), $("btn-more"), "right");
    this.setupMenu($("mode-menu"), $("btn-mode"), "left");
    $("btn-undo").addEventListener("click", () => this.undo());
    $("btn-redo").addEventListener("click", () => this.redo());
    $("btn-reset").addEventListener("click", () => this.reset());
    $("btn-share").addEventListener("click", () => this.shareBoard());
    $("btn-replay").addEventListener("click", () => this.session && this.startReplay(this.session.history.record, "millisecond", null));
    $("btn-share-record").addEventListener("click", () => this.showShareRecord());
    $("btn-mode-primary").addEventListener("click", () => this.setInputMode("primary"));
    $("btn-mode-secondary").addEventListener("click", () => this.setInputMode("secondary"));
    $("btn-mode-cycle").addEventListener("click", () => this.setInputMode("cycle"));
    $("btn-check").addEventListener("click", () => this.checkAnswer());
    $("btn-mistakes").addEventListener("click", () => this.checkMistakes());
    $("btn-answer").addEventListener("click", () => this.showAnswer());
    $("btn-advance").addEventListener("click", () => (this.advancing ? this.stopAdvancing() : this.advanceByHints()));
    $("btn-hint").addEventListener("click", () => this.pressHint());
    $("btn-trial").addEventListener("click", () => this.trialAction((h) => h.enterTrial()));
    $("btn-trial-further").addEventListener("click", () => this.trialAction((h) => h.enterTrial()));
    $("btn-trial-accept").addEventListener("click", () => this.trialAction((h) => h.acceptTrial()));
    $("btn-trial-reject").addEventListener("click", () => this.trialAction((h) => h.rejectTrial()));
  }

  private setupKeyboard(): void {
    document.addEventListener("keydown", (e) => {
      const focused = e.target instanceof HTMLElement ? e.target : null;
      if (!this.session || document.querySelector("dialog[open]") || focused?.closest("input, textarea, select")) return;
      if (e.key === " " && focused?.closest("button, summary")) return;
      if (this.replaying) {
        const delta = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (delta) {
          e.preventDefault();
          this.moveReplay(this.replaying.step + delta);
        }
        return;
      }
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
      if (e.key === "Escape" && this.cellPanel !== null) {
        this.closeCellPanel();
        return;
      }
      // With Shift, e.key is the symbol on the digit key, which depends on the keyboard layout.
      const shifted = e.shiftKey && this.session.def.input.takesNotes ? (/^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1] ?? /^[a-z]$/i.exec(e.key)?.[0]) : undefined;
      const handled = this.withGesture(() => this.session!.def.input.key?.(this.inputContext(shifted !== undefined), shifted ?? e.key) ?? false);
      if (!handled) return;
      e.preventDefault();
      focused?.blur();
      if (!this.inputContext(shifted !== undefined).notes) this.closeCellPanel();
    });
    this.setupCellPanel();
  }

  /**
   * `text` may carry a shared board after "#". `historyMode` tells how the browser history follows
   * the loaded puzzle, whose URL drops the board, as the board is then kept as the progress.
   */
  load(text: string, historyMode: HistoryMode = "push"): boolean {
    const replayed: ReplayPosition | null = historyMode === "push" ? null : (window.history.state as ReplayPosition | null);
    const url = parsePzprUrl(sudokuQueryFromText(text) ?? text);
    if (!url) {
      alert("URL を読み取れませんでした。");
      return false;
    }
    const def = findPuzzleByPzprId(url.pid);
    if (!def) {
      alert(`「${url.pid}」には対応していません。対応しているパズルは、右上の「?」から確かめられます。`);
      return false;
    }
    let problem: Problem;
    try {
      problem = def.decode(url);
    } catch (e) {
      alert(`問題の読み込みに失敗しました: ${e instanceof Error ? e.message : e}`);
      return false;
    }
    const own = this.restoreProgress(url, def, problem);
    if (!own && hasOtherRules(def, url)) {
      const told = `標準とは違うルールの${def.name}です。標準のルールだけを見るので、ヒントや答え合わせが正しくないことがあります。`;
      if (!confirm(`${told}それでも開きますか？`)) return false;
    }
    const svg = new SvgBuilder(problem.grid.cols, problem.grid.rows);
    const { board: shared, record } = this.sharedData(def, problem, linkIn(text));
    const sharedHistory = shared && this.acceptShared(def, problem, own, shared.state);
    const history = sharedHistory || own || new PlayHistory(def.createState(problem));
    const solved = isSolved(def, problem, history);
    this.saveTime();
    const timer = new PlayTimer(this.restoreTime(url));
    history.clock = () => timer.elapsedMs(performance.now());
    if (solved) timer.finish(performance.now());
    else timer.reopen();
    this.stopAdvancing();
    this.cancelHintSearch();
    this.session = { def, problem, url, history, cursor: null, svg, solved, lastMove: sharedHistory ? shared.lastMove : lastMoveOf(history), timer };
    markOpened(url.query);
    this.updateTimer();
    this.hint = null;
    this.hintApplied = false;
    this.notice = null;
    if (historyMode === "replace" || (historyMode === "push" && location.search === pageSearch(url.query))) {
      window.history.replaceState(null, "", pageSearch(url.query));
    } else if (historyMode === "push") {
      window.history.pushState(null, "", pageSearch(url.query));
    }
    if (location.hash) window.history.replaceState(null, "", pageSearch(url.query));
    if (sharedHistory && sharedHistory !== own) this.saveProgress();
    this.stopReplay();
    this.replaying = null;
    this.setupBoard(svg);
    this.renderPanel();
    if (sharedHistory && shared.hint) this.openSharedHint(this.session, shared.hint);
    if (record) this.startReplay(record.record, record.precision, record.code, replayed?.step);
    else if (replayed?.own && history.record.moves.length > 0) this.startReplay(history.record, "millisecond", null, replayed.step);
    else {
      if (!sharedHistory) this.reopenHint(this.session);
      this.render();
    }
    return true;
  }

  /** A board or a record shared after "#" in the text. */
  private sharedData(
    def: PuzzleDefinition<Problem>,
    problem: Problem,
    text: string,
  ): { board?: { state: BoardState; lastMove: Change[]; hint?: SharedHint } | null; record?: { record: PlayRecord; precision: TimePrecision; code: string } | null } {
    const hashIndex = text.indexOf("#");
    const code = hashIndex >= 0 ? text.slice(hashIndex + 1) : "";
    if (!code) return {};
    const board = decodeSharedBoard(def, problem, code);
    if (board) return { board };
    const record = decodeRecord(def, problem, code);
    if (record) return { record: { ...record, code } };
    alert("共有された盤面や手順を読み取れませんでした。問題だけを開きます。");
    return {};
  }

  /** The history the shared board goes on with: the player's own where it led to the same board. Null where the player keeps another board of their own instead. */
  private acceptShared(def: PuzzleDefinition<Problem>, problem: Problem, own: PlayHistory | null, shared: BoardState): PlayHistory | null {
    if (own && statesEqual(own.state, shared)) return own;
    const untouched = !own || statesEqual(own.state, def.createState(problem));
    if (!untouched && !confirm("共有された盤面を開きます。この問題を解いている途中の盤面は、共有された盤面に置き換わります。よろしいですか？")) return null;
    return new PlayHistory(shared);
  }

  private async copyLink(link: string, what: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      this.notice = { message: `${what} をコピーしました。`, highlights: [] };
    } catch {
      prompt(`${what} です。コピーしてください。`, link);
    }
    this.render();
  }

  /** Opens the hint shared with the board at the level and step it was shown at. */
  private openSharedHint(session: Session, shared: SharedHint): void {
    this.reopeningHint = session;
    const search = this.searchHint(session).finally(() => {
      if (this.reopeningHint === session) this.reopeningHint = null;
    });
    void search.then((hint) => {
      if (!hint || this.session !== session) return;
      const level = Math.min(shared.level, hintLevels(hint));
      const steps = hintSteps(hint, level);
      this.hint = { hint, level, step: steps > 0 ? Math.min(shared.step ?? steps, steps) : undefined };
      this.recordHint(this.hint);
      this.render();
    });
  }

  /**
   * Opens the hint the puzzle was left with. Not on another board, which another tab may have left,
   * as a late level there would give away more than the player asked for.
   */
  private reopenHint(session: Session): void {
    const code = this.restoreHint(session.url);
    const kept = code ? decodeSharedBoard(session.def, session.problem, code) : null;
    if (!kept?.hint || !statesEqual(kept.state, session.history.state)) return;
    session.lastMove = kept.lastMove;
    const shown = session.history.record.moves.at(-1);
    if (shown?.kind === "hint") this.shownHint = { move: shown, state: cloneState(kept.state) };
    this.openSharedHint(session, kept.hint);
  }

  private boardCode(session: Session): string {
    const hint = this.hint;
    return encodeBoard(session.def, session.problem, session.history.state, session.lastMove, hint ? { level: hint.level, step: hint.step } : undefined);
  }

  private shareLink(code: string): string {
    return `${location.origin}${location.pathname}?${this.session!.url.query}#${code}`;
  }

  /** The address of the board as it is, with the hint shown, or null on the first screen. */
  boardLink(): string | null {
    return this.session && this.shareLink(this.boardCode(this.session));
  }

  private showShareRecord(): void {
    const session = this.session;
    if (!session) return;
    const dialog = $("share-record") as HTMLDialogElement;
    const { def, problem, history } = session;
    const options = TIME_PRECISIONS.map((precision) => {
      const link = this.shareLink(encodeRecord(def, problem, history.record, precision));
      const input = el("input", { type: "radio", name: "share-precision", value: precision });
      if (precision === "rough") input.setAttribute("checked", "");
      const label = el("label", {}, input, ` ${PRECISION_LABELS[precision]}`, el("span", { class: "length" }, `（URL ${link.length} 文字）`));
      return { precision, link, label };
    });
    $("share-precisions").replaceChildren(...options.map((o) => o.label));
    $("share-record-copy").onclick = () => {
      const chosen = new FormData($("share-record-form") as HTMLFormElement).get("share-precision");
      const option = options.find((o) => o.precision === chosen)!;
      dialog.close();
      this.dropHint();
      void this.copyLink(option.link, "手順を再生する URL");
    };
    dialog.showModal();
  }

  private startReplay(record: PlayRecord, precision: TimePrecision, code: string | null, step = 0): void {
    this.stopReplay();
    this.dropHint();
    this.notice = null;
    this.replaying = { record, precision, code, step: 0, board: replay(this.session!.def, this.session!.problem, record, 0), speed: 1, skipPauses: true, timeout: null };
    this.seekReplay(step);
  }

  /** Moving by hand stops playing, which would otherwise go on from elsewhere. */
  private moveReplay(step: number): void {
    this.stopReplay();
    this.seekReplay(step);
  }

  private seekReplay(step: number): void {
    const replaying = this.replaying;
    if (!replaying) return;
    const { def, problem } = this.session!;
    replaying.step = Math.max(0, Math.min(replaying.record.moves.length, step));
    replaying.board = replay(def, problem, replaying.record, replaying.step);
    replaying.waiting = undefined;
    this.rememberReplay();
    this.render();
  }

  /**
   * Keeps the replay in the page history, so that reloading resumes it: a shared record stays in the
   * URL, and the position in the state of the page. Browsers limit how often the history may change,
   * so changes soon after one are put together.
   */
  private rememberReplay(now = false): void {
    if (this.replayUrlTimeout !== null && !now) {
      this.replayUrlBehind = true;
      return;
    }
    if (this.replayUrlTimeout !== null) clearTimeout(this.replayUrlTimeout);
    this.replayUrlTimeout = window.setTimeout(() => {
      this.replayUrlTimeout = null;
      if (this.replayUrlBehind) this.rememberReplay();
    }, 500);
    this.replayUrlBehind = false;
    const session = this.session;
    const replaying = this.replaying;
    if (!session) return;
    const search = pageSearch(session.url.query);
    if (!replaying) window.history.replaceState(null, "", search);
    else window.history.replaceState({ step: replaying.step, own: replaying.code === null } satisfies ReplayPosition, "", replaying.code ? `${search}#${replaying.code}` : search);
  }

  private togglePlay(): void {
    const replaying = this.replaying;
    if (!replaying) return;
    if (replaying.timeout !== null) {
      this.stopReplay();
      this.render();
      return;
    }
    if (replaying.step === replaying.record.moves.length) this.seekReplay(0);
    const next = () => {
      const { record, step, precision, speed, skipPauses } = replaying;
      if (step >= record.moves.length) {
        replaying.timeout = null;
        this.render();
        return;
      }
      const from = record.moves[step - 1]?.time ?? 0;
      const wait = (precision === "none" ? REPLAY_INTERVAL_MS : record.moves[step].time - from) / speed;
      const duration = skipPauses ? Math.min(wait, REPLAY_MAX_PAUSE_MS) : wait;
      replaying.waiting = { since: performance.now(), duration, from, to: record.moves[step].time };
      replaying.timeout = window.setTimeout(() => {
        this.seekReplay(replaying.step + 1);
        next();
      }, duration);
    };
    next();
    this.render();
  }

  private stopReplay(): void {
    if (this.replaying?.timeout != null) clearTimeout(this.replaying.timeout);
    if (this.replaying) {
      this.replaying.timeout = null;
      this.replaying.waiting = undefined;
    }
  }

  private closeReplay(): void {
    this.stopReplay();
    this.replaying = null;
    this.rememberReplay(true);
    if (this.session) this.reopenHint(this.session);
    this.render();
    this.renderTimer();
  }

  /** Takes the replayed board, with the moves so far, as the player's progress. */
  private solveFromReplay(): void {
    const session = this.session;
    const replaying = this.replaying;
    if (!session || !replaying) return;
    const own = session.history.state;
    const untouched = statesEqual(own, session.def.createState(session.problem)) || statesEqual(own, replaying.board.state);
    if (!untouched && !confirm("この盤面から解きます。この問題を解いている途中の盤面は、再生している盤面に置き換わります。よろしいですか？")) return;
    const board = replaying.board;
    board.clock = () => session.timer.elapsedMs(performance.now());
    // Another player's moves may be later than the time played here, which the moves to come are given.
    for (const move of board.record.moves) move.time = Math.min(move.time, board.clock());
    session.history = board;
    this.settledRecord = this.untimedRecordLink();
    this.closeReplay();
    this.onHistoryMoved();
  }

  /** Shares the hint shown with the board, opening it at the same level and step, so that a report on a hint shows the text it is about. */
  private async shareBoard(): Promise<void> {
    const session = this.session;
    if (!session) return;
    const link = this.shareLink(this.boardCode(session));
    const what = this.hint ? "盤面とこのヒントを開く URL" : "今の盤面を開く URL";
    if (!this.hint && !this.searching) {
      await this.copyLink(link, what);
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      const shownMs = 2500;
      this.copied = { told: `${what} をコピーしました。`, until: performance.now() + shownMs };
      this.render();
      window.setTimeout(() => this.render(), shownMs);
    } catch {
      prompt(`${what} です。コピーしてください。`, link);
    }
  }

  private progressKey(url: PzprUrl): string {
    return savedKey("progress", url.query);
  }

  private restoreProgress(url: PzprUrl, def: PuzzleDefinition<Problem>, problem: Problem): PlayHistory | null {
    try {
      const saved = localStorage.getItem(this.progressKey(url));
      if (!saved) return null;
      const progress = JSON.parse(saved) as SavedProgress;
      const initial = def.createState(problem);
      const fits = (state: BoardState | undefined) => {
        // Progress saved before the puzzle had notes has none.
        if (state && !state.notes?.length) state.notes = initial.notes.slice();
        return state?.cells?.length === initial.cells.length && state?.edges?.length === initial.edges.length && state?.notes?.length === initial.notes.length;
      };
      if (!fits(progress.state) || !Array.isArray(progress.trials) || !progress.trials.every((t) => fits(t.base))) return null;
      if (!fits(progress.record?.origin) || !Array.isArray(progress.record?.moves)) progress.record = undefined;
      return PlayHistory.restore(progress);
    } catch {
      return null;
    }
  }

  private hintKey(url: PzprUrl): string {
    return savedKey("hint", url.query);
  }

  private restoreHint(url: PzprUrl): string | null {
    try {
      return localStorage.getItem(this.hintKey(url));
    } catch {
      return null;
    }
  }

  /** Saves the hint shown with its board, as shared. */
  private saveHint(session: Session): void {
    // What is saved stays while the hint is searched for again, so that leaving meanwhile keeps it.
    if (this.reopeningHint === session) return;
    try {
      if (this.hint) localStorage.setItem(this.hintKey(session.url), this.boardCode(session));
      else localStorage.removeItem(this.hintKey(session.url));
    } catch {
      // The hint can be asked for again; failing to persist it must not break solving.
    }
  }

  private timeKey(url: PzprUrl): string {
    return savedKey("time", url.query);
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

  /** While replaying, the time of the replayed move instead, unless the record has no times. */
  private renderTimer(): void {
    const timer = this.session?.timer;
    const node = $("timer");
    const replaying = this.replaying;
    if (replaying) {
      const { record, step, precision, waiting } = replaying;
      node.hidden = precision === "none";
      // While waiting for the next move, the time runs on towards it, faster over a shortened pause.
      const waited = waiting && waiting.duration > 0 ? Math.min(1, (performance.now() - waiting.since) / waiting.duration) : 1;
      const time = waiting ? waiting.from + (waiting.to - waiting.from) * waited : (record.moves[step - 1]?.time ?? 0);
      node.textContent = `経過時間 ${formatDuration(time)} / ${formatDuration(record.moves.at(-1)?.time ?? 0)}`;
      node.classList.remove("finished");
      return;
    }
    node.hidden = !timer;
    if (!timer) return;
    node.textContent = `${timer.finished ? "クリアタイム" : "プレイ時間"} ${formatDuration(timer.elapsedMs(performance.now()))}`;
    node.classList.toggle("finished", timer.finished);
  }

  private saveProgress(): void {
    if (!this.session) return;
    try {
      localStorage.setItem(this.progressKey(this.session.url), JSON.stringify(this.session.history.save()));
      markMoved(this.session.url.query);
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
      document.body.style.setProperty("--board-height", `${container.getBoundingClientRect().height}px`);
    });
    this.boardResizeObserver.observe(container);
    root.addEventListener("contextmenu", (e) => e.preventDefault());
    const zoom = new BoardZoom(container, root);
    this.boardZoom = zoom;
    this.revealed = null;
    zoom.reset();
    // A gesture under way on the board before has no end on this one.
    this.boardGesture = null;
    this.gestureStarted = false;
    let activePointer: number | null = null;
    /** Where the active pointer was seen last, in client coordinates. */
    let seenAt: Point = { x: 0, y: 0 };
    const touches = new Map<number, Point>();
    // Set while two fingers pinch, until all are lifted, so that the last one does not draw.
    let pinching = false;
    /** Ends the gesture of the active pointer, keeping what it entered. */
    const finish = () => {
      activePointer = null;
      this.session!.def.input.pointerUp?.(this.inputContext());
      this.endGesture();
      const gesture = this.boardGesture;
      this.boardGesture = null;
      if (gesture?.changed) {
        this.closeHint(gesture.solved);
        this.render();
      }
      return gesture;
    };
    /** Notices a finger or button lifted, and whether it was entering something. */
    const lifted = (e: PointerEvent): boolean => {
      touches.delete(e.pointerId);
      if (pinching) {
        if (touches.size === 0) pinching = false;
        return false;
      }
      return this.session !== null && e.pointerId === activePointer;
    };
    root.addEventListener("pointerdown", (e) => {
      // The same pointer pressed again, or the first finger of new touches, tells of a lift gone unnoticed.
      if (activePointer !== null && this.session && (e.pointerId === activePointer || (e.isPrimary && touches.has(activePointer)))) finish();
      if (e.pointerType === "touch") {
        // A finger whose lift went unnoticed would turn later single touches into pinches; the
        // first finger of new touches tells that none is left.
        if (e.isPrimary) {
          touches.clear();
          pinching = false;
        }
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try {
          root.setPointerCapture(e.pointerId);
        } catch {
          // Without capture, a finger lifted off the board is noticed by the next first touch.
        }
        if (touches.size === 2) {
          e.preventDefault();
          this.cancelGesture(activePointer);
          activePointer = null;
          pinching = true;
          const [a, b] = touches.values();
          zoom.begin(a, b);
        }
        if (pinching || touches.size > 1) return;
      }
      if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 2) return;
      if (!this.session || activePointer !== null || this.replaying || this.notice?.board) return;
      const view = this.currentHintView();
      if (view?.hypotheticalState && !view.previewsChanges) return;
      this.beforeGesture = { hint: this.hint, hintApplied: this.hintApplied, notice: this.notice, lastMove: this.session.lastMove };
      this.boardGesture = { changed: false, solved: false, panelWas: this.cellPanel };
      // Entering something on the board instead of applying the hint closes its preview.
      if (view?.previewsChanges) {
        this.hint = null;
        this.render();
      }
      e.preventDefault();
      // The focus stays where it was then, so a button or field used before would get the next keys.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      activePointer = e.pointerId;
      try {
        root.setPointerCapture(e.pointerId);
      } catch {
        // Capture only keeps the drag going outside the board; input works without it.
      }
      this.gestureStarted = false;
      seenAt = { x: e.clientX, y: e.clientY };
      this.session.def.input.pointerDown(this.inputContext(), { ...svg.toBoard(e.clientX, e.clientY), action: this.pointerAction(e.button === 2) });
    });
    root.addEventListener("pointermove", (e) => {
      if (touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinching && touches.size === 2) {
          const [a, b] = touches.values();
          zoom.move(a, b);
          return;
        }
      }
      if (!this.session || e.pointerId !== activePointer) return;
      const passed = [...(e.getCoalescedEvents?.() ?? []), e].map(({ clientX, clientY }) => ({ x: clientX, y: clientY }));
      const path = dragPath([seenAt, ...passed].map(({ x, y }) => svg.toBoard(x, y)));
      seenAt = passed.at(-1)!;
      const action = this.pointerAction(e.buttons === 2);
      for (const point of path) this.session.def.input.pointerMove?.(this.inputContext(), { ...point, action });
    });
    root.addEventListener("pointerup", (e) => {
      if (!lifted(e)) return;
      if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
      const gesture = finish();
      if (gesture && gesture.panelWas !== null && gesture.panelWas === this.session!.cursor) this.closeCellPanel();
      else this.openCellPanel();
    });
    // The system took the finger over, as for a swipe from the edge of the screen.
    root.addEventListener("pointercancel", (e) => {
      if (!lifted(e)) return;
      this.cancelGesture(activePointer);
      activePointer = null;
    });
    root.addEventListener("lostpointercapture", (e) => {
      if (!touches.has(e.pointerId)) return;
      touches.delete(e.pointerId);
      if (touches.size === 0) pinching = false;
    });
  }

  /** Takes back what a finger entered before the gesture turned out to be another one, as a pinch when a second finger comes. */
  private cancelGesture(pointer: number | null): void {
    const session = this.session;
    // The finger keeps its capture, as it goes on pinching.
    if (!session || pointer === null) return;
    session.def.input.pointerUp?.(this.inputContext());
    if (this.gestureStarted && session.history.takeBack()) this.onHistoryMoved();
    this.gestureStarted = false;
    this.boardGesture = null;
    // Touching the board closed a preview of the hint; a pinch is only looking closer.
    const before = this.beforeGesture;
    if (before) {
      ({ hint: this.hint, hintApplied: this.hintApplied, notice: this.notice, lastMove: session.lastMove } = before);
      this.render();
    }
  }

  private withGesture<T>(body: () => T): T {
    this.gestureStarted = false;
    try {
      return body();
    } finally {
      this.endGesture();
    }
  }

  private endGesture(): void {
    const session = this.session;
    const merged = this.gestureStarted && session?.history.endGesture((state, changes) => session.def.impliedChanges?.(session.problem, state, changes) ?? []);
    this.gestureStarted = false;
    if (!merged) return;
    this.saveProgress();
    this.render();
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
    if (this.locked) return;
    const editable = changes.filter((ch) => def.isEditable(problem, ch.layer, ch.index) && history.state[ch.layer][ch.index] !== ch.value);
    const implied = def.impliedChanges?.(problem, history.state, editable) ?? [];
    if (!history.apply(editable, !this.gestureStarted, implied)) return;
    const moves = editable.filter((ch) => ch.layer !== "notes");
    session.lastMove = this.gestureStarted ? [...session.lastMove, ...moves] : moves;
    this.gestureStarted = true;
    this.onStateChanged();
  }

  private onStateChanged(): void {
    const session = this.session!;
    const wasSolved = session.solved;
    session.solved = isSolved(session.def, session.problem, session.history);
    const justSolved = session.solved && !wasSolved;
    if (justSolved) session.timer.finish(performance.now());
    if (!session.solved && session.timer.finished) {
      session.timer.reopen();
      this.updateTimer();
    }
    // A gesture on the board may still turn into a pinch, which takes its changes back, so the
    // hint closes once the gesture ends with them; closing at once would flicker.
    if (this.boardGesture) {
      this.boardGesture.changed = true;
      this.boardGesture.solved ||= justSolved;
    } else {
      this.closeHint(justSolved);
    }
    this.saveProgress();
    this.saveTime();
    this.renderTimer();
    this.render();
  }

  /** Puts the hint away after the board changed. */
  private closeHint(solved: boolean): void {
    this.dropHint();
    this.hintApplied = false;
    this.notice = solved ? this.solvedNotice() : null;
    if (solved) this.sendSolvingRecord();
  }

  /** Sends how the puzzle was solved, if the player agreed to, for improving the hints. */
  private sendSolvingRecord(): void {
    if (!__RECORD_FORM__ || !this.session!.solved || DEBUG || !sendsRecords()) return;
    const link = this.untimedRecordLink();
    // Undoing 最初から solves the puzzle once more, in the same way.
    if (link === this.settledRecord) return;
    this.settledRecord = link;
    void sendRecord(__RECORD_FORM__, link);
  }

  private untimedRecordLink(): string {
    const { def, problem, history } = this.session!;
    return this.shareLink(encodeRecord(def, problem, history.record, "none"));
  }

  private undo(): void {
    if (this.locked || this.boardGesture) return;
    if (this.session?.history.undo()) this.onHistoryMoved();
  }

  private redo(): void {
    if (this.locked || this.boardGesture) return;
    if (this.session?.history.redo()) this.onHistoryMoved();
  }

  private trialAction(action: (history: PlayHistory) => void): void {
    if (!this.session || this.locked || this.boardGesture) return;
    action(this.session.history);
    this.onHistoryMoved();
  }

  /** A solved board stays as it was solved, so that its record ends there; 最初から starts over. */
  private get locked(): boolean {
    return !!this.session?.solved;
  }

  private onHistoryMoved(): void {
    const session = this.session!;
    session.lastMove = [];
    // Moves come back with later times when 最初から is undone, or with a replay taken over.
    session.timer.catchUp(session.history.record.moves.reduce((latest, { time }) => Math.max(latest, time), 0), performance.now());
    this.onStateChanged();
  }

  private reset(): void {
    const session = this.session;
    if (!session || session.history.trialDepth > 0) return;
    const initial = session.def.createState(session.problem);
    if (!confirm("盤面とプレイ時間を最初の状態に戻しますか？")) return;
    session.history.restart(initial);
    session.timer.reset();
    this.updateTimer();
    this.onHistoryMoved();
  }

  private checkAnswer(): void {
    const session = this.session;
    if (!session) return;
    const result = session.def.check(session.problem, session.history.state);
    this.dropHint();
    this.notice = result.solved
      ? this.solvedNotice()
      : { message: result.errors[0].message, highlights: result.errors[0].highlights };
    this.render();
  }

  private solvedNotice(): { message: string; highlights: Highlight[]; success: boolean } {
    const message = this.session!.history.trialDepth > 0 ? "正解です！仮置きを確定すると完成です。" : "正解です！";
    return { message, highlights: [], success: true };
  }

  /** The solution, or why there is none to show. */
  private solution(): { board: BoardState } | { reason: string } {
    const session = this.session!;
    const { def, problem } = session;
    session.solveResult ??= def.solveAnswer(problem, def.createState(problem), SOLVE_TIME_LIMIT_MS);
    const { status, state } = session.solveResult;
    if (status === "solved") return { board: state };
    return { reason: status === "multiple" ? "この問題は答えが 1 つに決まりません" : "この問題の解を求められませんでした" };
  }

  private checkMistakes(): void {
    const session = this.session;
    if (!session) return;
    this.dropHint();
    this.withBusy(() => {
      const solution = this.solution();
      if ("reason" in solution) {
        this.notice = { message: `${solution.reason}。そのため、ミスを確認できませんでした。`, highlights: [] };
      } else {
        const mistakes = findMistakes(session.history.state, solution.board);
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
    this.dropHint();
    this.withBusy(() => {
      const solution = this.solution();
      this.notice =
        "board" in solution ? { message: "答えを表示しています。", highlights: [], board: solution.board } : { message: `${solution.reason}。`, highlights: [] };
      this.render();
    });
  }

  /**
   * Applies hints one after another as far as they lead, to see where they stop. The board shows the
   * progress as each hint is found in the worker, and the button can stop it between them or in one.
   */
  private advanceByHints(): void {
    const session = this.session;
    if (!session) return;
    this.dropHint();
    this.advancing = session;
    let count = 0;
    const stats = HintStats.of(session.def);
    const finish = (message: string) => {
      this.stopAdvancing();
      this.notice = { message: `ヒントで ${count} 回進めました。${message}`, highlights: [], details: stats.lines() };
      this.render();
    };
    const step = async () => {
      if (this.advancing !== session || this.session !== session) return;
      const startedAt = performance.now();
      const hint = await this.searchHint(session);
      if (!hint || this.advancing !== session) return;
      stats.add(hint, performance.now() - startedAt);
      const changes = hint.type === "deduction" ? hint.deduction.changes : hint.type === "hypothesis" ? hint.hypothesis.conclusion : null;
      if (!changes) {
        const timedOut = performance.now() - startedAt >= HYPOTHESIS_TIME_LIMIT_MS;
        finish(
          hint.type === "solved"
            ? "解き終わりました。"
            : hint.type === "contradiction"
              ? "盤面に矛盾があります。"
              : timedOut
                ? `${HYPOTHESIS_TIME_LIMIT_MS / 1000} 秒探しても、これ以上ヒントが見つかりません。`
                : "基本ルールや定石で進められず、どこを仮定しても矛盾にたどり着けません。",
        );
        return;
      }
      this.withGesture(() => this.applyChanges(changes));
      count++;
      this.notice = { message: `ヒントで進めています（${count} 回）。`, highlights: [], details: stats.lines() };
      this.render();
      void step();
    };
    $("btn-advance").textContent = "ヒントで進めるのを止める";
    this.notice = { message: "ヒントで進めています。", highlights: [] };
    this.render();
    void step();
  }

  private stopAdvancing(): void {
    if (this.advancing) this.cancelHintSearch();
    this.advancing = null;
    $("btn-advance").textContent = "ヒントで進める";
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

  /**
   * On a narrow screen the hint button sits in the bar among the buttons used while solving, so the
   * first hint on a puzzle asks first, for a player solving it without hints.
   */
  private pressHint(): void {
    const run = this.hintAction().run;
    if (!run) return;
    const firstHint = !this.hint && !this.notice?.board && !this.session?.history.record.moves.some((move) => move.kind === "hint");
    if (!NARROW_SCREEN.matches || !firstHint) return run();
    const dialog = $("confirm-hint") as HTMLDialogElement;
    dialog.returnValue = "";
    dialog.addEventListener("close", () => dialog.returnValue === "show" && run(), { once: true });
    dialog.showModal();
  }

  private nextHint(): void {
    const session = this.session;
    if (!session) return;
    this.notice = null;
    if (this.hint && this.hint.level < hintLevels(this.hint.hint)) {
      this.hint.level++;
      this.hint.step = hintSteps(this.hint.hint, this.hint.level) > 0 ? 0 : undefined;
      this.recordHint(this.hint);
      this.render();
      return;
    }
    if (this.hint || this.searching) return;
    void this.searchHint(session).then((hint) => {
      if (!hint) return;
      this.hint = { hint, level: 1 };
      this.recordHint(this.hint);
      this.render();
    });
  }

  /**
   * Searches for a hint on the board as it is, showing that it does. Null when the search was
   * cancelled, or the board changed meanwhile.
   */
  private async searchHint(session: Session): Promise<Hint | null> {
    const state = cloneState(session.history.state);
    const found = this.hintSearch.find(session.def, session.url, state, { lastMove: session.lastMove, timeLimitMs: HYPOTHESIS_TIME_LIMIT_MS });
    const render = () => this.render();
    const searching = { startedAt: performance.now(), ticks: [window.setTimeout(render, SEARCH_NOTICE_DELAY_MS), window.setInterval(render, 1000)] };
    this.searching = searching;
    this.render();
    try {
      const hint = await found;
      return this.session === session && statesEqual(state, session.history.state) ? hint : null;
    } finally {
      for (const tick of searching.ticks) window.clearTimeout(tick);
      if (this.searching === searching) this.endSearch();
    }
  }

  private cancelHintSearch(): void {
    this.hintSearch.cancel();
    this.endSearch();
  }

  /** Puts the hint away for what is told in its place, the one searched for included. */
  private dropHint(): void {
    this.cancelHintSearch();
    this.hint = null;
  }

  private endSearch(): void {
    if (!this.searching) return;
    for (const tick of this.searching.ticks) window.clearTimeout(tick);
    this.searching = null;
    this.render();
  }

  /** Keeps in the record how far a hint was shown; telling that the board is solved is no hint. */
  private recordHint(hint: HintSession): void {
    if (hint.hint.type === "solved") return;
    const { history } = this.session!;
    const shown = this.shownHint && statesEqual(this.shownHint.state, history.state) ? this.shownHint.move : undefined;
    this.shownHint = { move: history.showHint(hint.level, hintLevels(hint.hint), shown), state: cloneState(history.state) };
    this.saveProgress();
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
    return presentHint(this.session.def, this.session.problem, this.session.history.state, this.hint.hint, this.hint.level, this.hint.step, this.session.lastMove);
  }

  private pointerAction(secondaryButton: boolean): InputAction {
    return secondaryButton ? ALTERNATE_ACTION[this.inputMode] : this.inputMode;
  }

  private setInputMode(mode: InputMode): void {
    this.inputMode = mode;
    this.renderInputMode();
  }

  private renderInputMode(): void {
    const input = this.session?.def.input;
    const modes = input?.modes;
    const values = !modes && input?.cycles === true;
    $("input-mode").hidden = !modes && !values;
    $("input-mode").classList.toggle("values", values);
    $("btn-mode-secondary").hidden = values;
    if (modes) {
      $("btn-mode-primary").textContent = modes.primary;
      $("btn-mode-secondary").textContent = modes.secondary;
      $("btn-mode-cycle").textContent = modes.cycle?.label ?? "切り替え";
      $("btn-mode-primary").title = "";
      $("btn-mode-cycle").title = modes.cycle?.title ?? `なし→${modes.primary}→${modes.secondary}→なし の順に切り替えます`;
    } else if (values) {
      $("btn-mode-primary").textContent = "パネル";
      $("btn-mode-cycle").textContent = "順繰り";
      $("btn-mode-primary").title = "マスを押すと、そのそばに数字のパネルが開きます";
      $("btn-mode-cycle").title = "マスを押すたびに数字が順に変わります（右クリックで逆順）";
    }
    for (const mode of INPUT_MODES) $(`btn-mode-${mode}`).setAttribute("aria-pressed", String(this.inputMode === mode));
    $("btn-mode").textContent = `入力: ${$(`btn-mode-${this.inputMode}`).textContent} ▾`;
  }

  private setupCellPanel(): void {
    const panel = $("cell-panel");
    // Touching anything else closes it; a touch of the board decides once the tap ends.
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (this.cellPanel === null || !(e.target instanceof Node) || panel.contains(e.target) || $("btn-notes").contains(e.target) || this.session?.svg.root.contains(e.target)) return;
        this.closeCellPanel();
      },
      true,
    );
    window.addEventListener("scroll", () => this.renderCellPanel(), { capture: true, passive: true });
    window.addEventListener("resize", () => this.renderCellPanel());
    $("btn-notes").addEventListener("click", () => this.toggleNoteMode());
  }

  private toggleNoteMode(): void {
    this.noteMode = !this.noteMode;
    $("btn-notes").setAttribute("aria-pressed", String(this.noteMode));
    this.renderCellPanel();
  }

  /** The panel opens on a tap of a cell that takes values, but not when the tap steps through them. */
  private openCellPanel(): void {
    const session = this.session;
    const cell = session?.cursor ?? null;
    if (!session?.def.input.panel || cell === null || this.replaying) return;
    if (this.inputMode === "cycle" && !this.inputContext().notes) return;
    if (this.locked || !session.def.isEditable(session.problem, "cells", cell)) return;
    this.cellPanel = cell;
    this.renderCellPanel();
  }

  private closeCellPanel(): void {
    if (this.cellPanel === null) return;
    this.cellPanel = null;
    this.renderCellPanel();
  }

  /**
   * Below the cell, or above it near the bottom of the screen. For notes, of which a cell takes
   * several, it stays open until something else is touched.
   */
  private renderCellPanel(): void {
    const panel = $("cell-panel");
    const session = this.session;
    const cell = this.cellPanel;
    const keys = session?.def.input.panel?.(session.problem);
    if (!session || cell === null || !keys || this.replaying || session.cursor !== cell) {
      this.cellPanel = null;
      panel.hidden = true;
      return;
    }
    const notes = this.inputContext().notes;
    const { state } = session.history;
    panel.classList.toggle("notes", notes);
    panel.style.setProperty("--cols", String(Math.ceil(Math.sqrt(keys.length - 1))));
    const buttons = keys.map(({ label, key, value }) => {
      const pressed = value !== undefined && (notes ? (state.notes[cell] & (1 << value)) !== 0 : state.cells[cell] === value);
      const button = el("button", { type: "button", "aria-pressed": String(pressed) }, label);
      button.addEventListener("click", () => {
        this.withGesture(() => session.def.input.key?.(this.inputContext(), key));
        if (!notes) this.closeCellPanel();
      });
      return { button, value };
    });
    const actions = el("div", { class: "actions" }, ...buttons.filter((b) => b.value === undefined).map((b) => b.button));
    if (session.def.input.takesNotes) {
      const toggle = el("button", { type: "button", "aria-pressed": String(this.noteMode), title: $("btn-notes").title }, "メモ");
      toggle.addEventListener("click", () => this.toggleNoteMode());
      actions.append(toggle);
    }
    panel.replaceChildren(...buttons.filter((b) => b.value !== undefined).map((b) => b.button), actions);
    panel.hidden = false;
    const { svg, problem } = session;
    const { r, c } = problem.grid.cellPosition(cell);
    const rect = svg.root.getBoundingClientRect();
    const viewBox = svg.root.viewBox.baseVal;
    const scale = rect.width / viewBox.width;
    const left = rect.left + ((c + svg.margin) * svg.unit - viewBox.x) * scale;
    const top = rect.top + ((r + svg.margin) * svg.unit - viewBox.y) * scale;
    const size = svg.unit * scale;
    const { clientWidth, clientHeight } = document.documentElement;
    const gap = 4;
    const below = top + size + gap;
    const y = below + panel.offsetHeight <= clientHeight ? below : Math.max(gap, top - gap - panel.offsetHeight);
    const x = Math.min(Math.max(gap, left + size / 2 - panel.offsetWidth / 2), clientWidth - panel.offsetWidth - gap);
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
  }

  private renderEmpty(): void {
    const about = el("button", { type: "button" }, "解きほどきについて");
    about.addEventListener("click", () => this.showAbout());
    this.boardZoom?.reset();
    $("board").replaceChildren(
      el(
        "div",
        { class: "placeholder" },
        ...this.renderSavedPuzzles(),
        el("p", {}, "解きたい問題の URL か、数独の盤面を上の欄に貼り付けてください。"),
        el("p", {}, "読み込める URL: puzz.link・pzplus・pzv.jp（数独は 81 マスの盤面も）"),
        el("h2", {}, "対応しているパズル"),
        puzzleNames(),
        el("h2", {}, "問題の見つけ方"),
        el("ul", {}, ...puzzleSources()),
        about,
      ),
    );
    $("puzzle-info").replaceChildren();
    $("timer").hidden = true;
    $("hint-panel").replaceChildren();
    $("techniques").replaceChildren();
    $("btn-notes").hidden = true;
    $("input-mode").hidden = true;
    $("hint-panel").classList.remove("visible");
    document.body.classList.remove("panel-open", "solved", "trial", "replaying");
    document.body.classList.add("empty");
    document.title = APP_NAME;
    this.renderCellPanel();
  }

  /**
   * The puzzles played lately, the last one larger so that it is easy to get back to, each with
   * its board as it was left.
   */
  private renderSavedPuzzles(): HTMLElement[] {
    const saved = savedPuzzles().flatMap((entry) => {
      const url = parsePzprUrl(entry.query);
      const def = url && findPuzzleByPzprId(url.pid);
      if (!url || !def) return [];
      try {
        return [{ entry, url, def, problem: def.decode(url) }];
      } catch {
        return [];
      }
    });
    if (saved.length === 0) return [];
    // Drawing many large boards at once would hold the first screen up; each is drawn once in view.
    const drawers = new Map<Element, () => void>();
    const drawn = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        drawn.unobserve(target);
        drawers.get(target)?.();
      }
    });
    const item = ({ entry, url, def, problem }: (typeof saved)[number], latest: boolean) => {
      const preview = el("div", { class: "saved-preview" });
      // Keeps the place of the board until it is drawn, so that the list does not shift.
      preview.style.aspectRatio = `${problem.grid.cols + 0.6} / ${problem.grid.rows + 0.6}`;
      drawers.set(preview, () => {
        const state = this.restoreProgress(url, def, problem)?.state ?? def.createState(problem);
        const svg = new SvgBuilder(problem.grid.cols, problem.grid.rows, 48, 0.3);
        def.draw(svg, { problem, state, cursor: null, hypothetical: false, isTrial: () => false });
        preview.replaceChildren(svg.root);
      });
      drawn.observe(preview);
      const link = el(
        "a",
        { class: "saved-link", href: pageSearch(entry.query) },
        preview,
        el(
          "span",
          { class: "saved-text" },
          el("span", { class: "saved-name" }, def.name, el("span", { class: "size" }, ` ${problem.grid.cols}×${problem.grid.rows}`)),
          el("span", { class: "saved-date" }, entry.playedAt === null ? "" : formatPlayedAt(entry.playedAt, Date.now())),
          el("span", { class: "saved-status" }, savedStatus(entry)),
        ),
      );
      link.addEventListener("click", (e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        this.load(entry.query);
      });
      const remove = el("button", { type: "button", class: "saved-remove", title: "この問題の記録を削除します", "aria-label": "削除" }, "削除");
      remove.addEventListener("click", () => {
        if (!confirm(`${def.name} ${problem.grid.cols}×${problem.grid.rows} の記録を削除しますか？`)) return;
        forgetPuzzle(entry.query);
        this.renderEmpty();
      });
      return el(latest ? "div" : "li", { class: latest ? "saved-puzzle saved-latest" : "saved-puzzle" }, link, remove);
    };
    const removeAll = el("button", { type: "button", class: "saved-remove-all" }, "すべて削除");
    removeAll.addEventListener("click", () => {
      if (!confirm("すべての問題の記録（途中の盤面とプレイ時間）を削除しますか？")) return;
      forgetAllPuzzles();
      this.renderEmpty();
    });
    const [latest, ...rest] = saved;
    return [
      el(
        "section",
        { class: "saved-puzzles" },
        el("h2", {}, "前回の問題"),
        item(latest, true),
        ...(rest.length > 0 ? [el("h2", {}, "最近の問題"), el("ul", {}, ...rest.map((s) => item(s, false)))] : []),
        removeAll,
      ),
    ];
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
    this.inputMode = def.input.modes ? DEFAULT_INPUT_MODE : "primary";
    this.cellPanel = null;
    this.renderInputMode();
    $("puzzle-info").replaceChildren(
      el("h2", {}, `${def.name}`, el("span", { class: "size" }, ` ${problem.grid.cols}×${problem.grid.rows}`)),
      el("details", {}, el("summary", {}, "操作方法"), el("ul", {}, ...inputHelp.map((r) => el("li", {}, r)))),
      el("p", { class: "external" }, el("a", { href: def.rulesUrl, target: "_blank", rel: "noopener" }, "ルールを見る（ニコリ）")),
      el("p", { class: "external" }, el("a", { href: external, target: "_blank", rel: "noopener" }, "puzz.link で開く")),
    );

    $("btn-notes").hidden = !def.input.takesNotes;
    $("btn-notes").setAttribute("aria-pressed", String(this.noteMode));

    const sorted = def.techniques.slice().sort((a, b) => a.difficulty - b.difficulty);
    const kinds = (["rule", "pattern"] as const).filter((kind) => sorted.some((t) => t.kind === kind));
    const list = el(
      "details",
      { id: "technique-list" },
      el("summary", {}, kinds.map((kind) => TECHNIQUE_KIND_LABELS[kind]).join("と")),
      ...kinds.flatMap((kind) => [
        el("h3", {}, TECHNIQUE_KIND_LABELS[kind]),
        ...sorted
          .filter((t) => t.kind === kind)
          .map((t) => el("details", { "data-technique": t.id }, el("summary", {}, t.name), ...describeTechnique(def, t, true))),
      ]),
    );
    list.open = document.querySelector<HTMLDetailsElement>("#technique-list")?.open ?? false;
    $("techniques").replaceChildren(list);
  }

  private render(): void {
    const session = this.session;
    if (!session) return;
    document.body.classList.toggle("replaying", this.replaying !== null);
    document.title = pageTitle(session);
    this.renderCellPanel();
    const { moves } = session.history.record;
    ($("btn-replay") as HTMLButtonElement).disabled = moves.length === 0;
    ($("btn-share-record") as HTMLButtonElement).disabled = moves.length === 0;
    if (this.replaying) {
      this.playSlide(null);
      this.renderReplay(session, this.replaying);
      return;
    }
    this.saveHint(session);
    const view = this.currentHintView();
    const highlights = view?.highlights ?? this.notice?.highlights ?? [];
    const hypothetical = view?.hypotheticalState ?? this.notice?.board;
    const copy = view?.slide ? { shape: view.slide.shape, stop: view.slide.stop, from: this.slide?.key === this.slideKey(view) ? this.slide.at : null } : undefined;
    // A preview of what the hint decides keeps the board's colors, which would otherwise mark every
    // value as assumed; the frames show where it decides.
    this.drawBoard(session, session.history, hypothetical ?? session.history.state, highlights, hypothetical !== undefined && !view?.previewsChanges, view?.previewsChanges ? view.applicable : undefined, copy);
    this.playSlide(view);
    if (view && highlights.length > 0 && !this.sameView(view, this.revealed)) this.revealHighlights(session, highlights);
    this.revealed = view;
    const panelWasOpen = $("hint-panel").classList.contains("visible");
    this.renderHintPanel(view);
    const panelOpen = $("hint-panel").classList.contains("visible");
    document.body.classList.toggle("panel-open", panelOpen);
    document.body.classList.toggle("solved", session.solved);
    if (panelOpen && !this.notice?.success && !panelWasOpen && NARROW_SCREEN.matches && !document.body.classList.contains("board-fits")) $("board").scrollIntoView({ block: "start", behavior: "smooth" });
    const { history } = session;
    ($("btn-undo") as HTMLButtonElement).disabled = this.locked || !history.canUndo;
    ($("btn-redo") as HTMLButtonElement).disabled = this.locked || !history.canRedo;
    ($("btn-trial") as HTMLButtonElement).disabled = this.locked;
    ($("btn-reset") as HTMLButtonElement).disabled = history.trialDepth > 0;
    this.renderTrialControls(history);
    const action = this.hintAction(view);
    $("btn-hint").textContent = action.label;
    // Disabled, it would lose the focus during the search, and the next press of a key would go to the board.
    $("btn-hint").setAttribute("aria-disabled", String(!action.run));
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

  private renderReplay(session: Session, replaying: ReplaySession): void {
    const { record, step, board } = replaying;
    const last = record.moves[step - 1];
    const lastChanges = last?.kind === "changes" ? last.changes : [];
    this.drawBoard(session, board, board.state, highlightsOfChanges(lastChanges, "target"), false);
    this.renderTrialControls(board);
    const panel = $("hint-panel");
    // Built once per replay and updated in place: rebuilt on every move, it would close the menu of
    // the speed or drop the slider being dragged.
    replaying.controls ??= this.replayControls(replaying);
    const { root, play, playing, first, back, slider, forward, end, status } = replaying.controls;
    if (root.parentNode !== panel) panel.replaceChildren(root);
    const total = record.moves.length;
    play.textContent = replaying.timeout !== null ? "停止" : "再生";
    // Kept in place while hidden, so that the buttons beside it do not move.
    playing.style.visibility = replaying.timeout === null ? "hidden" : "visible";
    first.disabled = back.disabled = step === 0;
    forward.disabled = end.disabled = step === total;
    slider.value = String(step);
    const texts = [`${step} / ${total} 手`];
    if (last?.kind === "hint") texts.push(last.levels > 1 ? `ヒントを表示（${last.level} / ${last.levels} 段階まで）` : "ヒントを表示");
    else if (last && last.kind !== "changes") texts.push({ trial: "仮置き開始", accept: "仮置き確定", reject: "仮置き破棄" }[last.kind]);
    status.textContent = texts.join("　");
    this.renderTimer();
    panel.classList.add("visible", "showing-hint");
    document.body.classList.add("panel-open");
  }

  private replayControls(replaying: ReplaySession): ReplayControls {
    const button = (label: string, title: string, action: () => void) => {
      const b = el("button", { type: "button", title, "aria-label": title }, label) as HTMLButtonElement;
      b.addEventListener("click", action);
      return b;
    };
    const play = this.hintButton("再生", () => this.togglePlay());
    const close = button("閉じる", "再生を終える", () => this.closeReplay());
    const first = button("⏮", "最初へ", () => this.moveReplay(0));
    const back = button("◀", "1 手戻る", () => this.moveReplay(replaying.step - 1));
    const forward = button("▶", "1 手進む", () => this.moveReplay(replaying.step + 1));
    const end = button("⏭", "最後へ", () => this.moveReplay(replaying.record.moves.length));
    const slider = el("input", { type: "range", min: "0", max: String(replaying.record.moves.length), "aria-label": "再生位置" }) as HTMLInputElement;
    slider.addEventListener("input", () => this.moveReplay(Number(slider.value)));
    const { moves } = replaying.record;
    const hints = moves.flatMap((move, i) => (move.kind === "hint" ? [{ move, step: i + 1 }] : []));
    const marks = el(
      "div",
      { class: "replay-hint-marks" },
      ...hints.map(({ move, step }) => {
        const mark = button("", `ヒント（${move.level} / ${move.levels} 段階まで）の手へ`, () => this.moveReplay(step));
        mark.style.setProperty("--at", String(step / moves.length));
        return mark;
      }),
    );
    const complete = hints.filter(({ move }) => move.level === move.levels).length;
    const hintSummary =
      hints.length === 0 ? "ヒントなし" : `ヒント ${hints.length} 回${complete > 0 && hints.some(({ move }) => move.levels > 1) ? `（最後の段階まで ${complete} 回）` : ""}`;
    const speed = el("select", { "aria-label": "再生の速さ" }, ...[1, 2, 5, 10].map((x) => el("option", { value: String(x) }, `${x} 倍`))) as HTMLSelectElement;
    speed.value = String(replaying.speed);
    speed.addEventListener("change", () => (replaying.speed = Number(speed.value)));
    const skip = el("input", { type: "checkbox" }) as HTMLInputElement;
    skip.checked = replaying.skipPauses;
    skip.addEventListener("change", () => (replaying.skipPauses = skip.checked));
    const status = el("span", {});
    const playing = el("span", { class: "replay-playing" }, "● 再生中");
    const root = el(
      "div",
      {},
      el("div", { class: "hint-controls" }, el("div", { class: "hint-level" }, replaying.code !== null ? "共有された手順" : "解いた手順", " ", playing), el("div", { class: "hint-actions" }, play, close)),
      el("div", { class: "replay-steps" }, first, back, el("div", { class: "replay-track" }, slider, marks), forward, end),
      el("p", { class: "replay-hints" }, hintSummary),
      el("p", { class: "replay-status" }, status),
      // Apart from the status, whose text changes, so that they stay in place.
      el("p", { class: "replay-options" }, speed, el("label", { title: `手と手の間が ${REPLAY_MAX_PAUSE_MS / 1000} 秒より長いところを ${REPLAY_MAX_PAUSE_MS / 1000} 秒に縮めます` }, skip, " 長考をスキップ")),
      ...(replaying.code !== null ? [el("p", {}, button("この盤面から解く", "再生している盤面を自分の盤面にして解き進めます", () => this.solveFromReplay()))] : []),
    );
    return { root, play, playing, first, back, slider, forward, end, status };
  }

  /** What tells the slide of a view from another: the level it is shown at and the step it opens at. */
  private slideKey(view: HintView): string {
    return `${this.hint?.level}:${view.slide?.opens}`;
  }

  /**
   * Keeps the slide of the view playing: once from where it opens unmoved, each stop following
   * the one before after a rest, until the last or until it is stepped by hand. Nothing is left
   * pending when the view shows no slide.
   */
  private playSlide(view: HintView | null): void {
    const before = this.slide;
    if (before?.timeout != null) clearTimeout(before.timeout);
    const shown = view?.slide;
    const hint = this.hint;
    if (!view || !shown || !view.steps || !hint) {
      this.slide = null;
      return;
    }
    const key = this.slideKey(view);
    const opened = before?.key !== key;
    const playing = !REDUCED_MOTION.matches && (opened ? !shown.stop : before.playing) && view.steps.current < shown.ends;
    const { level, step } = hint;
    const timeout = playing
      ? window.setTimeout(() => {
          if (this.hint === hint && hint.level === level && hint.step === step) this.stepHint(1, true);
        }, shown.stop ? SLIDE_STOP_MS : SLIDE_OPEN_MS)
      : null;
    this.slide = { key, at: shown.stop ?? { dr: 0, dc: 0 }, playing, timeout };
  }

  /** Plays the slide shown again from where it opens. */
  private replaySlide(): void {
    const view = this.currentHintView();
    if (!this.hint || !view?.slide) return;
    this.hint.step = view.slide.opens;
    this.slide = null;
    this.render();
  }

  private sameView(a: HintView, b: HintView | null): boolean {
    return b !== null && JSON.stringify([a.title, a.paragraphs]) === JSON.stringify([b.title, b.paragraphs]) && a.steps?.current === b.steps?.current;
  }

  /** Scrolls an enlarged board to the places a hint points at. */
  private revealHighlights({ svg, def, problem }: Session, highlights: Highlight[]): void {
    const geometry = geometryOf(def, problem);
    const boxes = highlights.map((h) => extentOf(geometry, h));
    const rect = svg.root.getBoundingClientRect();
    const viewBox = svg.root.viewBox.baseVal;
    const scale = rect.width / viewBox.width;
    const toX = (x: number) => rect.left + ((x + svg.margin) * svg.unit - viewBox.x) * scale;
    const toY = (y: number) => rect.top + ((y + svg.margin) * svg.unit - viewBox.y) * scale;
    this.boardZoom?.reveal({
      left: toX(Math.min(...boxes.map((b) => b[0]))),
      top: toY(Math.min(...boxes.map((b) => b[1]))),
      right: toX(Math.max(...boxes.map((b) => b[2]))),
      bottom: toY(Math.max(...boxes.map((b) => b[3]))),
    });
  }

  /** `previewed` are changes drawn on the board before they are applied, lighter than the rest. */
  private drawBoard(session: Session, history: PlayHistory, state: BoardState, highlights: Highlight[], hypothetical: boolean, previewed: Change[] = [], slide?: SlideCopy): void {
    const { svg, def, problem } = session;
    const geometry = geometryOf(def, problem);
    const { grid } = problem;
    svg.clear();
    svg.root.classList.toggle("hypothetical", hypothetical);
    const isTrial = (layer: Layer, index: number) =>
      history.isTrial(layer, index) && state[layer][index] === history.state[layer][index];
    def.draw(svg, { problem, state, cursor: session.cursor, hypothetical, isTrial });
    if (!hypothetical) this.drawTrialMarkers(session, history);
    // Painted by attributes: shapes the stylesheet does not reach are filled black by default.
    svg.group("preview-veil", () => {
      for (const ch of previewed) {
        if (ch.layer === "edges") {
          svg.line(...geometry.edgeSegment(ch.index), { stroke: "#fff", "stroke-width": 6, "stroke-linecap": "round", opacity: 0.55 });
        } else {
          const { r, c } = grid.cellPosition(ch.index);
          svg.rect(c, r, 1, 1, { fill: "#fff", opacity: 0.55 });
        }
      }
    });
    const drawn = drawHighlights(svg, geometry, highlights, slide);
    const { from, stop } = slide ?? {};
    if (!drawn || !from || !stop || (from.dr === stop.dr && from.dc === stop.dc) || REDUCED_MOTION.matches) return;
    const { copy, marks } = drawn;
    const moved = ({ dr, dc }: { dr: number; dc: number }) => ({ transform: `translate(${dc * svg.unit}px, ${dr * svg.unit}px)` });
    copy.animate([moved(from), moved(stop)], { duration: SLIDE_MOVE_MS, easing: "ease-in-out" });
    marks.animate([{ opacity: 0 }, { opacity: 0, offset: 0.9 }, { opacity: 1 }], { duration: SLIDE_MOVE_MS * 1.2 });
  }

  private drawTrialMarkers({ svg, def, problem }: Session, history: PlayHistory): void {
    const { grid } = problem;
    const geometry = geometryOf(def, problem);
    svg.group("trial-markers", () => {
      for (const { start } of history.trials) {
        if (!start) continue;
        if (start.layer !== "edges") {
          const { r, c } = grid.cellPosition(start.index);
          svg.rect(c + 0.06, r + 0.06, 0.88, 0.88, { class: "trial-marker" });
        } else {
          const [x1, y1, x2, y2] = geometry.edgeSegment(start.index);
          const [left, right, top, bottom] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)];
          if (y1 === y2) svg.rect(left + 0.1, top - 0.18, right - left - 0.2, 0.36, { class: "trial-marker" });
          else svg.rect(left - 0.18, top + 0.1, 0.36, bottom - top - 0.2, { class: "trial-marker" });
        }
      }
    });
  }

  /**
   * What the hint button does next. One button leads through a whole hint and on to the next one:
   * more levels, the steps of an assumption, applying it, then the next hint, so that it can be
   * pressed again and again without moving.
   */
  private hintAction(view = this.currentHintView()): { label: string; run: (() => void) | null } {
    const answer = this.notice?.board;
    if (this.searching) return { label: "ヒント", run: null };
    if (!view && answer) return { label: "盤面に反映", run: () => this.applyAnswer(answer) };
    if (!view) return { label: this.hintApplied && !this.notice ? "次のヒント" : "ヒント", run: () => this.nextHint() };
    const hint = this.hint!;
    const { steps, applicable } = view;
    if (steps && steps.current < steps.total) return { label: view.stepLabel ?? "次の手", run: () => this.stepHint(1) };
    if (hint.level < hintLevels(hint.hint)) return { label: "もっとヒント", run: () => this.nextHint() };
    if (applicable) return { label: "盤面に反映", run: () => this.applyHint(applicable) };
    return { label: "もっとヒント", run: null };
  }

  /** A technique opened keeps the focus, though the text naming it is made anew. */
  private renderHintPanel(view: HintView | null): void {
    const panel = $("hint-panel");
    const pressed = panel.contains(document.activeElement) ? document.activeElement!.textContent : null;
    this.fillHintPanel(panel, view);
    if (pressed !== null) [...panel.querySelectorAll("button")].find((button) => button.textContent === pressed)?.focus({ preventScroll: true });
  }

  private fillHintPanel(panel: HTMLElement, view: HintView | null): void {
    const searchedMs = this.searching ? performance.now() - this.searching.startedAt : 0;
    if (this.searching && !this.advancing && searchedMs >= SEARCH_NOTICE_DELAY_MS) {
      const seconds = Math.floor(searchedMs / 1000);
      const searching = el("p", { class: "searching" }, seconds > 0 ? `ヒントを探しています（${seconds} 秒）` : "ヒントを探しています");
      this.showBelowControls(panel, "ヒント", [this.copiedNotice(), searching]);
      return;
    }
    if (!view && !this.notice && this.hintApplied) {
      this.showBelowControls(panel, "ヒント", [el("p", {}, "盤面に反映しました。")]);
      return;
    }
    const answer = this.notice?.board;
    if (!view && answer) {
      this.showBelowControls(panel, "答え", [el("p", {}, this.notice!.message)]);
      return;
    }
    if (!view) {
      const details = this.notice?.details ? [el("ul", { class: "notice-details" }, ...this.notice.details.map((line) => el("li", {}, line)))] : [];
      panel.replaceChildren(...(this.notice ? [el("div", { class: this.notice.success ? "notice success" : "notice" }, this.notice.message, ...details)] : []));
      panel.classList.toggle("visible", this.notice !== null);
      panel.classList.remove("showing-hint");
      return;
    }
    const hint = this.hint!;
    const levels = hintLevels(hint.hint);
    const { steps } = view;
    const plays = view.slide !== undefined && view.slide.opens < view.slide.ends && !REDUCED_MOTION.matches;
    const lead = steps ? (view.lead ?? 0) : view.paragraphs.length;
    const counted = steps
      ? [
          el("div", { class: "steps" }, el("span", {}, steps.caption ?? `${steps.current} / ${steps.total}`)),
          ...(steps.within ? [...this.hintText("p", steps.within.lead), el("div", { class: "steps within" }, el("span", {}, steps.within.caption))] : []),
        ]
      : [];
    const paragraphs = (ps: HintText[]) => ps.flatMap((p) => this.hintText("p", p));
    const content = [this.copiedNotice(), ...this.hintText("h3", view.title), ...paragraphs(view.paragraphs.slice(0, lead)), ...counted, ...paragraphs(view.paragraphs.slice(lead)), this.hintReport(view, levels)];
    this.showBelowControls(panel, levels > 1 ? `ヒント ${hint.level} / ${levels}` : "ヒント", content, { first: hint.level === 1, plays });
  }

  /** The way back is shown with a hint only, and the button playing its slide again where it plays one. */
  private showBelowControls(panel: HTMLElement, level: string, content: HTMLElement[], hint?: { first: boolean; plays: boolean }): void {
    const { root, back, replay } = this.hintControls;
    this.hintControls.level.textContent = level;
    back.hidden = !hint;
    back.setAttribute("aria-disabled", String(hint?.first ?? false));
    replay.hidden = !hint?.plays;
    if (root.parentNode !== panel) panel.replaceChildren(root);
    while (root.nextSibling) root.nextSibling.remove();
    panel.append(...content);
    panel.classList.add("visible", "showing-hint");
  }

  private copiedNotice(): HTMLElement {
    return el("p", { class: "notice" }, this.copied && performance.now() < this.copied.until ? this.copied.told : "");
  }

  private hintReport(view: HintView, levels: number): HTMLElement {
    const { level } = this.hint!;
    const { steps } = view;
    const title = (typeof view.title === "string" ? [view.title] : view.title).map((part) => (typeof part === "string" ? part : (this.session!.def.techniques.find((t) => t.id === part.technique)?.name ?? ""))).join("");
    const where = `ヒント ${level} / ${levels}${steps ? `（${steps.caption ?? `${steps.current} / ${steps.total}`}）` : ""}`;
    const href = hintReportUrl(this.session!.def.name, this.boardLink()!, { level: where, title });
    return el("p", { class: "hint-report" }, el("a", { href, target: "_blank", rel: "noopener", title: "GitHub の投稿画面を、この盤面とヒントの URL を入れて開きます" }, "このヒントの改善を提案する"));
  }

  /** The text, with the descriptions opened of the techniques it names following it. */
  private hintText(tag: "h3" | "p", text: HintText): HTMLElement[] {
    const hint = this.hint!;
    const { def } = this.session!;
    const opened = (hint.opened ??= new Set());
    const descriptions: HTMLElement[] = [];
    const parts = (typeof text === "string" ? [text] : text).map((part) => {
      if (typeof part === "string") return part;
      const technique = def.techniques.find((t) => t.id === part.technique);
      if (!technique) return "";
      const open = opened.has(technique.id);
      const button = el("button", { type: "button", class: "technique-ref", "aria-expanded": String(open), title: open ? "説明を閉じます" : "説明を開きます" }, technique.name);
      button.addEventListener("click", () => {
        if (open) opened.delete(technique.id);
        else opened.add(technique.id);
        this.render();
      });
      if (open) {
        const caption = el("p", { class: "technique-caption" }, `${TECHNIQUE_KIND_LABELS[technique.kind]}「${technique.name}」とは`);
        descriptions.push(el("aside", { class: "technique-description" }, caption, ...describeTechnique(def, technique, false)));
      }
      return button;
    });
    return [el(tag, {}, ...parts), ...descriptions];
  }

  /** The main button of the hint panel, disabled without an action. */
  private hintButton(label: string, action: (() => void) | null): HTMLButtonElement {
    const button = el("button", { type: "button", class: "primary hint-main" }, label) as HTMLButtonElement;
    button.disabled = !action;
    if (action) button.addEventListener("click", action);
    return button;
  }

  /** Controls come first, so that they stay in place while stepping through. */
  private createHintControls(): HintControls {
    // Going forward is the hint button's; going back, the other way through the same steps, is here.
    const back = el("button", { type: "button" }, "◀ 戻る") as HTMLButtonElement;
    back.addEventListener("click", () => this.previousHint());
    // Beside the way back, not below it with the count: on a narrow screen a row more would push the end of the text out of the panel.
    const replay = el("button", { type: "button", class: "slide-replay", title: "もう一度再生します", "aria-label": "もう一度再生" }, "↻ 再生") as HTMLButtonElement;
    replay.addEventListener("click", () => this.replaySlide());
    const close = el("button", { type: "button" }, "閉じる");
    close.addEventListener("click", () => {
      this.dropHint();
      this.hintApplied = false;
      this.notice = null;
      this.render();
    });
    const level = el("div", { class: "hint-level" });
    return { root: el("div", { class: "hint-controls" }, level, el("div", { class: "hint-actions" }, replay, back, close)), level, replay, back };
  }

  private applyHint(changes: Change[]): void {
    this.withGesture(() => this.applyChanges(changes));
    this.hintApplied = true;
    this.render();
  }

  /** Undoes the hint button: a step of an assumption back, or a level back. */
  private previousHint(): void {
    const hint = this.hint;
    if (!hint) return;
    const steps = hintSteps(hint.hint, hint.level);
    if (steps > 0 && hint.step !== 0) {
      this.stepHint(-1);
      return;
    }
    if (hint.level === 1) return;
    hint.level--;
    hint.step = undefined;
    this.render();
  }

  /** `playing` when a slide moves on by itself: any other step leaves it where it is put. */
  private stepHint(delta: number, playing = false): void {
    if (!this.hint) return;
    if (this.slide && !playing) this.slide.playing = false;
    const total = hintSteps(this.hint.hint, this.hint.level);
    if (total === 0) return;
    const current = this.hint.step ?? total;
    this.hint.step = Math.max(0, Math.min(total, current + delta));
    this.render();
  }
}
