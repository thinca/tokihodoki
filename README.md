# 解きほどき (Tokihodoki)

A static web app for solving pencil puzzles with step-by-step hints.
Instead of revealing the answer, the hint tells you where to look, which basic rule (基本ルール) or well-known pattern (定石) applies, and which assumption leads to a contradiction.

## Usage

Building needs Rust, [wasm-pack](https://github.com/wasm-bindgen/wasm-pack) and the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`), as the engine is partly compiled to WebAssembly; `npm run dev`, `build` and `test` build it first (`npm run wasm`).

```sh
npm install
npm run dev      # development server
npm run build    # static files in dist/
npm test
```

Paste a puzzle URL from puzz.link, pzplus or pzv.jp (e.g. `https://puzz.link/p?slither/5/5/cbcbcddad`), or open `index.html?slither/5/5/cbcbcddad` directly. A puzzle opens as soon as it is pasted, and pasted text that does not open tells why at once; typed text opens with Enter.
A sudoku can also be pasted as its 81 cells, row by row, with `.` or `0` for blanks; line breaks and the separators of printed grids are ignored, and a URL carrying the 81 cells in a parameter, such as SudokuWiki's `?bd=`, works too.
Prefixing the query with `debug=1&` (`index.html?debug=1&slither/5/5/cbcbcddad`, or `index.html?debug=1` alone), the form of options pzprjs also accepts, shows debugging features: 答えを見る (show the answer), ヒントで進める (apply hints one after another until they stop, looking longer for assumptions than a hint does, to find boards where the hints fall short, then telling how hard they found the board: how many hints of techniques and of assumptions, how many steps the assumptions took, the hardest technique and the search time, which drop on the same puzzles as the hints improve; `src/core/hint-stats.ts`) and a menu of the samples in the header. The samples are for development only, as there are too few of them and some are generated; the first screen and the dialog about the app point to sites with puzzles instead.
Progress is saved in `localStorage` per puzzle (`src/ui/saved-puzzles.ts`), with when it was last played: when a move was last made, or when it was last opened if it has none, as puzzles are often opened to be solved later. The first screen lists the saved puzzles, the last one played larger, each with its board as it was left, and lets their records be deleted one by one or all at once. The title in the header leads back to it from any puzzle, so that it serves as the menu.
"盤面を共有" copies a URL carrying the board after `#` (`src/core/board-code.ts`), so that others can open the puzzle as it is being solved. Opening it replaces the progress of the puzzle, after a confirmation if the progress differs, and the board is then dropped from the address. Trial values are shared as ordinary ones. The last move is shared too, as hints prefer what follows it, so that the board shows the hints its player was shown; reloaded progress takes it from the moves recorded. While a hint is shown, the URL carries its level and step as well, which open the hint there, so that a report on a hint shows its reader the very text it is about.
Gestures changing the elements the previous one changed, such as cycling a cell or a drag through shaded to unshaded, make one undo step with the last values, and none when they restore the board; one of the two only has to cover the other, as a repeated drag often misses a cell or passes one more. The moves leading to the board are recorded with the progress, undone ones left out, and trials entered, accepted and rejected included (`PlayHistory.record`). Hints shown are recorded too, with how many of their levels were shown, and stay through undo, as they were seen all the same. "手順を再生" replays them, marking where hints were shown under the slider and telling how many, and "手順を共有" copies a URL replaying them (`src/core/play-record.ts`), with the time of each move as finely as the player chooses, from none to milliseconds; finer times make longer URLs. A shared replay can be taken over as the progress from any move. Reloading the page resumes a replay where it was: a shared record stays in the URL while replaying, and the position is kept in the state of the page history. A hint left open is saved with its board, and opens again at the same level and step when the puzzle is opened next, as long as the board is still the same.

Supported puzzles: Slitherlink (`slither`), Nurikabe (`nurikabe`), Sudoku (`sudoku`), Heyawake (`heyawake`), Light Up (美術館, `akari`), Shikaku (四角に切れ, `shikaku`), Hashikake (橋をかけろ, `hashikake`), Masyu (ましゅ, `mashu`), Yajilin (ヤジリン, `yajilin`), Numberlink (ナンバーリンク, `numlin`), Evolmino (シンカミノ, `evolmino`).

The play time is measured while the page is visible and stops when the puzzle is solved. It is saved with the progress, and "最初から" resets it.

Trial mode (仮置き) works like puzz.link: values entered in trial mode are drawn in orange, the first move of each stage is marked, and stages can be nested, rejected one by one, or accepted at once.

In sudoku, tapping a cell opens a panel of digits beside it (`InputHandler.panel`), which closes once one is chosen; "順繰り" instead steps through the digits with each tap, as puzz.link does (`InputHandler.cycles`). Digits can be typed as well. メモ, beside the time below the board and in the panel, (or Shift with a digit) writes candidates small in a cell; the panel then stays open for more of them until something else is touched. Placing a digit removes it from the notes of its row, column and box. Hints and the solver ignore notes.

One button leads through hints: it shows the next level, steps through an assumption, applies the hint and starts the next one, so that it can be pressed again and again in place; the hint panel goes back the same way. On wide screens the board and the side column stand together in the middle: the tools used while solving (undo and trials) line up in even columns below the board; at the side, the actions on the puzzle as a whole (sharing, replaying, starting over) stand quietly below its name, and the checks and the hint button above the hint panel. On phones the controls, the hint button among them, come right below the board, with the hint panel opening below them, when the board leaves room for both; otherwise they stay at the bottom of the screen, above which the hint panel opens. Either way nothing above the hint button moves as hints are shown. There the hint button sits at the end of the bar, apart from the trial button by the menu button, and the first hint on a puzzle asks before it opens, so that a stray tap does not spoil it for a player solving without hints. The checks are in the menu. The input mode, seldom changed, is folded into one button showing the current mode, beside the time below the board, and its choices open from it.
The page works on phones. As one finger enters marks on the board, two fingers zoom and move it, and pinching it back restores its size (`src/ui/board-zoom.ts`); a mark the first finger entered before the second one came is taken back. Puzzles with two kinds of marks (e.g. shaded / unshaded cells, lines / crosses) have an input switch. With a mouse, a left click toggles the first mark and a right click the second one by default. On touch devices, each tap cycles through none, the first mark and the second mark by default (a right click cycles backwards).

## Hints

A hint for a rule or pattern first narrows down where to look, then names the rule or pattern with how it applies on this board, and finally shows the concrete deduction.
Hints name techniques rather than quoting them; pressing a name opens its description in the hint.
How best to narrow down depends on the puzzle and the technique, so a deduction may bring its own steps (`pointers`), as many as it needs. In sudoku, a hint names the digit to follow, then frames the row, column or box to look in. In the other puzzles, it tells what to look for, then frames what the deduction starts from (a clue, a point, an island, a room, ...) without showing what gets decided (`pointTo` in `src/puzzles/common.ts`).
Without them, a hint tells what to look for on the board without telling where, then frames everything the deduction involves.
The last of these steps mentions when the player's last move made it possible.

A hint for an assumption has three levels: the area, with why it is worth assuming (`describeAssumption`, e.g. a room with few ways to place its black cells); the value to assume, with the first rule or pattern it enables; and the hypothetical board, which can be replayed step by step until the contradiction.
A reason that holds whichever way something goes, as that a block joined to an arrow cell fits nowhere in the room of a later block in Evolmino, is checked by a few cases that cover every way (`reasonCases`): the hint puts each on the board and tells why it cannot be, one case at a time after telling what they share and cover (`reasonCasesIntro`), before the deduction, at a level of its own or as steps before the step of an assumption, and after the last step for a contradiction told so. After them it tells what they lead to (`afterCases`) in place of the whole message, which is for where the reason is read without its cases. A case may name places of its own, which are shown with that case alone.
A reason that a shape, moved without turning, lies nowhere in a room is shown by moving it (`slides`), as that the cells a block joined to an arrow cell surely holds, in one piece, lie nowhere in the room of a later block in Evolmino: after the cases and before the deduction, the hint lays a copy of the shape over the room at each shift that keeps it within the rows and columns the room spans (`slideStops` in `src/puzzles/common.ts`), marking the cells each leaves outside, with one short text beside them all. It plays once when its level opens and can be played again; the hint button and the way back step through its stops as through the cases, and with reduced motion nothing moves by itself. A slide of one stop is a picture of the shape laid there. Only a hint given on the board shows it: a step of an assumption tells the reason by its message alone.
The contradiction is told with the last step, on one board; where both fill cells, as a shape and the room it is laid in, it is told after the step instead, on a board of its own, as fills of the two over the same cells would read as one.
Candidates for assumptions are tried in the order a player would consider them (`assumptionCandidates`, e.g. rooms with few placements or line ends with few ways to go on first), and the first one reaching a contradiction within a few steps is taken; otherwise, of those reaching it about as soon as the soonest, the one whose conclusion leads furthest.

Hints mark the board with frames and labels rather than colors, which the board already uses for its own states (shaded, decided or trial values).
In sudoku, light bands along the rows and columns that rule a digit out lead the eye from the digit to the cells it rules out (`"sweep"` highlights).
The text refers to places by their labels: `?` for what the deduction decides, letters for the reasons the message names (`labeled` in `src/puzzles/common.ts`), `仮` for an assumption and `!` for a contradiction. A step of an assumption is lettered again in the order its cases and its message name the places (`lettersAsRead`), what it decides included, with a letter for each group of cells it decides apart from the others. One place lying in parts, as the cells a block may spread over, carries its letter once (`whole`).

When several places can be advanced with the easiest applicable technique, the one that follows the player's last move is chosen, as players look around where they have just played.
A deduction that tells part of its reason by nothing a player can check on the board (`unchecked`), as that the shape of a block does not go with another, is given only where no other deduction is told in full.
A puzzle can mark some changes as key changes (`isKeyChange`, e.g. lines rather than crosses in Slitherlink). Then a deduction making a key change is shown first, unless easier techniques alone lead to one: then a step on their way comes first, so that a hard technique is not shown where easy ones make progress too. Otherwise the hint is a step on the way to the nearest key change, found by propagating and tracing the reasons back.

Hints are computed in `src/core/engine.ts`:

- Techniques are tried in ascending `difficulty`. The first one that decides something becomes the hint.
- If no technique applies, undecided elements are assumed to take each candidate value and propagated with the techniques. They are tried in the order a quick look-ahead with the easiest techniques suggests: first the elements where it already leads every value but one to a contradiction, the more the value left decides the earlier, then those whose values decide the most. On collected Heyawake and Hashi puzzles, the puzzles' own order found an assumption reaching a contradiction no more often than random; trying first those breaking the soonest made the hints need more assumptions, as what such an assumption concludes often leads nowhere, while this order needs fewer steps in all. The first assumption reaching a contradiction within a few steps becomes the hint. If there is none, it is, of those at most a few steps longer than the soonest, the one after whose conclusion the techniques decide the most (`gain`): an assumption that decides only its own element is followed by another, and taking the soonest whatever it concluded made the hints of the collected puzzles need a quarter more assumptions. Its deductions are then reduced to those the contradiction needs, by leaving each one out in turn and checking that the rest still follow and still reach a contradiction.
- When no single assumption reaches a contradiction, as on hard boards, assumptions are tried again reading one level deeper: wherever the techniques stop inside an assumption, another assumption is made, the one breaking the soonest and of those the first in the order of the candidates, and the value whose other leads to a contradiction becomes a step ("? をさらに…と仮定すると、…"), told with that contradiction and the techniques leading to it. The inner assumptions follow the easier half of the techniques only, as a player reads them quickly; following all of them made a hint take minutes. The first such assumption reaching a contradiction becomes the hint, however long: none of them reads quickly, and trying them all for the shortest took over ten seconds a hint on a 10×10 board. Its steps are reduced like those of any assumption, the inner assumptions among them.
- What is computed runs in WebAssembly (`wasm/`, in Rust), and what is told stays in TypeScript. The techniques find there what they decide, with the numbers their explanations need (`facts`), and the search tries out the assumptions there, as it is where the time goes, telling for each only which value fails, within how many steps and what it concludes (`Assessment`). The TypeScript side turns the facts into texts and highlights, the ones players report on and that change the most, which would otherwise need a rebuild for each word. The assumption chosen is followed again there (`followAssessment`), calling the compiled techniques step by step, so that the hint shows its steps. Moving the search there made it about twice as fast as the same work in JavaScript.
- 答えを見る and "ミスチェック" solve the puzzle from the initial state with `solveAnswer` and compare it with the player's board. They need the solution only, not a way a player would follow, so each puzzle puts its rules to the SAT solver of `src/core/sat.ts`, which is far faster than the techniques on large boards, and finds whether the solution is unique by solving again without it. Rules such as connectivity, which would take too many clauses up front, are added as clauses ruling out each solution that breaks them (`apartCuts` in `src/puzzles/common.ts`).

## Architecture

```
src/
  core/
    grid.ts            cells / edges / vertices geometry
    pzpr-url.ts        pzprjs URL parser and encoders
    types.ts           PuzzleDefinition, Technique, BoardState, ...
    engine.ts          choosing the hint, following and simplifying assumptions
    sat.ts             SAT solver, for the answer and the mistake check
    native.ts          loads the compiled engine and adapts its search and findings
    play-history.ts    undo / redo and trial mode
    hint-presenter.ts  turns a hint into what to display per level
  puzzles/
    registry.ts        list of supported puzzles
    <puzzle>/          model, techniques and definition of each puzzle
  ui/                  DOM / SVG rendering and input
  native/              the compiled engine, built from wasm/ (not in git)
wasm/
  src/engine.rs        propagation and the search for assumptions
  src/<puzzle>.rs      the techniques of a puzzle, finding deductions and their facts
scripts/
  generate-samples.ts  generates uniquely solvable sample puzzles for a difficulty tier
  grade-puzzles.ts     grades puzzles by the techniques and assumptions the hints lead through
  bench.ts             times how long the hints take to lead through puzzles
  discover.ts          finds how puzzles can be solved from their rules alone
  rediscover.ts        checks that analysis against the techniques of the hints
  check-hints.ts       checks the hints as the page shows them, for what can be told without a reader
  review-hints.ts      has Claude read the hints as the page shows them and tell what is wrong
```

### Sharing

URLs of boards and records must open for good, as they are posted where they cannot be corrected. What follows `#` is a character telling the format, two check digits, and the numbers `src/core/board-code.ts` and `src/core/play-record.ts` write. A text of an unknown format or a damaged one opens the puzzle alone and says so.

These can change without a new format:

- A puzzle may let the player change elements of another layer, such as cells beside edges, as each text tells the layers it holds.
- Fields can be added at the end of a board or a record: an earlier text reads as 0 there.
- Kinds of moves and time precisions can be added at the end of their lists.

Anything else that changes what the numbers mean needs a new format: the order or the number of the elements in a layer (`Grid`, the links of Hashikake, `isEditable` within a layer), the meaning of a value, or the layers themselves. Take a character not used yet for new texts, and keep reading the earlier format, with the order and values it was written with. A record is played again when opened, so `impliedChanges` and `PlayHistory` must keep playing the moves of earlier ones.

`test/share-codes.test.ts` keeps texts of every puzzle as they were shared. When it fails, URLs already shared are broken, so mend the reading, not the texts.

The hint of a shared board is searched for again when it is opened, and only its level and step are shared. It may differ once the hints change, which is not promised; to see the very hint, open the URL in the version it was shared from.

### Adding a puzzle

1. Create `src/puzzles/<id>/` implementing `PuzzleDefinition` (`src/core/types.ts`): URL decoding, rules check, the rules for the SAT solver (`solver.ts`), drawing and input.
   Elements live in the cell and edge layers. Edges need not be the sides of cells: give `edgeSegment` where each lies, and hints are drawn along it, as for the bridges of Hashikake, or the lines of Masyu, which join the centers of cells across their sides.
   Let the elements hold what a player marks while solving, which may be more than the answer needs: crosses for no line, or in Hashikake, a first bridge for "at least one" and a second one for two, which fits the undecided-to-decided values the hints work with. `scripts/discover.ts` tells which marks a puzzle needs (see [Finding techniques from the rules](#finding-techniques-from-the-rules)).
2. Write the computation in Rust, in `wasm/src/<puzzle>.rs` (as Light Up), exported from `wasm/src/lib.rs`: implement `Puzzle` with each technique finding what it decides and the `facts` its explanation tells, documented in its finder, the rules the board breaks, and the candidates to assume. Every deduction must be sound, because the solver and the uniqueness guarantee of the samples rely on it.
3. Write the techniques as `Technique` objects with `compiledTechnique` (`src/core/native.ts`), turning the facts into texts and highlights, and give the definition `native` from `nativeSearch` and a `findContradiction` telling the broken rule the compiled engine names.
   Set `kind` to `"rule"` (基本ルール) when the deduction follows from applying a rule to one place, regardless of particular numbers or shapes.
   Set it to `"pattern"` (定石) for a conclusion worth memorizing for a particular number or shape, such as a 0 in Slitherlink or two adjacent 3s; these are special cases or combinations of the rules.
   The `message` of a deduction tells why, leaving out what is decided: the hint follows it with "? は「…」に決まります。".
   The `guide` is shown with the name of the technique, before the answer: it tells how the technique applies on this board, naming the same labels, without telling what is decided.
   Give each pattern an `example` board; it is shown in the technique list with the pattern applied, its labels and the explanation the last hint would give.
   Write the texts following [Writing hints](docs/hint-guidelines.md).
   Slitherlink patterns that depend only on an arrangement of clues can be written with `shapeTechnique` (`src/puzzles/slither/shapes.ts`), which derives what they decide.
4. Register the definition in `src/puzzles/registry.ts` and add samples to `src/samples.ts`.

`test/solve.test.ts` checks that every sample can be completed only by following hints. `test/native.test.ts` checks on the samples that the compiled search counts the steps of each assumption as following it with the techniques here does, which the hint relies on.

### Collecting techniques

Hints are only as good as the techniques behind them: where none applies, a hint falls back on an assumption, which is harder to learn from.
Collect them in this order.

1. Cover the rules. For each rule, write the basic rules (基本ルール) that apply it to one place. Without them, even easy boards need assumptions.
2. Take the patterns (定石) from published explanations:
   - first Nikoli's (the rules pages and the explanations of how to solve), whose names are used;
   - then ペンシルパズル Wiki;
   - then other guides, such as books and the solution methods of English Wikipedia.
   Keep the page each one comes from for `source`.
3. Find what is still missing on real puzzles made by people, as generated ones are solved in monotonous ways.
   - Take puzzles from パズルスクエアJP (puzz.link links), across difficulties.
   - Run `node scripts/grade-puzzles.ts <url...>` to see which techniques each needs and how many assumptions, or `@<file>` for a file listing them, which then tells per puzzle type how many the techniques solve alone, with assumptions, or not at all.
     Keep such lists out of the repository, as the puzzles are others' works; `.tmp/` is ignored by git.
     Run it again after adding techniques to see what they changed.
   - Look at the boards where the hints fall back on assumptions or stop (ヒントで進める in debug mode shows them), and find the reasoning a player would use there.
   - Then look for its name and source.
4. Classify each as a basic rule or a pattern, give patterns an example, and check the texts against [Writing hints](docs/hint-guidelines.md).

### Finding techniques from the rules

For a puzzle with few published explanations, `node scripts/discover.ts <url...> | @<file>` finds how it can be solved from its rules alone, to tell what its techniques are and what its players need to mark.
State the puzzle for it in `scripts/discovery/<puzzle>.ts` as elements taking a few values, rules split into instances over a few elements (an island's number, two cells side by side), and rules over the whole board (connectivity); `scripts/discovery/engine.ts` tells how.
It solves each puzzle in the smallest steps available: a step combines as few rule instances as it can, as a player takes the simplest reasoning first, and for each step it cuts down what it needs to know to a minimal set.

- `steps by kind` tells which combinations of rule instances solving takes: those of one instance are the basic rules, and frequent combinations are candidates for patterns. `--forms` lists them by form, with an example of each. A rule instance may tell its form by what is left of it: a room of へやわけ by how many black cells it still needs against the most its undecided cells hold apart, so that one form covers rooms of any size and shape. With the global rules, a form tells each kind of knowledge once, as how long a wall runs does not change it.
- `knowledge the steps need` tells what is known of the elements the steps rely on, while they are still undecided: knowledge that no single rule instance shows from the decided elements is what a player has to note down.
- Each notation given with the model is a way the board could record what is known (as bridges drawn for "at least" and crosses for none); the count of what each neither records nor shows again within `--rederive` levels tells which marks the puzzle's input needs.
- `--count=<n>` adds steps that count, for rules stated also as sums (an island's number, a room's): the bounds of up to n sums added or subtracted where they share elements. `--packing` adds splitting a sum into pairs of elements that cannot both take their most. Counting reaches where trying every way of a rule instance is beyond `--scope`.
- `--branch=<n>` adds steps that split on a rule instance with at most n ways left, follow each way with the simplest steps, and take what holds in all, as a player reasons "either way". Such a step reaches cells far from the rule instance, which steps combining instances that share elements do not. `--eliminate` lets it also rule out the ways that break a rule, which is close to assuming them.
- `--relate=<n>` adds steps that note what ties two elements while neither is decided, as "one of these two cells is black", from up to n rule instances; later steps combine such a relation as a rule instance of its own. Elements tied alike or opposite join into a chain with two ways, as a player follows alternating cells as one thing, and with the global rules a relation or chain also combines with another anywhere on the board, and with rule instances around it that it shares no element with.
- `--families` tries each form again with the numbers of its rule instances changed, keeping those no smaller form already gives, to tell for which numbers a pattern holds.

Raise `--level`, `--global-level` and `--scope` for harder puzzles, at the cost of time; where it stops, the puzzle needs reasoning larger than that, or an assumption.

`node scripts/rediscover.ts <url...> | @<file>` checks the analysis against the techniques of the hints, for the puzzles that have both: along the hints through each puzzle, one after another as the page shows them, it takes the boards where a technique decides something, up to `--per=<n>` of each, and runs the analysis from each until it rules out the same. It tells per technique how often it gets there, how many steps the result rests on, the hardest kind of step among them, and which kinds of rule instances that step combines. It takes the options of `discover.ts`, `--misses` lists the boards it does not get there from, and `--details` lists the forms (as `discover.ts --forms` tells them) of the hardest steps with the techniques each stands for, to tell whether the forms part the techniques as players name them. `--advice` tells from the same what the hints could do better: forms that several techniques stand for, which one principle might explain, listing apart those that are cases of one technique told in `principles`, leaving out a form of one rule instance that a technique seldom takes, where the analysis found its facts a simpler way; hints deciding fewer elements than their reasoning does on their board, counting what the same relation or chain decides with other rule instances of the same kinds on it, as a player who has seen it would go on, and what the element a rule between two elements rests on decides of others by the same rule, and taking an element as decided by what rules out the last value the board cannot show it without, but not what easier techniques decide on the board right after the hint, when a later hint shows it, nor what other techniques decide within three hints after, nor, for reasoning resting on no relation or chain, what other techniques decide at all, what the same technique decides from other elements than the hint rests on, or what a technique the analysis finds in no one way of its own leaves; and hints at least twice as long as another technique's for the same form, times as many more steps as they rest on. `--loose` tells them all, leaving out none of those, nor a hint long only for resting on more steps; `--flags=<file>` writes each suggestion with the boards and hints it rests on, for `judge-advice.ts`.

`node scripts/check-hints.ts [--gap=3] [--flags=<file>] <url...> | @<file>` follows the hints through each puzzle as the page shows them and checks what can be told without a reader. Of each hint that assumes something: whether the board already breaks a rule before its last step (`early`, or `reason` when the rule it names is not the one broken first), whether a step is found without the assumption (`independent`), whether the contradiction needs each step, but those of techniques a player makes at once (`needless`), and whether a hint would tell a contradiction in at least `--gap` fewer steps, shown as the page would show it, from the same assumption by the fewest deductions of techniques no harder than its own, or from another place to assume (`shorter`). Of each hint deciding by a technique: whether an easier technique decides some of what it decides (`easier`), whether it says the last move made it possible though its technique finds it with that move taken back (`follows`), whether its technique decides more right after it from none but its reasons (`incomplete`), and whether the hint right before tells the same reasons by the same technique (`repeat`). `--flags=<file>` writes each with the hints it rests on, for `judge-advice.ts`.

`node scripts/review-hints.ts [--cli] [--per=8] [--flags=<file>] <url...> | @<file>` has Claude read hints as the page shows them, every level and every step of an assumption, with the board, and tell what is wrong with them: what a person would see at once, which no check looks for yet. It reads up to `--per` hints of each puzzle, those that assume something first, then one of each technique in turn. `--flags=<file>` writes each finding (`review`) with the hint, for `judge-advice.ts`, so that another reading weighs it. What it finds that can be told without a reader is worth a check of its own in `check-hints.ts`. `--recheck=<entry.json>`, given a suggestion of a report of `find-improvements.ts`, reads again each hint its cases show, on the same board as the code now gives it, and tells as JSON whether the problem remains and what the hint gets wrong that it did not before.

`node scripts/judge-advice.ts [--cli] <file...>` asks Claude whether each suggestion written by `--flags` of either holds for a player, reading the boards and hints, and lists those that hold apart from the noise, each with the reason and how to fix the hint or the analysis. It calls the Claude API (`ant auth login`, or set `ANTHROPIC_API_KEY`), or with `--cli` the Claude Code CLI under its login.

`node scripts/find-improvements.ts [--cli] [--out=<report.json>] [--against=<report.json>] <url...> | @<file...>` does both in one: it runs `rediscover.ts --advice --loose` and `check-hints.ts` on each set, has the suggestions judged, and lists those that hold. `--generate=<puzzle>:<size>:<count>[:<tier>]` first makes that many new puzzles (Heyawake and Hashikake, as `generate-samples.ts` makes them) of the tier, standard unless given, as a set kept beside the report, so that each run meets boards no one has looked at; only the hard tier needs assumptions, so it is the one the checks of assumptions meet. `--review[=<per>]` also has `review-hints.ts` read up to that many hints of each puzzle, and judges what it finds with the rest. `--out` keeps the report, and `--against` an earlier one tells which of those are gone, which are new and which are left, to check that a fix took one away without bringing another. `--known=<report.json>` keeps the verdicts of an earlier report for the suggestions it judged, as most stay when a fix changes a few. A suggestion of `check-hints.ts` is told by its kind, its puzzle and what its hint is about, not by where the hint comes, so that a fix moving the hints before it leaves it the same.

`node scripts/improve-hints.ts --report=<report.json> [--only=<key>,...] [--budget=<USD>]` fixes what such a report found with no one at hand. For each suggestion judged to hold, Claude Code fixes the hints on a copy of the branch and commits with a test; the commits come onto the branch only when the tests pass, the same sets, judged again, no longer show the suggestion nor a new one, and the hints the suggestion shows, read again with `review-hints.ts --recheck`, have lost its problem and gained none. The reading again checks a suggestion of a reading, which the analysis does not find again. A key ending in `:` stands for every suggestion it starts, for one fix of one cause shown in many places. `--only` fixes only the suggestions of those keys, the rest of the report telling what was found before. A suggestion that goes against [Writing hints](docs/hint-guidelines.md), which the judging weighs each against, is left for a person.
