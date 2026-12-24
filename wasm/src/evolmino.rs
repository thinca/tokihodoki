//! Evolmino (シンカミノ): the techniques of `src/puzzles/evolmino/techniques.ts`, the rules the board
//! breaks and the candidates to assume. What is known of the blocks an arrow may hold is worked out
//! once per board (`Analysis`) and shared by the techniques comparing them. Cells, blocks and ways
//! are found in the same order as there, as the hints tell them in that order.

use crate::engine::{cell, Candidate, Puzzle, Raw, State, Technique, CELLS};
use crate::grid::Grid;
use std::cell::{Cell, OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

const UNKNOWN: u8 = 0;
const SQUARE: u8 = 1;
const EMPTY: u8 = 2;

/// What a cell may still be, as bits.
const MAY_EMPTY: u8 = 1;
const MAY_SQUARE: u8 = 2;

/// The block sizes and placements tried when the ways a block can be completed are counted.
const MOST_TRIED_SIZE: usize = 7;
const MOST_TRIED: usize = 400;
/// The largest room of a later block that the ways a block may join cells are tried against, as a
/// player sees what fits only in a small one.
const LARGEST_ROOM_TRIED: usize = 12;
/// The sets of cells tried when the ways a block may join cells in one piece are gone through.
const MOST_WAYS_TRIED: usize = 40;
/// The most ways two blocks may lie over each other that are looked into.
const MOST_OFFSETS: usize = 12;
/// The ways gone through for the smallest block joining two, each up to a cell with the blocks joined on it.
const MOST_JOINS_TRIED: usize = 20_000;
/// The choices of arrow cells gone through for the most blocks that may lie between two blocks.
const MOST_CHOICES_TRIED: usize = 1_000;
/// As `FEW_WAYS` of `src/puzzles/common.ts`.
const FEW_WAYS: usize = 3;

/// Stand-ins for the infinities of sizes none of which a block may have.
const INF: i64 = 1 << 40;
const NEG: i64 = -(1 << 40);

/// The rules a board may break at once, as `BrokenRule`, numbered in its order.
pub const TWO_ANCHORS: i32 = 0;
pub const NO_ANCHOR: i32 = 1;
pub const FEW_BLOCKS: i32 = 2;
pub const SIZES: i32 = 3;
pub const SHAPES: i32 = 4;
pub const ALONE: i32 = 5;
pub const NO_PAIR: i32 = 6;
pub const CHAIN: i32 = 7;
pub const NO_FIT: i32 = 8;

/// Why two candidates cannot be blocks one right after the other, as `Mismatch`, numbered for the facts.
const TOUCH: i32 = 0;
const SIZE: i32 = 1;
const SHAPE: i32 = 2;

/// What a square on an arrow cell does to another that a block off the arrows may join, numbered
/// for the facts: that one can be no square, the blocks of the two touch whichever way the block is
/// joined, or they go together by no size or shape.
const NO_SQUARE: i32 = 0;
const ONE_BLOCK: i32 = 1;
const NO_MATCH: i32 = 2;

/// The problem, shared by the analyses of its boards.
struct Problem {
    grid: Grid,
    shaded: Vec<bool>,
    given: Vec<bool>,
    arrows: Vec<Vec<usize>>,
    arrow_of: Vec<i32>,
}

impl Problem {
    fn neighbors(&self, c: usize) -> &[usize] {
        &self.grid.cell_neighbors[c]
    }

    fn on_arrow(&self, c: usize) -> bool {
        self.arrow_of[c] >= 0
    }

    /// The cell moved by rows and columns, or -1 off the board, as `moved` there: a cell of -1
    /// moves as the cell before the first.
    fn moved(&self, cell: i64, dr: i64, dc: i64) -> i64 {
        let cols = self.grid.cols as i64;
        let c = cell % cols + dc;
        let r = cell.div_euclid(cols) + dr;
        if c < 0 || c >= cols || r < 0 || r >= self.grid.rows as i64 {
            -1
        } else {
            r * cols + c
        }
    }

    /// The move taking the first cell to the second, as rows and columns.
    fn move_between(&self, from: usize, to: usize) -> (i64, i64) {
        let cols = self.grid.cols;
        ((to / cols) as i64 - (from / cols) as i64, (to % cols) as i64 - (from % cols) as i64)
    }

    /// The cell at the row and column, or -1.
    fn cell_at(&self, r: i64, c: i64) -> i64 {
        self.grid.cell_at(r, c).map_or(-1, |x| x as i64)
    }
}

/// Cells in the order they were added, as a `Set` of cells there.
#[derive(Clone)]
struct CellSet {
    list: Vec<usize>,
    has: Vec<bool>,
}

impl CellSet {
    fn new(count: usize) -> CellSet {
        CellSet { list: Vec::new(), has: vec![false; count] }
    }

    fn of(count: usize, cells: impl IntoIterator<Item = usize>) -> CellSet {
        let mut set = CellSet::new(count);
        for c in cells {
            set.insert(c);
        }
        set
    }

    fn insert(&mut self, c: usize) -> bool {
        if self.has[c] {
            return false;
        }
        self.has[c] = true;
        self.list.push(c);
        true
    }

    fn contains(&self, c: usize) -> bool {
        self.has[c]
    }

    /// Whether the set holds the cell, which may be -1 for none.
    fn holds(&self, c: i64) -> bool {
        c >= 0 && self.has[c as usize]
    }

    fn len(&self) -> usize {
        self.list.len()
    }
}

/// Cells that may include -1 (a cell moved off the board), in the order added.
struct Cells {
    list: Vec<i64>,
    has: Vec<bool>,
    off: bool,
}

impl Cells {
    fn new(count: usize) -> Cells {
        Cells { list: Vec::new(), has: vec![false; count], off: false }
    }

    fn contains(&self, c: i64) -> bool {
        if c < 0 { self.off } else { self.has[c as usize] }
    }

    fn insert(&mut self, c: i64) {
        if self.contains(c) {
            return;
        }
        if c < 0 {
            self.off = true;
        } else {
            self.has[c as usize] = true;
        }
        self.list.push(c);
    }
}

fn push_once(list: &mut Vec<usize>, value: usize) {
    if !list.contains(&value) {
        list.push(value);
    }
}

fn ints(cells: &[usize]) -> Vec<i32> {
    cells.iter().map(|&c| c as i32).collect()
}

fn any(sizes: &[u8]) -> bool {
    sizes.iter().any(|&s| s != 0)
}

fn min_of(sizes: &[u8]) -> i64 {
    sizes.iter().position(|&s| s != 0).map_or(INF, |s| s as i64)
}

fn max_of(sizes: &[u8]) -> i64 {
    sizes.iter().rposition(|&s| s != 0).map_or(NEG, |s| s as i64)
}

/// The sizes a block may have, as a list for the facts.
fn size_list(sizes: &[u8]) -> Vec<i32> {
    (0..sizes.len()).filter(|&s| sizes[s] != 0).map(|s| s as i32).collect()
}

/// The sizes a block may have, as a clash or a refusal keeps them.
fn size_numbers(sizes: &[u8]) -> Vec<usize> {
    (0..sizes.len()).filter(|&s| sizes[s] != 0).collect()
}

/// Whether a block of some size of the second may come right after one of some size of the first.
fn follow(first: &[u8], second: &[u8]) -> bool {
    first.iter().zip(&second[1..]).any(|(&a, &b)| a != 0 && b != 0)
}

struct Block {
    cells: Vec<usize>,
    /// Its cells on arrows.
    anchors: Vec<usize>,
    /// Whether no cell around it may become a square, so that it is whole.
    closed: bool,
}

/// The squares of the board in blocks, as `blocksOf`.
struct Board {
    masks: Vec<u8>,
    blocks: Vec<Block>,
    block_of: Vec<i32>,
}

impl Board {
    fn new(p: &Problem, masks: Vec<u8>) -> Board {
        let count = masks.len();
        let mut block_of = vec![-1i32; count];
        let mut blocks: Vec<Block> = Vec::new();
        for s in 0..count {
            if masks[s] != MAY_SQUARE || block_of[s] >= 0 {
                continue;
            }
            let mut cells = vec![s];
            block_of[s] = blocks.len() as i32;
            let mut closed = true;
            let mut k = 0;
            while k < cells.len() {
                for &m in p.neighbors(cells[k]) {
                    if masks[m] == MAY_SQUARE {
                        if block_of[m] < 0 {
                            block_of[m] = blocks.len() as i32;
                            cells.push(m);
                        }
                    } else if masks[m] & MAY_SQUARE != 0 {
                        closed = false;
                    }
                }
                k += 1;
            }
            let anchors = cells.iter().copied().filter(|&c| p.on_arrow(c)).collect();
            blocks.push(Block { cells, anchors, closed });
        }
        Board { masks, blocks, block_of }
    }

    fn square(&self, c: usize) -> bool {
        self.masks[c] == MAY_SQUARE
    }

    fn may(&self, c: usize) -> bool {
        self.masks[c] & MAY_SQUARE != 0
    }

    fn undecided(&self, c: usize) -> bool {
        self.masks[c] == MAY_EMPTY | MAY_SQUARE
    }

    fn block(&self, c: usize) -> Option<&Block> {
        (self.block_of[c] >= 0).then(|| &self.blocks[self.block_of[c] as usize])
    }
}

/// The cells of a region reached from a root, walked so that it tells what taking one cell away
/// cuts off from the root, as `Reached`.
struct Reached {
    /// Per cell, its number in the order of the walk, or -1.
    order: Vec<i64>,
    /// Per number in the walk, how many cells the walk reaches from there on, and the cell of the number.
    sizes: Vec<usize>,
    at: Vec<usize>,
    /// Per cell that cuts others off, in the order first found, the numbers at which the walks cut off start.
    cut_cells: Vec<usize>,
    cut_from: HashMap<usize, Vec<usize>>,
}

impl Reached {
    fn new(p: &Problem, region: &[bool], root: usize) -> Reached {
        let count = region.len();
        let mut order = vec![-1i64; count];
        let mut sizes = vec![1usize];
        let mut at = vec![root];
        let mut low = vec![0usize];
        let mut parent = vec![-1i64];
        let mut next = vec![0usize];
        let mut cut_cells = Vec::new();
        let mut cut_from: HashMap<usize, Vec<usize>> = HashMap::new();
        let mut stack = vec![root];
        order[root] = 0;
        while let Some(&cell) = stack.last() {
            let number = order[cell] as usize;
            let around = p.neighbors(cell);
            if next[number] < around.len() {
                let m = around[next[number]];
                next[number] += 1;
                if !region[m] {
                    continue;
                }
                if order[m] >= 0 {
                    if order[m] != parent[number] {
                        low[number] = low[number].min(order[m] as usize);
                    }
                    continue;
                }
                order[m] = at.len() as i64;
                at.push(m);
                low.push(at.len() - 1);
                parent.push(number as i64);
                next.push(0);
                sizes.push(1);
                stack.push(m);
                continue;
            }
            stack.pop();
            let above = parent[number];
            if above < 0 {
                continue;
            }
            let above = above as usize;
            sizes[above] += sizes[number];
            low[above] = low[above].min(low[number]);
            if low[number] >= above && above > 0 {
                let key = at[above];
                let entry = cut_from.entry(key).or_insert_with(|| {
                    cut_cells.push(key);
                    Vec::new()
                });
                entry.push(number);
            }
        }
        Reached { order, sizes, at, cut_cells, cut_from }
    }

    fn has(&self, cell: usize) -> bool {
        self.order[cell] >= 0
    }

    /// How many cells the root still reaches with the cell taken away.
    fn size_without(&self, cell: usize) -> usize {
        let mut size = self.at.len() - 1;
        if let Some(froms) = self.cut_from.get(&cell) {
            for &from in froms {
                size -= self.sizes[from];
            }
        }
        size
    }

    /// Whether taking the first cell away cuts the second off from the root.
    fn cuts_off(&self, cell: usize, other: i64) -> bool {
        if other < 0 || self.order[other as usize] < 0 {
            return false;
        }
        let number = self.order[other as usize] as usize;
        self.cut_from.get(&cell).is_some_and(|froms| froms.iter().any(|&from| from <= number && number < from + self.sizes[from]))
    }
}

/// What is known of the block an arrow cell holds, or would hold were it a square, as `Candidate`:
/// the cells it surely takes (its core), the cells it may spread over (its hull) and the sizes it
/// may have.
#[derive(Clone)]
struct Cand {
    /// The arrow cell, or a number past the cells for the candidate supposed to take more squares.
    id: usize,
    cell: usize,
    arrow: usize,
    position: usize,
    /// Whether the square is on the board.
    placed: bool,
    core: Vec<usize>,
    hull: Rc<CellSet>,
    /// Per size, whether the block may have that many cells.
    sizes: Rc<Vec<u8>>,
    /// Whether its core holds squares the board does not join to it yet.
    supposed: bool,
}

/// A way the second of two blocks, one right after the other, lies over the first moved.
struct Overlay {
    dr: i64,
    dc: i64,
    /// The square added to the first block moved, when it is known; -1 otherwise.
    extra: i64,
    /// The cells each block surely holds this way, and those it may hold.
    first_least: Vec<i64>,
    first_most: Vec<usize>,
    second_least: Vec<i64>,
    second_most: Vec<i64>,
}

/// Why a candidate cannot be a block of its arrow, as `Unfit`.
enum Unfit {
    Order { placed: Rc<Cand>, after: bool, reason: i32, between: usize, next: bool },
    Alone { others: Vec<Partner> },
}

/// Why a candidate cannot be a block of its arrow, as a hint tells it where `Unfit` tells
/// nothing or names no measure: by a block placed, as `Unfit`; by the candidates that might go
/// right beside it, none of which does, on the side given or on both; by a later block too
/// large for the blocks that may lie between the two; or by the block right beside it, with
/// which its shape goes only at sizes it cannot have.
enum Explained {
    Order(Unfit),
    Beside { side: i32, others: Vec<Partner> },
    Far { first: Rc<Cand>, second: Rc<Cand>, most: i64, room: usize, least: i64, between: Vec<usize>, joins: i32, how: i32 },
    Window { first: Rc<Cand>, second: Rc<Cand>, of_second: bool, low: bool, limit: i64, by: Option<(Rc<Cand>, i64, usize)> },
}

/// In place of the blocks between, for a block that bounds the one right beside it.
const BESIDE: usize = usize::MAX;

const BOTH_SIDES: i32 = 0;
const BEFORE: i32 = 1;
const AFTER: i32 = 2;

const WHY_ORDER: i32 = 0;
const WHY_BESIDE: i32 = 1;
const WHY_FAR: i32 = 2;
const WHY_WINDOW: i32 = 3;
const WHY_UNBRIDGED: i32 = 4;
const WHY_BLOCKS: i32 = 5;

/// Why a candidate's block cannot take further cells, as the facts tell it: how it is told, its
/// numbers, the other block it is told by, and for `NO_ROOM` the cells the later of the two may
/// spread over, with the cells its measure speaks of. A refusal a hint tells (`told`) has the cases
/// telling it too, where it holds whichever way the block holds the cells in one piece.
/// - `TOO_LARGE`: the fewest cells of the block taking them, the most cells the block may have.
/// - `OUTGROWN`: whether the other block comes after, the blocks placed between them, the fewest
///   cells of the earlier and the most of the later, each keeping off the other.
/// - `NO_ROOM`: whether the other block comes after, whether the block was tried in every way it
///   may hold the cells in one piece, then the measure by which the room of the later does not
///   hold the earlier, counted from 1, with its numbers, as `Yardstick`, or 0 when none tells it.
///   Tried in every way, it is told by the measures of its cases.
/// - `NOT_NEXT_SIZE`: whether the other block, right beside it on the arrow, comes after, and
///   whether only as it keeps off the block its size does not go with that; in place of the room
///   and the cells of a measure, the sizes the block may have, and those the other may have,
///   beside it when so.
/// - `NOT_NEXT_SHAPE`: whether the other block, right beside it on the arrow, comes after. Told
///   by cases, their measures are of the room of the earlier of the two, given as the room.
/// - `NO_PARTNER`: no cell of the arrow holds a block going right before or right after it.
/// - `UNTOLD`: no one reason tells it.
#[derive(Clone)]
struct Refusal {
    kind: i32,
    numbers: [i64; 7],
    other: Vec<usize>,
    room: Vec<usize>,
    marks: Vec<usize>,
    cases: Vec<Case>,
}

/// One of the cases that together cover every way a block may hold its supposed cells in one
/// piece: the cells beside them it takes and those it leaves out, the cells it then surely holds,
/// as it is in one piece no other way, how many of those it neither was supposed to hold nor
/// takes, and what tells that it cannot be.
#[derive(Clone)]
struct Case {
    taken: Vec<usize>,
    left: Vec<usize>,
    held: Vec<usize>,
    forced: usize,
    told: Told,
}

/// What tells that a block surely holding some cells cannot be: a measure, the room it is of when
/// not that of the refusal, as the cells held leave the other block less of it, the cells
/// the measure speaks of, and for a count of cells beyond those held, a shortest way that takes them.
#[derive(Clone)]
struct Told {
    yardstick: Yardstick,
    room: Vec<usize>,
    marks: Vec<usize>,
    way: Vec<usize>,
}

type Measure<'a> = &'a dyn Fn(&[usize], &[usize]) -> Option<Told>;

const TOO_LARGE: i32 = 0;
const OUTGROWN: i32 = 1;
const NO_ROOM: i32 = 2;
const NOT_NEXT_SIZE: i32 = 3;
const NOT_NEXT_SHAPE: i32 = 4;
const NO_PARTNER: i32 = 5;
const UNTOLD: i32 = 6;

impl Refusal {
    /// A refusal told by its kind alone.
    fn untold(kind: i32) -> Refusal {
        Refusal { kind, numbers: [0; 7], other: Vec::new(), room: Vec::new(), marks: Vec::new(), cases: Vec::new() }
    }


    /// As a row of the facts: how it is told, its seven numbers, how many cells the other block,
    /// the room and the cells its measure speaks of have and how many cases there are, those
    /// cells, then per case how many cells it takes, leaves out, holds and is forced to hold and
    /// how many its own room, the cells its measure speaks of and its way have, its measure with
    /// its four numbers, and those cells.
    fn row(&self) -> Vec<i32> {
        let mut row = vec![self.kind];
        row.extend(self.numbers.iter().map(|&n| n as i32));
        row.extend([self.other.len(), self.room.len(), self.marks.len(), self.cases.len()].map(|n| n as i32));
        row.extend(ints(&self.other));
        row.extend(ints(&self.room));
        row.extend(ints(&self.marks));
        for case in &self.cases {
            let told = &case.told;
            row.extend([case.taken.len(), case.left.len(), case.held.len(), case.forced, told.room.len(), told.marks.len(), told.way.len()].map(|n| n as i32));
            row.extend(told.yardstick.iter().map(|&n| n as i32));
            row.extend(ints(&case.taken));
            row.extend(ints(&case.left));
            row.extend(ints(&case.held));
            row.extend(ints(&told.room));
            row.extend(ints(&told.marks));
            row.extend(ints(&told.way));
        }
        row
    }

    fn same(&self, other: &Refusal) -> bool {
        self.kind == other.kind && self.numbers == other.numbers && self.other == other.other
    }
}

/// What of the cells of a block a room does not hold, by a measure a player checks at a glance,
/// as the facts tell it: the measure, then its numbers.
/// - `ROWS`, `COLUMNS`: how many rows or columns the cells span, and the room.
/// - `ROW_RUN`, `COLUMN_RUN`: how many of the cells lie in a row or column on end, and the most of the room.
/// - `APART`: how many rows and columns apart two of the cells lie, as no two cells of the room
///   do, and whether the one further right lies lower (1) or higher (-1) when they share no line.
///   It speaks of those two cells, the one further left, or the upper of a column, first.
/// - `ROW_RUN_PLACED`, `COLUMN_RUN_PLACED`: how many of the cells lie on end, and in how few
///   places the room holds as many, none of which holds the rest.
/// - `ROW_RUN_BESIDE`, `COLUMN_RUN_BESIDE`: how many of the cells lie on end, and how many rows
///   below or columns right of them (above or left when negative) another of the cells lies,
///   where the room has no cell beside any of its stretches that long.
/// - `ROW_COUNT`, `COLUMN_COUNT`: the cells span as many rows or columns as the room, so that they
///   lie over it in those; then which of them from the top or the left, how many of the cells lie
///   in it, how many cells of the room, and how many rows or columns both span.
type Yardstick = [i64; 5];

const ROWS: i64 = 0;
const COLUMNS: i64 = 1;
const ROW_RUN: i64 = 2;
const COLUMN_RUN: i64 = 3;
const APART: i64 = 4;
const ROW_RUN_PLACED: i64 = 5;
const COLUMN_RUN_PLACED: i64 = 6;
const ROW_RUN_BESIDE: i64 = 7;
const COLUMN_RUN_BESIDE: i64 = 8;
const ROW_COUNT: i64 = 9;
const COLUMN_COUNT: i64 = 10;

/// What of the cells of the later of two blocks, one right after the other, the room of the
/// earlier does not hold once a square is taken away, as the facts tell it after the measures of `Yardstick`.
/// - `LESS_ONE_ROWS`, `LESS_ONE_COLUMNS`: how many rows or columns the cells span, how many they
///   still span with any one of them taken away, and the room.
/// - `LESS_ONE_TOP`, `LESS_ONE_BOTTOM`, `LESS_ONE_LEFT`, `LESS_ONE_RIGHT`: how many of the cells
///   lie on that side of the room of the later block, past which it cannot spread, and how many
///   cells the room of the earlier has on that side of it, where the earlier block has a square.
const LESS_ONE_ROWS: i64 = 11;
const LESS_ONE_COLUMNS: i64 = 12;
const LESS_ONE_TOP: i64 = 13;
const LESS_ONE_BOTTOM: i64 = 14;
const LESS_ONE_LEFT: i64 = 15;
const LESS_ONE_RIGHT: i64 = 16;

/// Told of a case after those measures: the later of two blocks cannot outgrow the earlier, which
/// has at least as many cells as the first number, with as many blocks placed between them as
/// the second, while the later has at most as many as the third.
const OUTSIZED: i64 = 17;

/// The cells as rows and columns.
fn positions(grid: &Grid, cells: &[usize]) -> Vec<(i64, i64)> {
    cells.iter().map(|&c| grid.position(c)).map(|(r, c)| (r as i64, c as i64)).collect()
}

/// How many rows and columns the cells span.
fn spans(at: &[(i64, i64)]) -> (i64, i64) {
    let span = |values: Vec<i64>| values.iter().max().unwrap() - values.iter().min().unwrap() + 1;
    (span(at.iter().map(|p| p.0).collect()), span(at.iter().map(|p| p.1).collect()))
}

/// The longest run of the cells on end along a row, or along a column, and where each run of that length starts.
fn longest_run(at: &[(i64, i64)], along_row: bool) -> (i64, Vec<(i64, i64)>) {
    let step = if along_row { (0, 1) } else { (1, 0) };
    let mut longest = 0;
    let mut starts = Vec::new();
    for &(r, c) in at {
        if at.contains(&(r - step.0, c - step.1)) {
            continue;
        }
        let mut length = 1;
        while at.contains(&(r + step.0 * length, c + step.1 * length)) {
            length += 1;
        }
        if length > longest {
            longest = length;
            starts.clear();
        }
        if length == longest {
            starts.push((r, c));
        }
    }
    (longest, starts)
}

/// The first measure by which the room does not hold the cells of a block moved, with the cells
/// it speaks of, or none. The measures come in the order a player checks them most easily:
/// spans, runs, counts in a line, two cells apart, then stretches laid in the room.
fn yardstick(grid: &Grid, cells: &[usize], room: &[usize]) -> Option<(Yardstick, Vec<usize>)> {
    let (block, space) = (positions(grid, cells), positions(grid, room));
    let ((rows, columns), (room_rows, room_columns)) = (spans(&block), spans(&space));
    if rows > room_rows {
        return Some(([ROWS, rows, room_rows, 0, 0], Vec::new()));
    }
    if columns > room_columns {
        return Some(([COLUMNS, columns, room_columns, 0, 0], Vec::new()));
    }
    let runs = [(ROW_RUN, ROW_RUN_PLACED, true), (COLUMN_RUN, COLUMN_RUN_PLACED, false)].map(|(short, placed, along_row)| {
        let (length, _) = longest_run(&block, along_row);
        // Each stretch of the room that long, counted by where the run may start in it.
        let step = if along_row { (0, 1) } else { (1, 0) };
        let places = space.iter().filter(|&&(r, c)| (0..length).all(|k| space.contains(&(r + step.0 * k, c + step.1 * k)))).count();
        (short, placed, length, longest_run(&space, along_row).0, places)
    });
    for (short, _, length, most, _) in runs {
        if length > most {
            return Some(([short, length, most, 0, 0], Vec::new()));
        }
    }
    for (measure, span, room_span, along_row) in [(ROW_COUNT, rows, room_rows, true), (COLUMN_COUNT, columns, room_columns, false)] {
        if span != room_span || span < 2 {
            continue;
        }
        let line = |p: &(i64, i64)| if along_row { p.0 } else { p.1 };
        let (top, room_top) = (block.iter().map(line).min().unwrap(), space.iter().map(line).min().unwrap());
        for k in 0..span {
            let (held, room_held) = (block.iter().filter(|p| line(p) == top + k).count(), space.iter().filter(|p| line(p) == room_top + k).count());
            if held > room_held {
                return Some(([measure, k + 1, held as i64, room_held as i64, span], Vec::new()));
            }
        }
    }
    for (i, &(r, c)) in block.iter().enumerate() {
        for (j, &(r2, c2)) in block.iter().enumerate().skip(i + 1) {
            let (dr, dc) = (r2 - r, c2 - c);
            if !space.iter().any(|&(x, y)| space.contains(&(x + dr, y + dc))) {
                let (from, to) = if (dc, dr) < (0, 0) { (j, i) } else { (i, j) };
                return Some(([APART, dr.abs(), dc.abs(), (dr * dc).signum(), 0], vec![cells[from], cells[to]]));
            }
        }
    }
    for (measure, along_row) in [(ROW_RUN_BESIDE, true), (COLUMN_RUN_BESIDE, false)] {
        let line = |p: &(i64, i64)| if along_row { p.0 } else { p.1 };
        let (length, starts) = longest_run(&block, along_row);
        let step = if along_row { (0, 1) } else { (1, 0) };
        // The rows, or columns, of the room with a stretch that long.
        let lines: Vec<i64> = space.iter().filter(|&&(r, c)| (0..length).all(|k| space.contains(&(r + step.0 * k, c + step.1 * k)))).map(line).collect();
        for start in &starts {
            for cell in &block {
                let beside = line(cell) - line(start);
                if length >= 2 && beside != 0 && lines.iter().all(|at| !space.iter().any(|p| line(p) == at + beside)) {
                    return Some(([measure, length, beside, 0, 0], Vec::new()));
                }
            }
        }
    }
    let fits = |dr: i64, dc: i64| block.iter().all(|&(r, c)| space.contains(&(r + dr, c + dc)));
    for (_, placed, length, _, places) in runs {
        let anywhere = space.iter().any(|&(r, c)| fits(r - block[0].0, c - block[0].1));
        if length >= 3 && places <= FEW_WAYS && !anywhere {
            return Some(([placed, length, places as i64, 0, 0], Vec::new()));
        }
    }
    None
}

/// The first measure by which the room of the earlier of two blocks, one right after the other,
/// does not hold the cells of the later less one square, given the cells known of each and their rooms.
fn less_one_yardstick(grid: &Grid, earlier: &[usize], earlier_room: &[usize], later: &[usize], later_room: &[usize]) -> Option<Yardstick> {
    let (first, space, second, second_space) = (positions(grid, earlier), positions(grid, earlier_room), positions(grid, later), positions(grid, later_room));
    if second.len() < 2 {
        return None;
    }
    let (rows, columns) = spans(&second);
    let (room_rows, room_columns) = spans(&space);
    let without = |k: usize| second.iter().enumerate().filter(|&(i, _)| i != k).map(|(_, &p)| p).collect::<Vec<_>>();
    let least_rows = (0..second.len()).map(|k| spans(&without(k)).0).min().unwrap();
    let least_columns = (0..second.len()).map(|k| spans(&without(k)).1).min().unwrap();
    if least_rows > room_rows {
        return Some([LESS_ONE_ROWS, rows, least_rows, room_rows, 0]);
    }
    if least_columns > room_columns {
        return Some([LESS_ONE_COLUMNS, columns, least_columns, room_columns, 0]);
    }
    // A side the later block cannot spread past, where the earlier one has a square on the side of its room.
    for (measure, along_row, last) in [(LESS_ONE_TOP, true, false), (LESS_ONE_BOTTOM, true, true), (LESS_ONE_LEFT, false, false), (LESS_ONE_RIGHT, false, true)] {
        let line = |p: &(i64, i64)| if along_row { p.0 } else { p.1 };
        let edge = |at: &[(i64, i64)]| if last { at.iter().map(line).max().unwrap() } else { at.iter().map(line).min().unwrap() };
        let on = |at: &[(i64, i64)], side: i64| at.iter().filter(|p| line(p) == side).count() as i64;
        let (side, room_side) = (edge(&second), edge(&space));
        if side != edge(&second_space) || on(&first, room_side) == 0 {
            continue;
        }
        let (held, room_held) = (on(&second, side), on(&space, room_side));
        if held - 1 > room_held {
            return Some([measure, held, room_held, 0, 0]);
        }
    }
    None
}

/// Why two blocks placed on an arrow cannot both be, by what a player checks on the board, as the
/// facts tell it: how it is told, its numbers, the cells either may spread over that it measures
/// and the cells its measure speaks of.
/// - `CLASH_OUTGROWN`: the blocks placed between them, the fewest cells of the earlier and the
///   most of the later.
/// - `CLASH_OVERGROWN`, of two blocks one right after the other: the most cells of the earlier
///   and the fewest of the later.
/// - `CLASH_GAP`, of two blocks one right after the other: no size the earlier may have is one
///   less than a size the later may have; in place of the room and the cells, the sizes the
///   earlier may have and those the later may have.
/// - `CLASH_NO_ROOM`: the measure by which the room of the later does not hold the earlier, as
///   `Yardstick`, or -1 when no measure tells that it lies nowhere in the room.
/// - `CLASH_LESS_ONE`, of two blocks one right after the other: the measure by which the room of
///   the earlier does not hold the later less a square, as `less_one_yardstick`, or -1 when no
///   measure tells that it lies nowhere in the room whichever square is taken away.
struct Clash {
    kind: i32,
    numbers: [i64; 5],
    room: Vec<usize>,
    marks: Vec<usize>,
}

const CLASH_OUTGROWN: i32 = 0;
const CLASH_OVERGROWN: i32 = 1;
const CLASH_NO_ROOM: i32 = 2;
const CLASH_LESS_ONE: i32 = 3;
const CLASH_UNTOLD: i32 = 4;
const CLASH_GAP: i32 = 5;

struct Partner {
    candidate: Rc<Cand>,
    /// Whether it comes after the candidate it is told of.
    after: bool,
    reason: i32,
    /// The sizes it may have: beside the candidate it is told of where only those tell the reason.
    sizes: Vec<i32>,
    /// Whether the reason does not show in the sizes alone, as it is that the two keep off each
    /// other: of a block placed, in the sizes each may have by itself; of one yet to be made,
    /// where it is plain that it keeps off the other, in those the other may have by itself.
    keeps_off: bool,
}

struct ChainSizes {
    first: Vec<Vec<u8>>,
    after: Vec<Vec<u8>>,
    last: Vec<Vec<u8>>,
    before: Vec<Vec<u8>>,
    feasible: Vec<Vec<u8>>,
}

/// What an analysis keeps of what it has worked out, by the candidates it is of.
type Kept<K, V> = RefCell<HashMap<K, V>>;

/// What is known of the blocks on one arrow, as `ArrowAnalysis`.
struct ArrowAnalysis {
    arrow: usize,
    /// The candidates of the arrow from its start.
    chain: Vec<Rc<Cand>>,
    /// Per cell, its place in the chain, or -1.
    index_of: Vec<i32>,
    problem: Rc<Problem>,
    board: Rc<Board>,
    length: usize,
    overlays_of: Kept<(usize, usize), Option<Rc<Vec<Overlay>>>>,
    costs_of: Kept<usize, Rc<Vec<i64>>>,
    taking: Kept<usize, bool>,
    supposed: Kept<(usize, Vec<usize>), Rc<Cand>>,
    owns: Kept<usize, Rc<Vec<u8>>>,
    links: Kept<(usize, usize), Option<Rc<Vec<u8>>>>,
    refusals: Kept<(usize, Vec<usize>), Option<Refusal>>,
    givens: Kept<(usize, usize, usize, usize), Option<Rc<Cand>>>,
    solved: OnceCell<ChainSizes>,
    next_id: Cell<usize>,
}

impl ArrowAnalysis {
    fn new(problem: Rc<Problem>, board: Rc<Board>, arrow: usize) -> ArrowAnalysis {
        let count = board.masks.len();
        let mut analysis = ArrowAnalysis {
            arrow,
            chain: Vec::new(),
            index_of: vec![-1; count],
            problem: problem.clone(),
            board,
            length: count + 2,
            overlays_of: RefCell::new(HashMap::new()),
            costs_of: RefCell::new(HashMap::new()),
            taking: RefCell::new(HashMap::new()),
            supposed: RefCell::new(HashMap::new()),
            owns: RefCell::new(HashMap::new()),
            links: RefCell::new(HashMap::new()),
            refusals: RefCell::new(HashMap::new()),
            givens: RefCell::new(HashMap::new()),
            solved: OnceCell::new(),
            next_id: Cell::new(count),
        };
        let mut chain = Vec::new();
        for (position, &cell) in problem.arrows[arrow].iter().enumerate() {
            let Some(core) = analysis.core_of(cell) else { continue };
            let hull = analysis.hull_of(cell);
            let sizes = analysis.sizes_of(&core, &hull);
            analysis.index_of[cell] = chain.len() as i32;
            chain.push(Rc::new(Cand {
                id: cell,
                cell,
                arrow,
                position,
                placed: analysis.board.square(cell),
                core,
                hull: Rc::new(hull),
                sizes: Rc::new(sizes),
                supposed: false,
            }));
        }
        analysis.chain = chain;
        analysis
    }

    fn count(&self) -> usize {
        self.board.masks.len()
    }

    /// The cells the block of the arrow cell surely holds, or none when it may not be a square.
    fn core_of(&self, cell: usize) -> Option<Vec<usize>> {
        let b = &self.board;
        if !b.may(cell) {
            return None;
        }
        if b.square(cell) {
            return Some(b.block(cell).unwrap().cells.clone());
        }
        let mut core = vec![cell];
        let mut joined: Vec<i32> = Vec::new();
        for &n in self.problem.neighbors(cell) {
            let k = b.block_of[n];
            if k < 0 || joined.contains(&k) {
                continue;
            }
            let block = &b.blocks[k as usize];
            if !block.anchors.is_empty() {
                return None;
            }
            joined.push(k);
            core.extend_from_slice(&block.cells);
        }
        Some(core)
    }

    /// The cells the block of an arrow cell may spread over, as `hullOf`.
    fn hull_of(&self, anchor: usize) -> CellSet {
        let (b, p) = (&self.board, &self.problem);
        let mut hull = CellSet::of(self.count(), [anchor]);
        let mut todo = vec![anchor];
        let others = |c: usize| b.block(c).is_some_and(|k| k.anchors.iter().any(|&a| a != anchor));
        while let Some(t) = todo.pop() {
            for &m in p.neighbors(t) {
                if hull.contains(m) || !b.may(m) || p.on_arrow(m) {
                    continue;
                }
                if if b.square(m) { others(m) } else { p.neighbors(m).iter().any(|&n| others(n)) } {
                    continue;
                }
                hull.insert(m);
                todo.push(m);
            }
        }
        hull
    }

    /// The squares on no arrow a cell would join to the block taking it, beyond those it holds.
    fn joined_by(&self, cell: usize, inside: &[bool]) -> usize {
        let b = &self.board;
        let mut weight = 0;
        let mut seen: Vec<i32> = Vec::new();
        for &n in self.problem.neighbors(cell) {
            let k = b.block_of[n];
            if k < 0 || inside[n] || seen.contains(&k) {
                continue;
            }
            seen.push(k);
            weight += b.blocks[k as usize].cells.len();
        }
        weight
    }

    fn inside(&self, cells: &[usize]) -> Vec<bool> {
        let mut inside = vec![false; self.count()];
        for &c in cells {
            inside[c] = true;
        }
        inside
    }

    /// The sizes a block may have, as `sizesOf`.
    fn sizes_of(&self, core: &[usize], hull: &CellSet) -> Vec<u8> {
        let mut sizes = vec![0u8; self.length];
        let inside = self.inside(core);
        let mut distance: Vec<i64> = vec![-1; self.count()];
        for &c in core {
            distance[c] = 0;
        }
        let mut queue = core.to_vec();
        let mut light = 0usize;
        let mut jump = INF;
        let mut k = 0;
        while k < queue.len() {
            let q = queue[k];
            let d = distance[q];
            for &m in self.problem.neighbors(q) {
                if distance[m] >= 0 || !hull.contains(m) || self.board.square(m) {
                    continue;
                }
                let weight = self.joined_by(m, &inside);
                if weight > 0 {
                    jump = jump.min(d + 1 + weight as i64);
                    continue;
                }
                distance[m] = d + 1;
                queue.push(m);
                light += 1;
            }
            k += 1;
        }
        for s in core.len()..=core.len() + light {
            if s < sizes.len() {
                sizes[s] = 1;
            }
        }
        if jump < INF {
            for s in core.len() + jump as usize..=hull.len() {
                if s < sizes.len() {
                    sizes[s] = 1;
                }
            }
        }
        sizes
    }

    /// The first candidate as it is when the second is a square too, or none when they cannot both be.
    fn given(&self, x: &Rc<Cand>, y: &Rc<Cand>) -> Option<Rc<Cand>> {
        if y.placed && !y.supposed {
            return Some(x.clone());
        }
        let key = (x.arrow, x.id, y.arrow, y.id);
        if let Some(known) = self.givens.borrow().get(&key) {
            return known.clone();
        }
        let found = self.find_given(x, y);
        self.givens.borrow_mut().insert(key, found.clone());
        found
    }

    fn find_given(&self, x: &Rc<Cand>, y: &Rc<Cand>) -> Option<Rc<Cand>> {
        let p = &self.problem;
        let mut blocked = CellSet::of(self.count(), y.core.iter().copied());
        for &c in &y.core {
            for &n in p.neighbors(c) {
                blocked.insert(n);
            }
        }
        if x.core.iter().any(|&c| blocked.contains(c)) {
            return None;
        }
        if !blocked.list.iter().any(|&c| x.hull.contains(c)) {
            return Some(x.clone());
        }
        let mut hull = CellSet::of(self.count(), [x.cell]);
        let mut todo = vec![x.cell];
        while let Some(t) = todo.pop() {
            for &m in p.neighbors(t) {
                if hull.contains(m) || !x.hull.contains(m) || blocked.contains(m) {
                    continue;
                }
                hull.insert(m);
                todo.push(m);
            }
        }
        if !x.core.iter().all(|&c| hull.contains(c)) {
            return None;
        }
        let mut sizes = self.sizes_of(&x.core, &hull);
        for s in 0..sizes.len() {
            if x.sizes[s] == 0 {
                sizes[s] = 0;
            }
        }
        Some(Rc::new(Cand { hull: Rc::new(hull), sizes: Rc::new(sizes), ..(**x).clone() }))
    }

    fn moved(&self, cell: i64, dr: i64, dc: i64) -> i64 {
        self.problem.moved(cell, dr, dc)
    }

    /// Whether the cells, moved together, may all lie within the hull, but for `spare` of them.
    fn fits(&self, cells: &[usize], hull: &CellSet, spare: usize) -> bool {
        if cells.len() <= spare {
            return true;
        }
        for &reference in cells.iter().take(spare + 1) {
            for &target in &hull.list {
                let (dr, dc) = self.problem.move_between(reference, target);
                let mut off = 0;
                for &c in cells {
                    if !hull.holds(self.moved(c as i64, dr, dc)) {
                        off += 1;
                        if off > spare {
                            break;
                        }
                    }
                }
                if off <= spare {
                    return true;
                }
            }
        }
        false
    }

    /// The moves that lay the first block's core within the second's hull, as `offsets`.
    fn offsets(&self, first: &Cand, second: &Cand) -> Vec<(i64, i64)> {
        let p = &self.problem;
        let mut found = Vec::new();
        for &target in &second.hull.list {
            let (dr, dc) = p.move_between(first.cell, target);
            if !first.core.iter().all(|&c| second.hull.holds(self.moved(c as i64, dr, dc))) {
                continue;
            }
            let off: Vec<usize> = second.core.iter().copied().filter(|&b| !first.hull.holds(self.moved(b as i64, -dr, -dc))).collect();
            if off.len() > 1 {
                continue;
            }
            if off.len() == 1 && !p.neighbors(off[0]).iter().any(|&n| second.hull.contains(n) && first.hull.holds(self.moved(n as i64, -dr, -dc))) {
                continue;
            }
            found.push((dr, dc));
        }
        found
    }

    /// The sizes the first candidate may have with the second as the block right after it on the
    /// arrow, or none when they cannot be such blocks.
    fn link(&self, x: &Rc<Cand>, y: &Rc<Cand>) -> Option<Rc<Vec<u8>>> {
        if let Some(known) = self.links.borrow().get(&(x.id, y.id)) {
            return known.clone();
        }
        let mut result = None;
        if let (Some(xs), Some(ys)) = (self.given(x, y), self.given(y, x)) {
            let mut sizes = vec![0u8; self.length];
            for s in 0..self.length - 1 {
                if xs.sizes[s] != 0 && ys.sizes[s + 1] != 0 {
                    sizes[s] = 1;
                }
            }
            if any(&sizes) {
                if let Some(ways) = self.find_overlays(&xs, &ys) {
                    for (s, size) in sizes.iter_mut().enumerate() {
                        if *size != 0 && !ways.iter().any(|w| w.first_least.len() <= s && s <= w.first_most.len() && w.second_least.len() <= s + 1 && s < w.second_most.len()) {
                            *size = 0;
                        }
                    }
                }
                if any(&sizes) {
                    result = Some(Rc::new(sizes));
                }
            }
        }
        self.links.borrow_mut().insert((x.id, y.id), result.clone());
        result
    }

    fn index(&self, x: &Cand) -> usize {
        self.index_of[x.cell] as usize
    }

    /// How many blocks are placed on the arrow strictly between the two places of the chain.
    fn placed_between(&self, i: usize, j: usize) -> usize {
        (i.min(j) + 1..i.max(j)).filter(|&k| self.chain[k].placed).count()
    }

    /// The sizes a candidate may have beside the squares placed on its arrow, as `own`.
    fn own(&self, x: &Rc<Cand>) -> Rc<Vec<u8>> {
        if let Some(known) = self.owns.borrow().get(&x.id) {
            return known.clone();
        }
        let mut sizes = (*x.sizes).clone();
        let index = self.index(x);
        for (i, p) in self.chain.iter().enumerate() {
            if !p.placed || i == index {
                continue;
            }
            let xs = self.given(x, p);
            let ps = self.given(p, x);
            let between = self.placed_between(i, index) as i64;
            let (mut least, mut most) = (0i64, INF);
            match (xs, ps) {
                (Some(xs), Some(ps)) => {
                    if i > index {
                        most = if self.fits(&xs.core, &ps.hull, 0) { max_of(&ps.sizes) - 1 - between } else { -1 };
                    } else {
                        least = if self.fits(&ps.core, &xs.hull, 0) { min_of(&ps.sizes) + 1 + between } else { INF };
                    }
                }
                _ => most = -1,
            }
            for (s, size) in sizes.iter_mut().enumerate() {
                if (s as i64) < least || (s as i64) > most {
                    *size = 0;
                }
            }
        }
        let sizes = Rc::new(sizes);
        self.owns.borrow_mut().insert(x.id, sizes.clone());
        sizes
    }

    /// Per candidate of the chain, the sizes it may have as one of the blocks of the arrow, as `solve`.
    fn solve(&self) -> ChainSizes {
        let chain = &self.chain;
        let (n, length) = (chain.len(), self.length);
        let own: Vec<Rc<Vec<u8>>> = chain.iter().map(|c| self.own(c)).collect();
        let placed_before: Vec<bool> = (0..n).map(|i| chain[..i].iter().any(|c| c.placed)).collect();
        let placed_after: Vec<bool> = (0..n).map(|i| chain[i + 1..].iter().any(|c| c.placed)).collect();
        let first: Vec<Vec<u8>> = (0..n).map(|i| if placed_before[i] { vec![0; length] } else { (*own[i]).clone() }).collect();
        let mut after: Vec<Vec<u8>> = vec![vec![0; length]; n];
        let last: Vec<Vec<u8>> = (0..n).map(|i| if placed_after[i] { vec![0; length] } else { (*own[i]).clone() }).collect();
        let mut before: Vec<Vec<u8>> = vec![vec![0; length]; n];
        let linked = |i: usize, j: usize| if any(&own[i]) && any(&own[j]) && self.placed_between(i, j) == 0 { self.link(&chain[i], &chain[j]) } else { None };
        for j in 0..n {
            for i in 0..j {
                let Some(sizes) = linked(i, j) else { continue };
                for s in 0..length - 1 {
                    if sizes[s] != 0 && (first[i][s] != 0 || after[i][s] != 0) && own[j][s + 1] != 0 {
                        after[j][s + 1] = 1;
                    }
                }
            }
        }
        for i in (0..n).rev() {
            for j in i + 1..n {
                let Some(sizes) = linked(i, j) else { continue };
                for s in 0..length - 1 {
                    if sizes[s] != 0 && own[i][s] != 0 && (last[j][s + 1] != 0 || before[j][s + 1] != 0) {
                        before[i][s] = 1;
                    }
                }
            }
        }
        let feasible = (0..n)
            .map(|i| (0..length).map(|s| u8::from((after[i][s] != 0 && (last[i][s] != 0 || before[i][s] != 0)) || (first[i][s] != 0 && before[i][s] != 0))).collect())
            .collect();
        ChainSizes { first, after, last, before, feasible }
    }

    fn sizes(&self) -> &ChainSizes {
        self.solved.get_or_init(|| self.solve())
    }

    /// The sizes the candidate may have as one of the blocks of its arrow.
    fn feasible(&self, x: &Cand) -> &[u8] {
        &self.sizes().feasible[self.index(x)]
    }

    /// Whether the arrow may hold its blocks at all, as far as the sizes and shapes of two blocks tell.
    fn possible(&self) -> bool {
        let feasible = &self.sizes().feasible;
        feasible.iter().any(|f| any(f)) && self.chain.iter().enumerate().all(|(i, c)| !c.placed || any(&feasible[i]))
    }

    /// Per cell of the hull, the fewest cells the block has once it holds the cell, as `costs`.
    fn costs(&self, x: &Rc<Cand>) -> Rc<Vec<i64>> {
        if let Some(known) = self.costs_of.borrow().get(&x.id) {
            return known.clone();
        }
        let b = &self.board;
        let mut cost = vec![INF; self.count()];
        for &c in &x.core {
            cost[c] = x.core.len() as i64;
        }
        let mut queue = x.core.clone();
        let mut k = 0;
        while k < queue.len() {
            let c = queue[k];
            let here = cost[c];
            for &m in self.problem.neighbors(c) {
                if !x.hull.contains(m) {
                    continue;
                }
                let same_block = b.square(m) && b.square(c) && b.block_of[m] == b.block_of[c];
                let step = if same_block { 0 } else if b.square(m) { b.block(m).unwrap().cells.len() as i64 } else { 1 };
                if here + step >= cost[m] {
                    continue;
                }
                cost[m] = here + step;
                queue.push(m);
            }
            k += 1;
        }
        let cost = Rc::new(cost);
        self.costs_of.borrow_mut().insert(x.id, cost.clone());
        cost
    }

    /// How many cells the block has once it takes the cell beside it, with the squares the cell joins to it.
    fn grown(&self, x: &Cand, cell: usize) -> usize {
        x.core.len() + 1 + self.joined_by(cell, &self.inside(&x.core))
    }

    /// The undecided cells a block cannot do without to hold the target cells, or to have `least`
    /// cells, within `room`.
    fn needed(&self, x: &Cand, room: &CellSet, least: i64, targets: &[usize]) -> Vec<usize> {
        let reached = Reached::new(&self.problem, &room.has, x.core[0]);
        room.list
            .iter()
            .copied()
            .filter(|&c| self.board.undecided(c) && reached.has(c) && ((reached.size_without(c) as i64) < least || targets.iter().any(|&t| reached.cuts_off(c, t as i64))))
            .collect()
    }

    /// The candidate supposed to take the cells too, which lie within its hull.
    fn supposing(&self, x: &Rc<Cand>, cells: &[usize]) -> Rc<Cand> {
        let key = (x.id, cells.to_vec());
        if let Some(known) = self.supposed.borrow().get(&key) {
            return known.clone();
        }
        let costs = self.costs(x);
        let mut core = x.core.clone();
        for &c in cells {
            push_once(&mut core, c);
        }
        let least = cells.iter().map(|&c| costs[c]).fold(core.len() as i64, i64::max);
        let mut sizes = (*x.sizes).clone();
        for (s, size) in sizes.iter_mut().enumerate() {
            if (s as i64) < least {
                *size = 0;
            }
        }
        let id = self.next_id.get();
        self.next_id.set(id + 1);
        let supposed = Rc::new(Cand { id, core, sizes: Rc::new(sizes), supposed: true, ..(**x).clone() });
        self.supposed.borrow_mut().insert(key, supposed.clone());
        supposed
    }

    /// Whether the candidate may be one of the blocks of its arrow when its block takes the squares
    /// of the piece too, as `fitsSupposed`.
    fn fits_supposed(&self, x: &Cand, supposed: &Rc<Cand>) -> bool {
        let length = self.length;
        let index = self.index(x);
        let own = self.own(supposed);
        if !any(&own) {
            return false;
        }
        let ChainSizes { first, after, last, before, .. } = self.sizes();
        let (is_first, is_last) = (any(&first[index]), any(&last[index]));
        let mut follows = vec![0u8; length];
        let mut leads = vec![0u8; length];
        for (i, c) in self.chain.iter().enumerate() {
            if i == index || self.placed_between(i, index) > 0 {
                continue;
            }
            if i < index {
                let wanted = (0..length - 1).any(|s| (first[i][s] != 0 || after[i][s] != 0) && own[s + 1] != 0);
                let Some(link) = (if wanted { self.link(c, supposed) } else { None }) else { continue };
                for s in 0..length - 1 {
                    if link[s] == 0 || !(first[i][s] != 0 || after[i][s] != 0) || own[s + 1] == 0 {
                        continue;
                    }
                    if is_last || leads[s + 1] != 0 {
                        return true;
                    }
                    follows[s + 1] = 1;
                }
            } else {
                let wanted = (0..length - 1).any(|s| own[s] != 0 && (last[i][s + 1] != 0 || before[i][s + 1] != 0));
                let Some(link) = (if wanted { self.link(supposed, c) } else { None }) else { continue };
                for s in 0..length - 1 {
                    if link[s] == 0 || own[s] == 0 || !(last[i][s + 1] != 0 || before[i][s + 1] != 0) {
                        continue;
                    }
                    if is_first || follows[s] != 0 {
                        return true;
                    }
                    leads[s] = 1;
                }
            }
        }
        false
    }

    /// Whether the candidate's block may take the cells, as `takes`.
    fn takes(&self, x: &Rc<Cand>, cells: &[usize]) -> bool {
        if !any(self.feasible(x)) || !cells.iter().all(|&c| x.hull.contains(c)) {
            return false;
        }
        if cells.iter().all(|c| x.core.contains(c)) {
            return true;
        }
        let supposed = self.supposing(x, cells);
        if let Some(&known) = self.taking.borrow().get(&supposed.id) {
            return known;
        }
        let result = any(&supposed.sizes) && self.fits_supposed(x, &supposed);
        self.taking.borrow_mut().insert(supposed.id, result);
        result
    }

    /// Whether the first candidate, taking the cells too, may still be a block when the second,
    /// an arrow cell of any arrow, is a square, as `allows`.
    fn allows(&self, x: &Rc<Cand>, cells: &[usize], square: &Rc<Cand>) -> bool {
        let taking = if cells.iter().all(|c| x.core.contains(c)) { x.clone() } else { self.supposing(x, cells) };
        let (Some(xs), Some(ys)) = (self.given(&taking, square), self.given(square, &taking)) else { return false };
        if square.arrow != x.arrow {
            return true;
        }
        let (i, j) = (self.index(x), self.index(square));
        let between = self.placed_between(i, j) as i64;
        let (first, second) = if i < j { (&xs, &ys) } else { (&ys, &xs) };
        if min_of(&first.sizes) + 1 + between > max_of(&second.sizes) || !self.fits(&first.core, &second.hull, 0) {
            return false;
        }
        i.abs_diff(j) > 1 || if i < j { self.link(&taking, square).is_some() } else { self.link(square, &taking).is_some() }
    }

    /// Why the two candidates, the first before the second, cannot be blocks one right after the
    /// other: `Ok(None)` when they can, `Err(())` when no one reason tells, as `mismatch`.
    fn mismatch(&self, x: &Rc<Cand>, y: &Rc<Cand>) -> Result<Option<i32>, ()> {
        let (Some(xs), Some(ys)) = (self.given(x, y), self.given(y, x)) else { return Ok(Some(TOUCH)) };
        if !(0..self.length - 1).any(|s| xs.sizes[s] != 0 && ys.sizes[s + 1] != 0) {
            return Ok(Some(SIZE));
        }
        let Some(link) = self.link(x, y) else { return Ok(Some(SHAPE)) };
        let (own_x, own_y) = (self.own(x), self.own(y));
        if (0..self.length - 1).any(|s| link[s] != 0 && own_x[s] != 0 && own_y[s + 1] != 0) {
            return Ok(None);
        }
        Err(())
    }

    /// Why the candidate cannot be a block of its arrow, when one reason tells it.
    fn unfit(&self, x: &Rc<Cand>) -> Option<Unfit> {
        if any(self.feasible(x)) { None } else { self.why(x) }
    }

    /// Why the candidate's block cannot take the cells too, when one reason tells it.
    fn refusal(&self, x: &Rc<Cand>, cells: &[usize]) -> Option<Refusal> {
        let key = (x.id, cells.to_vec());
        if let Some(known) = self.refusals.borrow().get(&key) {
            return known.clone();
        }
        let found = self.find_refusal(x, cells);
        self.refusals.borrow_mut().insert(key, found.clone());
        found
    }

    fn find_refusal(&self, x: &Rc<Cand>, cells: &[usize]) -> Option<Refusal> {
        if self.takes(x, cells) {
            return None;
        }
        if !cells.iter().all(|&c| x.hull.contains(c)) || !any(self.feasible(x)) {
            return Some(Refusal::untold(UNTOLD));
        }
        Some(self.refusal_of(x, &self.supposing(x, cells), cells))
    }

    /// Why the candidate supposed to take the cells too cannot be a block of its arrow, by what
    /// one reason tells of it alone, whether or not the candidate could be one without them.
    fn refusal_of(&self, x: &Rc<Cand>, supposed: &Rc<Cand>, cells: &[usize]) -> Refusal {
        if !any(&supposed.sizes) {
            let costs = self.costs(x);
            let least = cells.iter().map(|&c| costs[c]).fold(supposed.core.len() as i64, i64::max);
            let most = max_of(&x.sizes);
            return if least > most { Refusal { numbers: [least, most, 0, 0, 0, 0, 0], ..Refusal::untold(TOO_LARGE) } } else { Refusal::untold(UNTOLD) };
        }
        let told = match self.why(supposed) {
            Some(Unfit::Order { placed, after, reason, between, next }) => {
                let (Some(xs), Some(ps)) = (self.given(supposed, &placed), self.given(&placed, supposed)) else { return Refusal::untold(UNTOLD) };
                let (first, second) = if after { (&xs, &ps) } else { (&ps, &xs) };
                let (kind, numbers, room, marks) = match (reason, next) {
                    (SIZE, false) => (OUTGROWN, [after as i64, between as i64, min_of(&first.sizes), max_of(&second.sizes), 0, 0, 0], Vec::new(), Vec::new()),
                    (SIZE, true) => {
                        let keeps_off = if after { follow(&xs.sizes, &placed.sizes) } else { follow(&placed.sizes, &xs.sizes) };
                        (NOT_NEXT_SIZE, [after as i64, keeps_off as i64, 0, 0, 0, 0, 0], size_numbers(&xs.sizes), size_numbers(if keeps_off { &ps.sizes } else { &placed.sizes }))
                    }
                    (_, false) => {
                        let ([measure, a, b, c, d], marks) =
                            yardstick(&self.problem.grid, &first.core, &second.hull.list).map_or(([0; 5], Vec::new()), |([measure, a, b, c, d], marks)| ([measure + 1, a, b, c, d], marks));
                        (NO_ROOM, [after as i64, 0, measure, a, b, c, d], second.hull.list.clone(), marks)
                    }
                    (_, true) => (NOT_NEXT_SHAPE, [after as i64, 0, 0, 0, 0, 0, 0], Vec::new(), Vec::new()),
                };
                Refusal { kind, numbers, other: placed.core.clone(), room, marks, cases: Vec::new() }
            }
            Some(Unfit::Alone { .. }) => Refusal::untold(NO_PARTNER),
            None => Refusal::untold(UNTOLD),
        };
        if told.kind < NOT_NEXT_SHAPE {
            return told;
        }
        self.no_room(x, supposed).or_else(|| self.no_way_fits(x, supposed, None)).unwrap_or(told)
    }

    /// The block placed on the arrow that, by a measure a player checks at a glance, has no room
    /// for the shape of the supposed block, or for whose shape the supposed block has none.
    fn no_room(&self, x: &Rc<Cand>, supposed: &Rc<Cand>) -> Option<Refusal> {
        let index = self.index(x);
        for (i, placed) in self.chain.iter().enumerate() {
            if !placed.placed || i == index {
                continue;
            }
            let (Some(xs), Some(ps)) = (self.given(supposed, placed), self.given(placed, supposed)) else { continue };
            let after = i > index;
            let (first, second) = if after { (&xs, &ps) } else { (&ps, &xs) };
            if let Some(([measure, a, b, c, d], marks)) = yardstick(&self.problem.grid, &first.core, &second.hull.list) {
                return Some(Refusal { kind: NO_ROOM, numbers: [after as i64, 0, measure + 1, a, b, c, d], other: placed.core.clone(), room: second.hull.list.clone(), marks, cases: Vec::new() });
            }
        }
        None
    }

    /// The block placed later on the arrow in whose room the candidate's block fits in no way it
    /// may hold the supposed cells in one piece, leaving out the cell to avoid, when the ways are
    /// few enough to try.
    fn no_way_fits(&self, x: &Rc<Cand>, supposed: &Rc<Cand>, avoid: Option<usize>) -> Option<Refusal> {
        let index = self.index(x);
        for (i, later) in self.chain.iter().enumerate().skip(index + 1) {
            if !later.placed {
                continue;
            }
            let Some(room) = self.given(later, supposed) else { continue };
            if room.hull.len() > LARGEST_ROOM_TRIED {
                continue;
            }
            let most = max_of(&supposed.sizes).min(max_of(&room.sizes) - 1 - self.placed_between(index, i) as i64);
            if self.joins_fitting(supposed, &room.hull, most, avoid) == Some(false) {
                return Some(Refusal { kind: NO_ROOM, numbers: [1, 1, 0, 0, 0, 0, 0], other: later.core.clone(), room: room.hull.list.clone(), marks: Vec::new(), cases: Vec::new() });
            }
        }
        None
    }

    /// Whether the supposed cells of a block can be joined in one piece, of at most `most` cells,
    /// that fits in the room; none when there are too many ways to try. Cells are added one by one
    /// beside those held, leaving a set once it no longer fits, as nothing holding it fits either.
    fn joins_fitting(&self, supposed: &Cand, room: &CellSet, most: i64, avoid: Option<usize>) -> Option<bool> {
        let (p, b) = (&*self.problem, &*self.board);
        let mut start = supposed.core.clone();
        start.sort_unstable();
        let mut seen: std::collections::HashSet<Vec<usize>> = std::collections::HashSet::new();
        let mut todo = vec![start];
        while let Some(held) = todo.pop() {
            if held.len() as i64 > most || !self.fits(&held, room, 0) || !seen.insert(held.clone()) {
                continue;
            }
            if connected(p, &held) {
                return Some(true);
            }
            if seen.len() > MOST_WAYS_TRIED {
                return None;
            }
            for &c in &held {
                for &m in p.neighbors(c) {
                    if held.contains(&m) || !supposed.hull.contains(m) || avoid == Some(m) {
                        continue;
                    }
                    let mut next = held.clone();
                    next.push(m);
                    let from: Vec<usize> = if b.square(m) { vec![m] } else { p.neighbors(m).to_vec() };
                    for n in from {
                        if let Some(block) = b.block(n).filter(|k| k.anchors.is_empty()) {
                            for &y in &block.cells {
                                push_once(&mut next, y);
                            }
                        }
                    }
                    next.sort_unstable();
                    todo.push(next);
                }
            }
        }
        Some(false)
    }

    /// Why the candidate's block cannot take the cells too, leaving out the cell to avoid, with
    /// the cases that tell it where it holds whichever way the block holds the cells in one
    /// piece. They are worked out only for a refusal a hint tells, as going through the ways for
    /// every refusal found made the search for assumptions several times slower.
    fn told(&self, x: &Rc<Cand>, cells: &[usize], avoid: Option<usize>) -> Option<Refusal> {
        let supposed = self.supposing(x, cells);
        let found = match avoid {
            Some(_) => self.no_way_fits(x, &supposed, avoid)?,
            None => self.refusal(x, cells)?,
        };
        // A candidate that is no block of its arrow even without the cells is told by what holds of it with them.
        let found = if found.kind == UNTOLD && cells.iter().all(|&c| x.hull.contains(c)) { self.refusal_of(x, &supposed, cells) } else { found };
        if found.kind == NOT_NEXT_SHAPE {
            return Some(self.not_next(&supposed, &found).unwrap_or(found));
        }
        if found.kind != NO_ROOM || found.numbers[1] == 0 {
            return Some(found);
        }
        let cases = self.chain.iter().find(|c| c.placed && c.core == found.other).and_then(|later| self.cases(&supposed, avoid, &|held, left| self.outdone(&supposed, later, held, left)));
        Some(Refusal { cases: cases.unwrap_or_default(), ..found.clone() })
    }

    /// What tells that a block placed later on the arrow cannot go with the supposed block
    /// surely holding the cells and keeping off those left out, by the room they leave it: it
    /// spreads neither over them nor beside them, and not past them. That it cannot outgrow the
    /// block is told before a measure of the room, as counting cells is checked most easily.
    fn outdone(&self, supposed: &Rc<Cand>, later: &Rc<Cand>, held: &[usize], left: &[usize]) -> Option<Told> {
        let holding = Rc::new(Cand { core: held.to_vec(), ..(**supposed).clone() });
        let kept = self.find_given(later, &holding)?;
        let room = if kept.hull.len() < self.given(later, supposed)?.hull.len() { kept.hull.list.clone() } else { Vec::new() };
        let between = self.placed_between(self.index(supposed), self.index(later)) as i64;
        let way = self.shortest_way(supposed, held, left);
        let (least, most) = ((held.len() + way.len()) as i64, max_of(&kept.sizes));
        if least + 1 + between > most {
            return Some(Told { yardstick: [OUTSIZED, least, between, most, 0], room, marks: Vec::new(), way });
        }
        yardstick(&self.problem.grid, held, &kept.hull.list).map(|(yardstick, marks)| Told { yardstick, room, marks, way: Vec::new() })
    }

    /// The cells beyond those held on a shortest way, within the hull of the block and off the
    /// cells left out, from one of the cells held to the one furthest from it: a block holding
    /// them all in one piece has at least as many more cells.
    fn shortest_way(&self, supposed: &Cand, held: &[usize], left: &[usize]) -> Vec<usize> {
        let inside = self.inside(held);
        let mut distance = vec![INF; self.count()];
        let mut from = vec![usize::MAX; self.count()];
        distance[held[0]] = 0;
        let mut todo = std::collections::VecDeque::from([held[0]]);
        while let Some(c) = todo.pop_front() {
            for &m in self.problem.neighbors(c) {
                if !supposed.hull.contains(m) || left.contains(&m) {
                    continue;
                }
                let step = i64::from(!inside[m]);
                if distance[c] + step >= distance[m] {
                    continue;
                }
                distance[m] = distance[c] + step;
                from[m] = c;
                if step == 0 { todo.push_front(m) } else { todo.push_back(m) }
            }
        }
        let mut way = Vec::new();
        let mut at = held.iter().copied().max_by_key(|&c| distance[c]).unwrap_or(held[0]);
        while from[at] != usize::MAX {
            at = from[at];
            if !inside[at] {
                way.push(at);
            }
        }
        way.reverse();
        way
    }

    /// The cells the smallest block holding both the candidate's cells and the goal takes beyond
    /// the candidate's own: those of a way from them to the goal within the hull, with the squares
    /// off the arrows that the way joins. A way is weighed by all it joins, each block once
    /// however often the way touches it, which `costs` does not tell: it goes by what each cell
    /// joins alone. None when the goal is out of reach, or the ways are too many to go through.
    fn smallest_join(&self, x: &Cand, goal: usize) -> Option<Vec<usize>> {
        use std::collections::BinaryHeap;
        let (p, b) = (&*self.problem, &*self.board);
        let inside = self.inside(&x.core);
        let mut bit_of = vec![0u64; b.blocks.len()];
        let mut bits = 0;
        for (k, block) in b.blocks.iter().enumerate() {
            if block.anchors.is_empty() {
                if bits == 64 {
                    return None;
                }
                bit_of[k] = 1 << bits;
                bits += 1;
            }
        }
        let bit = |c: usize| if b.block_of[c] < 0 || inside[c] { 0 } else { bit_of[b.block_of[c] as usize] };
        let size = |c: usize| b.blocks[b.block_of[c] as usize].cells.len() as i64;
        let step = |m: usize, joined: u64| {
            if inside[m] {
                return (0, joined);
            }
            if b.square(m) {
                return if joined & bit(m) != 0 { (0, joined) } else { (size(m), joined | bit(m)) };
            }
            let (mut weight, mut with) = (1, joined);
            for &n in p.neighbors(m) {
                if bit(n) != 0 && with & bit(n) == 0 {
                    weight += size(n);
                    with |= bit(n);
                }
            }
            (weight, with)
        };
        let reached = |c: usize, joined: u64| c == goal || inside[goal] || (bit(goal) != 0 && joined & bit(goal) != 0);
        let mut weight_of: HashMap<(usize, u64), i64> = HashMap::new();
        let mut from: HashMap<(usize, u64), (usize, u64)> = HashMap::new();
        let mut todo = BinaryHeap::new();
        for &c in &x.core {
            weight_of.insert((c, 0), 0);
            todo.push((0i64, c, 0u64));
        }
        let mut tried = 0;
        while let Some((weight, c, joined)) = todo.pop() {
            let weight = -weight;
            if weight_of.get(&(c, joined)) != Some(&weight) {
                continue;
            }
            if reached(c, joined) {
                let mut held = CellSet::new(self.count());
                let mut at = (c, joined);
                loop {
                    held.insert(at.0);
                    let Some(&before) = from.get(&at) else { break };
                    at = before;
                }
                for block in &b.blocks {
                    if bit(block.cells[0]) & joined != 0 {
                        for &y in &block.cells {
                            held.insert(y);
                        }
                    }
                }
                let mut way: Vec<usize> = held.list.into_iter().filter(|&y| !inside[y]).collect();
                way.sort_unstable();
                return Some(way);
            }
            tried += 1;
            if tried > MOST_JOINS_TRIED {
                return None;
            }
            for &m in p.neighbors(c) {
                if !x.hull.contains(m) {
                    continue;
                }
                let (more, with) = step(m, joined);
                if weight_of.get(&(m, with)).is_some_and(|&known| known <= weight + more) {
                    continue;
                }
                weight_of.insert((m, with), weight + more);
                from.insert((m, with), (c, joined));
                todo.push((-(weight + more), m, with));
            }
        }
        None
    }

    /// A block that cannot go right beside the placed one its refusal names, told by a few cases
    /// of the ways it may hold its supposed cells in one piece: each by a measure of the room of
    /// the later of the two for the earlier, or of the room of the earlier for the later less a square.
    fn not_next(&self, supposed: &Rc<Cand>, told: &Refusal) -> Option<Refusal> {
        if told.kind != NOT_NEXT_SHAPE {
            return None;
        }
        let after = told.numbers[0] != 0;
        let placed = self.chain.iter().find(|c| c.placed && c.core == told.other)?;
        let (xs, ps) = (self.given(supposed, placed)?, self.given(placed, supposed)?);
        let grid = &self.problem.grid;
        if after {
            if let Some(cases) = self.cases(supposed, None, &|held, left| self.outdone(supposed, placed, held, left)) {
                return Some(Refusal { kind: NO_ROOM, numbers: [1, 1, 0, 0, 0, 0, 0], other: placed.core.clone(), room: ps.hull.list.clone(), marks: Vec::new(), cases });
            }
        }
        let measure = |held: &[usize], _: &[usize]| {
            if after {
                return less_one_yardstick(grid, held, &xs.hull.list, &ps.core, &ps.hull.list).map(|yardstick| Told { yardstick, room: Vec::new(), marks: Vec::new(), way: Vec::new() });
            }
            // The placed block keeps off all the cells held, not only those supposed.
            let holding = Rc::new(Cand { core: held.to_vec(), ..(**supposed).clone() });
            let room = self.find_given(placed, &holding)?.hull.list.clone();
            less_one_yardstick(grid, &ps.core, &room, held, &xs.hull.list).map(|yardstick| Told { yardstick, room, marks: Vec::new(), way: Vec::new() })
        };
        let cases = self.cases(supposed, None, &measure)?;
        Some(Refusal { cases, room: if after { xs.hull.list.clone() } else { ps.hull.list.clone() }, ..told.clone() })
    }

    /// A few cases that cover every way the supposed cells of a block can be joined in one piece,
    /// leaving out the cell to avoid, each told not to be by a measure of the cells the block
    /// then surely holds; none when no few cases tell them all.
    fn cases(&self, supposed: &Cand, avoid: Option<usize>, measure: Measure) -> Option<Vec<Case>> {
        let (p, b) = (&*self.problem, &*self.board);
        let mut exits = Vec::new();
        for &c in &supposed.core {
            for &m in p.neighbors(c) {
                if supposed.hull.contains(m) && b.undecided(m) && avoid != Some(m) {
                    push_once(&mut exits, m);
                }
            }
        }
        let left: Vec<usize> = avoid.into_iter().collect();
        let mut cases = self.split(supposed, measure, &exits, &supposed.core, &[], &left, FEW_WAYS).filter(|cases| !cases.is_empty())?;
        for case in &mut cases {
            case.left.retain(|&c| avoid != Some(c));
        }
        Some(cases)
    }

    /// The cases of a block that holds the cells, of which it has taken some, and leaves out
    /// others: the one case when the measure tells of the cells it then surely holds, or else
    /// the cases of taking one more of the cells beside the supposed ones
    /// and of leaving it out, when at most `most` tell them all. No case when the block cannot be
    /// in one piece.
    #[allow(clippy::too_many_arguments)]
    fn split(&self, supposed: &Cand, measure: Measure, exits: &[usize], held: &[usize], taken: &[usize], left: &[usize], most: usize) -> Option<Vec<Case>> {
        let Some(held) = self.surely_held(supposed, held, left) else { return Some(Vec::new()) };
        if let Some(told) = measure(&held, left) {
            let forced = held.iter().filter(|&c| self.board.undecided(*c) && !supposed.core.contains(c) && !taken.contains(c)).count();
            return Some(vec![Case { taken: taken.to_vec(), left: left.to_vec(), held, forced, told }]);
        }
        let mut best: Option<Vec<Case>> = None;
        for &exit in exits {
            let fewest = best.as_ref().map_or(most, |cases| cases.len() - 1);
            if fewest < 2 {
                break;
            }
            if held.contains(&exit) || left.contains(&exit) {
                continue;
            }
            let (with, taking, without) = (joined(&[&held, &[exit]]), joined(&[taken, &[exit]]), joined(&[left, &[exit]]));
            let Some(mut cases) = self.split(supposed, measure, exits, &with, &taking, left, fewest - 1) else { continue };
            let Some(rest) = self.split(supposed, measure, exits, &held, taken, &without, fewest - cases.len()) else { continue };
            if rest.is_empty() {
                continue;
            }
            cases.extend(rest);
            best = Some(cases);
        }
        best
    }

    /// The cells a block surely holds when it holds the cells given in one piece within its hull
    /// and keeps off the cells left out: those without which some of them are cut off from the
    /// others, with the squares they join. None when the cells cannot be in one piece.
    fn surely_held(&self, supposed: &Cand, cells: &[usize], left: &[usize]) -> Option<Vec<usize>> {
        let (p, b) = (&*self.problem, &*self.board);
        let mut region = supposed.hull.has.clone();
        for &c in left {
            region[c] = false;
        }
        let mut held = cells.to_vec();
        loop {
            let reached = Reached::new(p, &region, held[0]);
            if held.iter().any(|&c| !reached.has(c)) {
                return None;
            }
            let mut more: Vec<usize> = Vec::new();
            for &c in &supposed.hull.list {
                if region[c] && !held.contains(&c) && held.iter().any(|&t| reached.cuts_off(c, t as i64)) {
                    more.push(c);
                }
            }
            for &c in held.iter().chain(&more.clone()) {
                let from: Vec<usize> = if b.square(c) { vec![c] } else { p.neighbors(c).to_vec() };
                for n in from {
                    if let Some(block) = b.block(n).filter(|k| k.anchors.is_empty()) {
                        for &y in &block.cells {
                            if !held.contains(&y) {
                                push_once(&mut more, y);
                            }
                        }
                    }
                }
            }
            if more.is_empty() {
                return Some(held);
            }
            if more.iter().any(|&c| !region[c]) {
                return None;
            }
            held.extend(more);
        }
    }

    /// The shapes in one piece that, moved without turning, lie nowhere in the room of a block
    /// placed later, which holds the shape of the supposed block, each telling alone that the
    /// supposed block cannot be, as rows for a hint: whether the shape has cells beyond its
    /// squares and the cells supposed, which it holds as it is in one piece no other way, and
    /// whether the room is less than the block placed may spread over, as it keeps off the
    /// shape; then the cells of the shape, those of the room and the block placed.
    fn slides(&self, x: &Rc<Cand>, supposed: &Rc<Cand>) -> Vec<Vec<i32>> {
        let mut rows = Vec::new();
        let held = self.surely_held(supposed, &supposed.core, &[]).filter(|held| held.len() > supposed.core.len());
        let shapes: Vec<(&Vec<usize>, bool)> =
            [(Some(&supposed.core), false), (held.as_ref(), true)].into_iter().filter_map(|(shape, forced)| shape.filter(|cells| connected(&self.problem, cells)).map(|cells| (cells, forced))).collect();
        for p in self.chain.iter().skip(self.index(x) + 1).filter(|p| p.placed) {
            for &(shape, forced) in &shapes {
                let holding = Cand { core: shape.clone(), ..(**supposed).clone() };
                let kept = self.find_given(p, &Rc::new(holding)).filter(|kept| kept.hull.len() < p.hull.len());
                for (room, narrowed) in [(Some(&p.hull), false), (kept.as_ref().map(|kept| &kept.hull), true)] {
                    let Some(room) = room else { continue };
                    if !self.fits(shape, room, 0) {
                        rows.extend([vec![forced as i32, narrowed as i32], ints(shape), ints(&room.list), ints(&p.core)]);
                    }
                }
            }
        }
        rows
    }

    fn why(&self, x: &Rc<Cand>) -> Option<Unfit> {
        let chain = &self.chain;
        let index = self.index(x);
        if !any(&self.own(x)) {
            let mut found: Option<Unfit> = None;
            for (i, p) in chain.iter().enumerate() {
                if !p.placed || i == index || matches!(found, Some(Unfit::Order { reason: SIZE, .. })) {
                    continue;
                }
                let (Some(xs), Some(ps)) = (self.given(x, p), self.given(p, x)) else { continue };
                let between = self.placed_between(i, index);
                let after = i > index;
                let b = between as i64;
                let sized = if after { min_of(&xs.sizes) <= max_of(&ps.sizes) - 1 - b } else { max_of(&xs.sizes) >= min_of(&ps.sizes) + 1 + b };
                if !sized {
                    found = Some(Unfit::Order { placed: p.clone(), after, reason: SIZE, between, next: false });
                } else if found.is_none() && !(if after { self.fits(&xs.core, &ps.hull, 0) } else { self.fits(&ps.core, &xs.hull, 0) }) {
                    found = Some(Unfit::Order { placed: p.clone(), after, reason: SHAPE, between, next: false });
                }
            }
            return found;
        }
        for i in [index as i64 - 1, index as i64 + 1] {
            if i < 0 || i as usize >= chain.len() {
                continue;
            }
            let i = i as usize;
            let p = &chain[i];
            if !p.placed {
                continue;
            }
            let reason = if i > index { self.mismatch(x, p) } else { self.mismatch(p, x) };
            if let Ok(Some(reason @ (SIZE | SHAPE))) = reason {
                return Some(Unfit::Order { placed: p.clone(), after: i > index, reason, between: 0, next: true });
            }
        }
        let mut others = Vec::new();
        for (i, y) in chain.iter().enumerate() {
            if i == index || self.placed_between(i, index) > 0 {
                continue;
            }
            if !any(&self.own(y)) {
                return None;
            }
            let reason = if i > index { self.mismatch(x, y) } else { self.mismatch(y, x) };
            match reason {
                Ok(Some(reason)) => others.push(self.partner(x, y, i > index, reason)),
                _ => return None,
            }
        }
        Some(Unfit::Alone { others })
    }

    /// Why the two blocks placed on the arrow, the first before the second, cannot both be, when
    /// one reason a player checks on the board tells it: a count of cells before a shape, as it
    /// is checked most easily.
    fn clash(&self, x: &Rc<Cand>, y: &Rc<Cand>) -> Option<Clash> {
        self.clash_of(x, y, self.index(y) == self.index(x) + 1)
    }

    /// As `clash`, of two candidates that go one right after the other when `next`.
    fn clash_of(&self, x: &Rc<Cand>, y: &Rc<Cand>, next: bool) -> Option<Clash> {
        let (xs, ys) = (self.given(x, y)?, self.given(y, x)?);
        if !any(&xs.sizes) || !any(&ys.sizes) {
            return None;
        }
        let grid = &self.problem.grid;
        let (i, j) = (self.index(x), self.index(y));
        let between = self.placed_between(i, j) as i64;
        let told = |kind: i32, numbers: [i64; 5], room: &CellSet, marks: Vec<usize>| Some(Clash { kind, numbers, room: room.list.clone(), marks });
        if min_of(&xs.sizes) + 1 + between > max_of(&ys.sizes) {
            return told(CLASH_OUTGROWN, [between, min_of(&xs.sizes), max_of(&ys.sizes), 0, 0], &ys.hull, Vec::new());
        }
        if next && max_of(&xs.sizes) + 1 < min_of(&ys.sizes) {
            return told(CLASH_OVERGROWN, [max_of(&xs.sizes), min_of(&ys.sizes), 0, 0, 0], &xs.hull, Vec::new());
        }
        if next && !(0..self.length - 1).any(|s| xs.sizes[s] != 0 && ys.sizes[s + 1] != 0) {
            return Some(Clash { kind: CLASH_GAP, numbers: [0; 5], room: size_numbers(&xs.sizes), marks: size_numbers(&ys.sizes) });
        }
        if let Some((yardstick, marks)) = yardstick(grid, &xs.core, &ys.hull.list) {
            return told(CLASH_NO_ROOM, yardstick, &ys.hull, marks);
        }
        if next {
            if let Some(yardstick) = less_one_yardstick(grid, &xs.core, &xs.hull.list, &ys.core, &ys.hull.list) {
                return told(CLASH_LESS_ONE, yardstick, &xs.hull, Vec::new());
            }
        }
        if !self.fits(&xs.core, &ys.hull, 0) {
            return told(CLASH_NO_ROOM, [-1, 0, 0, 0, 0], &ys.hull, Vec::new());
        }
        if next && !self.fits(&ys.core, &xs.hull, 1) {
            return told(CLASH_LESS_ONE, [-1, 0, 0, 0, 0], &xs.hull, Vec::new());
        }
        None
    }

    /// Why the candidate, a block of the arrow, cannot be one, beyond what `why` tells, for a
    /// hint to tell alone: the techniques and the rules go by `why`.
    fn explained(&self, x: &Rc<Cand>) -> Option<Explained> {
        match self.why(x) {
            Some(Unfit::Alone { others }) => return Some(Explained::Beside { side: BOTH_SIDES, others }),
            Some(order) => return Some(Explained::Order(order)),
            None => {}
        }
        if !any(&self.own(x)) {
            return None;
        }
        let index = self.index(x);
        for (i, p) in self.chain.iter().enumerate() {
            if !p.placed || i == index || self.placed_between(i, index) > 0 {
                continue;
            }
            let (first, second) = if i < index { (p, x) } else { (x, p) };
            if let Some(far) = self.far(first, second) {
                return Some(far);
            }
        }
        for side in [BOTH_SIDES, BEFORE, AFTER] {
            if let Some(others) = self.none_beside(x, side) {
                return Some(Explained::Beside { side, others });
            }
        }
        for i in [index.wrapping_sub(1), index + 1] {
            let Some(p) = self.chain.get(i).filter(|p| p.placed) else { continue };
            let (first, second) = if i < index { (p, x) } else { (x, p) };
            if let Some(window) = self.window(first, second) {
                return Some(window);
            }
        }
        // The block right beside it is held to a size by it, at which it does not go with the block on its other side.
        for before in [true, false] {
            let at = |steps: usize| if before { index.checked_sub(steps) } else { Some(index + steps) };
            let beside = |steps: usize| at(steps).and_then(|i| self.chain.get(i)).filter(|c| c.placed);
            let (Some(near), Some(far)) = (beside(1), beside(2)) else { continue };
            let (first, second) = if before { (far, near) } else { (near, far) };
            let (Some(link), Some(xs)) = (self.link(first, second), self.given(x, near)) else { continue };
            let told = |low: bool, limit: i64, bound: i64| Some(Explained::Window { first: first.clone(), second: second.clone(), of_second: before, low, limit, by: Some((x.clone(), bound, BESIDE)) });
            if before && min_of(&xs.sizes) - 1 > max_of(&link) + 1 {
                return told(true, max_of(&link) + 1, min_of(&xs.sizes));
            }
            if !before && max_of(&xs.sizes) + 1 < min_of(&link) {
                return told(false, min_of(&link), max_of(&xs.sizes));
            }
        }
        None
    }

    /// Why the candidate cannot be a block of its arrow where `why` tells nothing, by counts of
    /// cells alone: a block placed too far from it in size for the blocks that may lie between
    /// the two, or no candidate going right beside it by its size, on the side a block is placed
    /// on or on both.
    fn counted(&self, x: &Rc<Cand>) -> Option<Explained> {
        if self.why(x).is_some() || !any(&self.own(x)) {
            return None;
        }
        let index = self.index(x);
        for (i, p) in self.chain.iter().enumerate() {
            if !p.placed || i == index || self.placed_between(i, index) > 0 {
                continue;
            }
            let (first, second) = if i < index { (p, x) } else { (x, p) };
            if let Some(far) = self.far(first, second) {
                return Some(far);
            }
        }
        for side in [BOTH_SIDES, BEFORE, AFTER] {
            let Some(others) = self.none_beside(x, side) else { continue };
            if others.iter().all(|o| o.reason != SHAPE) && others.iter().any(|o| o.reason == SIZE) {
                return Some(Explained::Beside { side, others });
            }
        }
        None
    }

    /// Whether squares on the cores of the two candidates would make one block: the cores share a
    /// cell or have cells side by side.
    fn touching(&self, x: &Cand, y: &Cand) -> bool {
        let near = CellSet::of(self.count(), y.core.iter().flat_map(|&c| self.problem.neighbors(c).iter().copied().chain([c])));
        x.core.iter().any(|&c| near.contains(c))
    }

    /// The arrow cells strictly between two candidates that may hold a block of their own
    /// beside both, and which of the two a square on one of the others would be of: 1 for the
    /// first and 2 for the second, added.
    fn apart_between(&self, first: &Cand, second: &Cand) -> (Vec<Rc<Cand>>, i32) {
        let mut apart = Vec::new();
        let mut joins = 0;
        for c in self.chain[self.index(first) + 1..self.index(second)].iter().filter(|c| !c.placed) {
            let (of_first, of_second) = (self.touching(c, first), self.touching(c, second));
            joins |= of_first as i32 | (of_second as i32) << 1;
            if !of_first && !of_second {
                apart.push(c.clone());
            }
        }
        (apart, joins)
    }

    /// The most blocks the candidates may hold at once, no two of them one block, counted up to
    /// `enough`, and how some of them would be one: 0 when none would, 1 by arrow cells side by
    /// side, 2 by squares off the arrows that they share too. Where an arrow runs beside itself in
    /// many lanes, the choices of cells may be too many to go through: it is `enough` then, as a
    /// number too high only leaves a cell undecided, while one too low would decide it wrongly.
    fn most_blocks(&self, cells: &[Rc<Cand>], enough: usize) -> (usize, i32) {
        let count = cells.len();
        let conflicts: Vec<Vec<usize>> = (0..count).map(|i| (0..count).filter(|&j| j != i && self.touching(&cells[i], &cells[j])).collect()).collect();
        let beside = |i: usize, j: usize| self.problem.neighbors(cells[i].cell).contains(&cells[j].cell);
        let how = conflicts.iter().enumerate().flat_map(|(i, others)| others.iter().map(move |&j| (i, j))).map(|(i, j)| if beside(i, j) { 1 } else { 2 }).max().unwrap_or(0);
        fn most(left: &[usize], conflicts: &[Vec<usize>], enough: usize, tries: &mut usize) -> usize {
            let degree = |c: usize| conflicts[c].iter().filter(|o| left.contains(o)).count();
            let Some(&c) = left.iter().min_by_key(|&&c| degree(c)) else { return 0 };
            if enough == 0 || *tries == 0 {
                return enough;
            }
            *tries -= 1;
            let without = |gone: &dyn Fn(usize) -> bool| left.iter().copied().filter(|&o| !gone(o)).collect::<Vec<usize>>();
            let taken = 1 + most(&without(&|o| o == c || conflicts[c].contains(&o)), conflicts, enough - 1, tries);
            // A cell at odds with one other at most is in some largest choice.
            if degree(c) <= 1 || taken >= enough { taken } else { taken.max(most(&without(&|o| o == c), conflicts, enough, tries)) }
        }
        let mut tries = MOST_CHOICES_TRIED;
        (most(&(0..count).collect::<Vec<usize>>(), &conflicts, enough, &mut tries), how)
    }

    /// The arrow cells strictly between two candidates that may hold a block.
    fn open_between(&self, first: &Cand, second: &Cand) -> Vec<usize> {
        self.chain[self.index(first) + 1..self.index(second)].iter().filter(|c| !c.placed).map(|c| c.cell).collect()
    }

    /// Two blocks, the first before the second, with arrow cells between them that may hold a
    /// square, but too few that hold a block of their own for the blocks that would make up the
    /// difference of their sizes.
    fn far(&self, first: &Rc<Cand>, second: &Rc<Cand>) -> Option<Explained> {
        let (xs, ys) = (self.given(first, second)?, self.given(second, first)?);
        let (most, least) = (max_of(&xs.sizes), min_of(&ys.sizes));
        let missing = least - most - 1;
        if most < 0 || missing <= 0 || self.open_between(first, second).is_empty() {
            return None;
        }
        let (between, joins) = self.apart_between(first, second);
        let (room, how) = self.most_blocks(&between, missing as usize);
        let between = between.iter().map(|c| c.cell).collect();
        ((room as i64) < missing).then(|| Explained::Far { first: first.clone(), second: second.clone(), most, room, least, between, joins, how })
    }

    fn partner(&self, x: &Rc<Cand>, y: &Rc<Cand>, after: bool, reason: i32) -> Partner {
        let goes = |sizes: &[u8]| reason == SIZE && if after { follow(&x.sizes, sizes) } else { follow(sizes, &x.sizes) };
        let kept = self.given(y, x).filter(|_| goes(&y.sizes)).unwrap_or_else(|| y.clone());
        Partner { candidate: y.clone(), after, reason, sizes: size_list(&kept.sizes), keeps_off: goes(if y.placed { &y.sizes } else { &kept.sizes }) }
    }

    /// The candidates that might go right beside the block, on the side given where a block is
    /// placed, so that the block has one right beside it there, or on both sides, as an arrow has
    /// two blocks: when none of them goes with it and one reason each tells so. A candidate that
    /// another block keeps from being one is still told by what holds of the two.
    fn none_beside(&self, x: &Rc<Cand>, side: i32) -> Option<Vec<Partner>> {
        let index = self.index(x);
        let on_side = |i: usize| i != index && (side == BOTH_SIDES || (i > index) == (side == AFTER));
        if side != BOTH_SIDES && !self.chain.iter().enumerate().any(|(i, c)| c.placed && on_side(i)) {
            return None;
        }
        let mut others = Vec::new();
        for (i, y) in self.chain.iter().enumerate() {
            if !on_side(i) || self.placed_between(i, index) > 0 {
                continue;
            }
            match if i > index { self.mismatch(x, y) } else { self.mismatch(y, x) } {
                Ok(Some(reason)) => others.push(self.partner(x, y, i > index, reason)),
                _ => return None,
            }
        }
        Some(others)
    }

    /// A placed block that alone keeps the candidate at `limit` cells or more (`low`), or at
    /// `limit` or fewer, with its own bound and the blocks placed between them; `Some(None)`
    /// when the cells the candidate has or may spread over tell it. `skip` is left out.
    #[allow(clippy::type_complexity)]
    fn bound_by(&self, x: &Rc<Cand>, low: bool, limit: i64, skip: usize) -> Option<Option<(Rc<Cand>, i64, usize)>> {
        if if low { min_of(&x.sizes) >= limit } else { max_of(&x.sizes) <= limit } {
            return Some(None);
        }
        let index = self.index(x);
        for (i, p) in self.chain.iter().enumerate() {
            if !p.placed || i == index || i == skip || (i < index) != low {
                continue;
            }
            let Some(ps) = self.given(p, x) else { continue };
            let between = self.placed_between(i, index);
            // By what it has alone where that tells it, rather than by what keeping off the candidate leaves it.
            for sizes in [&p.sizes, &ps.sizes] {
                let bound = if low { min_of(sizes) } else { max_of(sizes) };
                if if low { bound + 1 + between as i64 >= limit } else { bound - 1 - between as i64 <= limit } {
                    return Some(Some((p.clone(), bound, between)));
                }
            }
        }
        None
    }

    /// Two blocks one right after the other on the arrow whose shapes go together only at sizes
    /// that one of them cannot have, as another block or its own cells tell.
    fn window(&self, first: &Rc<Cand>, second: &Rc<Cand>) -> Option<Explained> {
        if self.index(second) != self.index(first) + 1 {
            return None;
        }
        let link = self.link(first, second)?;
        let (lo, hi) = (min_of(&link), max_of(&link));
        let (own_first, own_second) = (self.own(first), self.own(second));
        if !any(&own_first) || !any(&own_second) {
            return None;
        }
        let (i, j) = (self.index(first), self.index(second));
        let told = |of_second: bool, low: bool, limit: i64, by: Option<(Rc<Cand>, i64, usize)>| {
            Some(Explained::Window { first: first.clone(), second: second.clone(), of_second, low, limit, by })
        };
        if min_of(&own_first) > hi {
            return told(false, true, hi, self.bound_by(first, true, hi + 1, j)?);
        }
        if max_of(&own_first) < lo {
            return told(false, false, lo, self.bound_by(first, false, lo - 1, j)?);
        }
        if min_of(&own_second) > hi + 1 {
            return told(true, true, hi + 1, self.bound_by(second, true, hi + 2, i)?);
        }
        if max_of(&own_second) < lo + 1 {
            return told(true, false, lo + 1, self.bound_by(second, false, lo, i)?);
        }
        None
    }

    /// Two blocks placed on the arrow with no block placed between them, the first before the
    /// second, between which no blocks on the arrow cells left lead from the one to the other,
    /// each a square larger than the one before it and of a shape going with it.
    fn unbridged(&self) -> Option<(Rc<Cand>, Rc<Cand>)> {
        let chain = &self.chain;
        let length = self.length;
        let placed: Vec<usize> = (0..chain.len()).filter(|&i| chain[i].placed).collect();
        for pair in placed.windows(2) {
            let (i, j) = (pair[0], pair[1]);
            let mut reach: Vec<Vec<u8>> = vec![vec![0; length]; j - i + 1];
            reach[0] = (*self.own(&chain[i])).clone();
            for t in i + 1..=j {
                let own = self.own(&chain[t]);
                for u in i..t {
                    if !any(&reach[u - i]) {
                        continue;
                    }
                    let Some(link) = self.link(&chain[u], &chain[t]) else { continue };
                    for s in 0..length - 1 {
                        if link[s] != 0 && reach[u - i][s] != 0 && own[s + 1] != 0 {
                            reach[t - i][s + 1] = 1;
                        }
                    }
                }
            }
            if !any(&reach[j - i]) {
                return Some((chain[i].clone(), chain[j].clone()));
            }
        }
        None
    }

    /// What `explained` tells, as rows for a hint: how it is told with its numbers, then cells.
    /// - `WHY_ORDER`: as `Clash` tells of the block and the one placed: whether the block comes
    ///   first, then the row `clash_row` gives.
    /// - `WHY_BESIDE`: the side, the sizes the block may have; its cells; the block placed nearest
    ///   on that side, if any; then per candidate, as `partner_rows`, with a third row telling why
    ///   its shape does not go with the block, as `clash_row`, or nothing.
    /// - `WHY_FAR`: the most cells of the earlier block, the most blocks that may lie between the
    ///   two, the fewest cells of the later, whether the later is the candidate, which of the two
    ///   a square on an arrow cell between them left out would be of, as `apart_between`, and how
    ///   some of the others would be one block, as `most_blocks`; the earlier block, the later, the
    ///   arrow cells between that may hold a block of their own.
    /// - `WHY_WINDOW`: whether it is told of the later of the two blocks, whether that block is
    ///   too large, the size it goes with the other up to, or from, whether another block tells
    ///   its bound (2 when that block goes right beside it, on the side away from the other of
    ///   the two), that block's own bound and the blocks placed between them, the bound,
    ///   whether the candidate is the earlier (0), the later (1) or that other block (2), and
    ///   whether that other block has its bound as it keeps off the candidate; the earlier block,
    ///   the later, and the other block.
    fn explained_rows(&self, x: &Rc<Cand>, why: &Explained) -> Vec<Vec<i32>> {
        match why {
            Explained::Order(Unfit::Order { placed, after, .. }) => {
                let (first, second) = if *after { (x, placed) } else { (placed, x) };
                let next = self.index(second) == self.index(first) + 1;
                let Some(clash) = self.clash_of(first, second, next) else { return Vec::new() };
                vec![vec![WHY_ORDER, *after as i32], self.clash_row(first, second, &clash)]
            }
            Explained::Order(_) => Vec::new(),
            Explained::Beside { side, others } => {
                let index = self.index(x);
                let nearest = match *side {
                    BEFORE => self.chain[..index].iter().rev().find(|c| c.placed),
                    AFTER => self.chain[index + 1..].iter().find(|c| c.placed),
                    _ => None,
                };
                let mut rows = vec![[WHY_BESIDE, *side].into_iter().chain(size_list(&x.sizes)).collect(), ints(&x.core), nearest.map_or(Vec::new(), |c| ints(&c.core))];
                for (o, row) in others.iter().zip(partner_rows(others).chunks(2)) {
                    rows.extend(row.iter().cloned());
                    let (first, second) = if o.after { (x, &o.candidate) } else { (&o.candidate, x) };
                    rows.push(if o.reason == SHAPE { self.clash_of(first, second, true).map_or(Vec::new(), |clash| self.clash_row(first, second, &clash)) } else { Vec::new() });
                }
                rows
            }
            Explained::Far { first, second, most, room, least, between, joins, how } => {
                vec![vec![WHY_FAR, *most as i32, *room as i32, *least as i32, (second.id == x.id) as i32, *joins, *how], ints(&first.core), ints(&second.core), ints(between)]
            }
            Explained::Window { first, second, of_second, low, limit, by } => {
                let block = if *of_second { second } else { first };
                let (told, bound, between) = by.as_ref().map_or((0, 0, 0), |(_, bound, between)| (if *between == BESIDE { 2 } else { 1 }, *bound, *between));
                let own = match (told, *low) {
                    (0, true) => min_of(&block.sizes),
                    (0, false) => max_of(&block.sizes),
                    (1, true) => bound + 1 + between as i64,
                    (1, false) => bound - 1 - between as i64,
                    (_, true) => bound - 1,
                    (_, false) => bound + 1,
                };
                let role = if first.id == x.id { 0 } else if second.id == x.id { 1 } else { 2 };
                let keeps_off = by.as_ref().is_some_and(|(p, bound, _)| *bound != if *low { min_of(&p.sizes) } else { max_of(&p.sizes) });
                vec![
                    vec![WHY_WINDOW, *of_second as i32, *low as i32, *limit as i32, told, bound as i32, if told == 1 { between as i32 } else { 0 }, own as i32, role, keeps_off as i32],
                    ints(&first.core),
                    ints(&second.core),
                    by.as_ref().map_or(Vec::new(), |(p, _, _)| ints(&p.core)),
                ]
            }
        }
    }

    /// A clash of two blocks as a row: how it is told, as `Clash`, whether the two go one right
    /// after the other, its five numbers, how many cells the earlier block, the later one, the
    /// room and the cells its measure speaks of have, then those cells.
    fn clash_row(&self, x: &Rc<Cand>, y: &Rc<Cand>, clash: &Clash) -> Vec<i32> {
        let mut row = vec![clash.kind, (self.index(y) == self.index(x) + 1) as i32];
        row.extend(clash.numbers.iter().map(|&n| n as i32));
        row.extend([x.core.len(), y.core.len(), clash.room.len(), clash.marks.len()].map(|n| n as i32));
        for cells in [&x.core, &y.core, &clash.room, &clash.marks] {
            row.extend(ints(cells));
        }
        row
    }

    /// The candidates that may be the block right before or right after the candidate, or none
    /// when no one reason tells whether some may.
    fn partners(&self, x: &Rc<Cand>) -> Option<Vec<Rc<Cand>>> {
        let index = self.index(x);
        let mut found = Vec::new();
        for (i, y) in self.chain.iter().enumerate() {
            if i == index || self.placed_between(i, index) > 0 {
                continue;
            }
            match if i > index { self.mismatch(x, y) } else { self.mismatch(y, x) } {
                Err(()) => return None,
                Ok(None) => found.push(y.clone()),
                Ok(Some(_)) => {}
            }
        }
        Some(found)
    }

    /// The ways the second block lies over the first moved, for two blocks with nothing between them
    /// on the arrow; none when they are too many to tell.
    fn overlays(&self, first: &Rc<Cand>, second: &Rc<Cand>) -> Option<Rc<Vec<Overlay>>> {
        if let Some(known) = self.overlays_of.borrow().get(&(first.id, second.id)) {
            return known.clone();
        }
        let result = self.find_overlays(first, second).map(Rc::new);
        self.overlays_of.borrow_mut().insert((first.id, second.id), result.clone());
        result
    }

    fn find_overlays(&self, first: &Cand, second: &Cand) -> Option<Vec<Overlay>> {
        let offsets = self.offsets(first, second);
        if offsets.len() > MOST_OFFSETS {
            return None;
        }
        let mut found: Vec<Overlay> = Vec::new();
        for (dr, dc) in offsets {
            let images = CellSet::of(self.count(), first.core.iter().map(|&c| self.moved(c as i64, dr, dc) as usize));
            let off: Vec<i64> = second.core.iter().map(|&b| b as i64).filter(|&b| !first.hull.holds(self.moved(b, -dr, -dc))).collect();
            let extras: Vec<i64> =
                if !off.is_empty() { off } else { second.core.iter().copied().filter(|&b| !images.contains(b)).map(|b| b as i64).chain([-1]).collect() };
            for extra in extras {
                if let Some(way) = self.overlay(first, second, dr, dc, extra) {
                    if !found.iter().any(|w| w.dr == dr && w.dc == dc && w.extra == way.extra) {
                        found.push(way);
                    }
                }
            }
        }
        Some(found)
    }

    /// The way with the first block moved by the offset and the square added known (or -1), or
    /// none when it cannot be, as `overlay`.
    fn overlay(&self, first: &Cand, second: &Cand, dr: i64, dc: i64, extra: i64) -> Option<Overlay> {
        let (p, b) = (&*self.problem, &*self.board);
        let count = self.count();
        let to = |c: i64| self.moved(c, dr, dc);
        let back = |c: i64| self.moved(c, -dr, -dc);
        let neighbors = |c: i64| -> &[usize] {
            if c < 0 {
                &[]
            } else {
                p.neighbors(c as usize)
            }
        };
        let delete = |room: &mut Vec<bool>, c: i64| {
            if c >= 0 {
                room[c as usize] = false;
            }
        };
        let mut room = vec![false; count];
        for &a in &first.hull.list {
            let image = to(a as i64);
            if image != extra && second.hull.holds(image) {
                room[a] = true;
            }
        }
        let mut least = Cells::new(count);
        for &c in &first.core {
            least.insert(c as i64);
        }
        for &c in &second.core {
            if c as i64 != extra {
                least.insert(back(c as i64));
            }
        }
        let mut most: Vec<usize>;
        loop {
            let mut changed = false;
            // The block and its copy lie apart, so no cell of the block is on or beside a cell of the copy.
            for &c in &least.list {
                let image = to(c);
                delete(&mut room, image);
                for &n in neighbors(image) {
                    delete(&mut room, n as i64);
                }
                delete(&mut room, back(c));
                for &n in neighbors(c) {
                    delete(&mut room, back(n as i64));
                }
            }
            if extra >= 0 {
                delete(&mut room, extra);
                for &n in neighbors(extra) {
                    delete(&mut room, n as i64);
                }
            }
            if !room[first.cell] {
                return None;
            }
            let reached = Reached::new(p, &room, first.cell);
            most = reached.at.clone();
            let mut k = 0;
            while k < least.list.len() {
                let c = least.list[k];
                k += 1;
                if c < 0 || !reached.has(c as usize) {
                    return None;
                }
                // A square beside a cell of the block is of the block, here and under its copy.
                for &n in neighbors(c) {
                    if b.square(n) && !least.contains(n as i64) {
                        least.insert(n as i64);
                        changed = true;
                    }
                }
                if extra < 0 {
                    continue;
                }
                for &n in neighbors(to(c)) {
                    if n as i64 != extra && b.square(n) && !least.contains(back(n as i64)) {
                        least.insert(back(n as i64));
                        changed = true;
                    }
                }
            }
            if changed {
                continue;
            }
            // A cell the block cannot hold its cells together without is of the block.
            for &cut in &reached.cut_cells {
                if least.contains(cut as i64) {
                    continue;
                }
                if least.list.iter().any(|&c| reached.cuts_off(cut, c)) {
                    least.insert(cut as i64);
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        let mut second_least = Cells::new(count);
        for &c in &least.list {
            second_least.insert(to(c));
        }
        let mut second_most = Cells::new(count);
        for &c in &most {
            second_most.insert(to(c as i64));
        }
        if extra >= 0 {
            if !second.hull.holds(extra) || !neighbors(extra).iter().any(|&n| second_most.contains(n as i64)) {
                return None;
            }
            second_least.insert(extra);
            second_most.insert(extra);
        } else {
            let added: Vec<usize> = second
                .hull
                .list
                .iter()
                .copied()
                .filter(|&v| !second.core.contains(&v) && !second_least.contains(v as i64) && p.neighbors(v).iter().any(|&n| second_most.contains(n as i64)))
                .collect();
            if added.is_empty() {
                return None;
            }
            if added.len() == 1 {
                return self.overlay(first, second, dr, dc, added[0] as i64);
            }
            for v in added {
                second_most.insert(v as i64);
            }
        }
        if !(least.list.len()..=most.len()).any(|s| first.sizes[s] != 0 && second.sizes[s + 1] != 0) {
            return None;
        }
        Some(Overlay { dr, dc, extra, first_least: least.list, first_most: most, second_least: second_least.list, second_most: second_most.list })
    }
}

/// The analysis of a board, as `Analysis`: its blocks, and per arrow what is known of the blocks on it.
pub struct Analysis {
    board: Rc<Board>,
    /// The blocks of squares on no arrow yet.
    pieces: Vec<usize>,
    /// Per arrow, none when a block holds two arrow cells, which leaves nothing to tell.
    arrows: Vec<ArrowAnalysis>,
}

impl Analysis {
    fn new(problem: &Rc<Problem>, masks: Vec<u8>) -> Analysis {
        let board = Rc::new(Board::new(problem, masks));
        let pieces = (0..board.blocks.len()).filter(|&k| board.blocks[k].anchors.is_empty()).collect();
        let broken = board.blocks.iter().any(|k| k.anchors.len() > 1);
        let arrows = if broken { Vec::new() } else { (0..problem.arrows.len()).map(|a| ArrowAnalysis::new(problem.clone(), board.clone(), a)).collect() };
        Analysis { board, pieces, arrows }
    }

    fn of(&self, x: &Cand) -> &ArrowAnalysis {
        &self.arrows[x.arrow]
    }

    /// Whether the block of some candidate may take the piece.
    fn joins(&self, piece: &Block) -> bool {
        self.arrows.iter().any(|a| a.chain.iter().any(|x| a.takes(x, &piece.cells)))
    }

    /// The candidates within whose hull the piece lies.
    fn reaching(&self, piece: &Block) -> Vec<Rc<Cand>> {
        self.arrows.iter().flat_map(|a| a.chain.iter().filter(|x| x.hull.contains(piece.cells[0])).cloned()).collect()
    }
}

/// A board looked at, with its analysis and what each technique found on it.
struct Look {
    masks: Vec<u8>,
    analysis: Analysis,
    found: RefCell<Vec<Option<Rc<Vec<Raw>>>>>,
}

/// The boards whose analyses are kept, as the techniques and the rules ask for them again and again.
const KEPT_BOARDS: usize = 8;

pub struct Evolmino {
    problem: Rc<Problem>,
    looked: RefCell<Vec<Rc<Look>>>,
}

type Shape = Vec<(i64, i64)>;

impl Evolmino {
    /// `cells` tells per cell 1 for shaded, 2 for a square given, 0 otherwise; `arrows` gives each
    /// arrow as the number of its cells, then its cells from its start.
    pub fn new(cols: usize, rows: usize, cells: Vec<i32>, arrows: Vec<i32>) -> Evolmino {
        let grid = Grid::new(cols, rows);
        let mut list = Vec::new();
        let mut i = 0;
        while i < arrows.len() {
            let n = arrows[i] as usize;
            list.push(arrows[i + 1..i + 1 + n].iter().map(|&c| c as usize).collect::<Vec<usize>>());
            i += 1 + n;
        }
        let mut arrow_of = vec![-1; grid.cell_count];
        for (a, cells) in list.iter().enumerate() {
            for &c in cells {
                arrow_of[c] = a as i32;
            }
        }
        let problem = Problem { shaded: cells.iter().map(|&v| v == 1).collect(), given: cells.iter().map(|&v| v == 2).collect(), arrows: list, arrow_of, grid };
        Evolmino { problem: Rc::new(problem), looked: RefCell::new(Vec::new()) }
    }

    fn count(&self) -> usize {
        self.problem.grid.cell_count
    }

    /// What each cell may still be, from the board.
    fn masks_of(&self, s: &State) -> Vec<u8> {
        let p = &self.problem;
        (0..self.count())
            .map(|c| {
                let v = s.cells[c];
                if p.shaded[c] || v == EMPTY {
                    MAY_EMPTY
                } else if p.given[c] || v == SQUARE {
                    MAY_SQUARE
                } else {
                    MAY_EMPTY | MAY_SQUARE
                }
            })
            .collect()
    }

    fn look(&self, s: &State) -> Rc<Look> {
        let masks = self.masks_of(s);
        let mut looked = self.looked.borrow_mut();
        if let Some(at) = looked.iter().position(|l| l.masks == masks) {
            let found = looked.remove(at);
            looked.insert(0, found.clone());
            return found;
        }
        let look = Rc::new(Look { analysis: Analysis::new(&self.problem, masks.clone()), masks, found: RefCell::new(vec![None; TECHNIQUES.len()]) });
        looked.insert(0, look.clone());
        looked.truncate(KEPT_BOARDS);
        look
    }

    /// What the technique finds on the board, found once per board.
    fn once(&self, s: &State, technique: usize, find: fn(&Evolmino, &State, &Look) -> Vec<Raw>) -> Rc<Vec<Raw>> {
        let look = self.look(s);
        if let Some(found) = &look.found.borrow()[technique] {
            return found.clone();
        }
        let found = Rc::new(find(self, s, &look));
        look.found.borrow_mut()[technique] = Some(found.clone());
        found
    }

    /// The cells easier techniques decide on the board, which a harder one leaves to them.
    fn decided_by_easier(&self, s: &State, difficulty: u32) -> Vec<bool> {
        let mut decided = vec![false; self.count()];
        for (t, technique) in TECHNIQUES.iter().enumerate() {
            if technique.difficulty >= difficulty {
                continue;
            }
            for d in self.once(s, t, FINDERS[t]).iter() {
                for c in &d.changes {
                    decided[c.index as usize] = true;
                }
            }
        }
        decided
    }

    fn around(&self, cells: &[usize]) -> Vec<usize> {
        let mut result = Vec::new();
        for &c in cells {
            for &m in self.problem.neighbors(c) {
                if !cells.contains(&m) {
                    push_once(&mut result, m);
                }
            }
        }
        result
    }

    /// The places a player looks at while filling an arrow, each with the undecided cells that
    /// belong to it. A row starting with 0 is a stretch of an arrow: the arrow cell of the block
    /// placed before it and of the one after it, -1 where there is none, then the arrow cells
    /// between them that may hold a block. A row starting with 1 is what a block placed on an
    /// arrow may spread over: its arrow cell, -1, then the cells it may take that lie no further
    /// from it than it may still grow, each told of the nearest block only.
    pub fn places(&self, s: &State) -> Vec<Vec<i32>> {
        let look = self.look(s);
        let b = &look.analysis.board;
        let grid = &self.problem.grid;
        let apart = |x: usize, y: usize| {
            let ((r, c), (q, d)) = (grid.position(x), grid.position(y));
            r.abs_diff(q) + c.abs_diff(d)
        };
        let mut rows = Vec::new();
        let mut spreads: Vec<(usize, Vec<usize>)> = Vec::new();
        let mut nearest: Vec<Option<(usize, usize)>> = vec![None; self.count()];
        for arrow in &look.analysis.arrows {
            let mut before: i32 = -1;
            let mut open: Vec<usize> = Vec::new();
            for x in &arrow.chain {
                if !x.placed {
                    open.push(x.cell);
                    continue;
                }
                if !open.is_empty() {
                    rows.push([vec![0, before, x.cell as i32], ints(&open)].concat());
                    open.clear();
                }
                before = x.cell as i32;
                let block = &b.block(x.cell).unwrap().cells;
                let reach = (max_of(arrow.feasible(x)) - block.len() as i64).max(0) as usize;
                for &c in &x.hull.list {
                    let far = block.iter().map(|&k| apart(k, c)).min().unwrap_or(0);
                    if b.undecided(c) && far <= reach && nearest[c].is_none_or(|(least, _)| far < least) {
                        nearest[c] = Some((far, spreads.len()));
                    }
                }
                spreads.push((x.cell, Vec::new()));
            }
            if before >= 0 && !open.is_empty() {
                rows.push([vec![0, before, -1], ints(&open)].concat());
            }
        }
        for (c, found) in nearest.iter().enumerate() {
            if let Some((_, k)) = found {
                spreads[*k].1.push(c);
            }
        }
        rows.extend(spreads.iter().filter(|(_, cells)| !cells.is_empty()).map(|(anchor, cells)| [vec![1, *anchor as i32, -1], ints(cells)].concat()));
        rows
    }

    /// The rule the board breaks at once and where, as `findContradiction`.
    pub fn broken_by(&self, s: &State) -> Option<(i32, Vec<usize>)> {
        let look = self.look(s);
        self.broken_rule(&look.analysis.board).or_else(|| self.broken_arrow(&look.analysis))
    }

    /// Why the board breaks the rule of the sizes or of the shapes of the blocks on an arrow, by
    /// two of the blocks `broken_by` tells: how it is told, as `Clash`, whether the two go one
    /// right after the other, its five numbers, how many cells the earlier block, the later one,
    /// the room and the cells its measure speaks of have, then those cells. Told as
    /// `CLASH_UNTOLD` when the rule is broken by two blocks that no one reason tells of, and
    /// nothing otherwise.
    pub fn broken_why(&self, s: &State) -> Vec<i32> {
        let look = self.look(s);
        let Some((SIZES | SHAPES, cells)) = self.broken_by(s) else { return Vec::new() };
        for arrow in &look.analysis.arrows {
            let blocks: Vec<&Rc<Cand>> = arrow.chain.iter().filter(|c| c.placed && cells.contains(&c.cell)).collect();
            let pairs = || blocks.iter().enumerate().flat_map(|(i, x)| blocks[i + 1..].iter().map(move |y| (*x, *y)));
            // A block told alone has no size left to it, which another block of the arrow may tell.
            let with_others = || {
                let placed = arrow.chain.iter().filter(|c| c.placed);
                placed.flat_map(|p| blocks.iter().filter(move |x| x.cell != p.cell).map(move |x| if arrow.index(p) < arrow.index(x) { (p, *x) } else { (*x, p) }))
            };
            let told = |(x, y): (&Rc<Cand>, &Rc<Cand>)| arrow.clash(x, y).map(|clash| (x.clone(), y.clone(), clash));
            let found = pairs().find_map(told).or_else(|| if blocks.len() == 1 { with_others().find_map(told) } else { None }).or_else(|| {
                let untold = Clash { kind: CLASH_UNTOLD, numbers: [0; 5], room: Vec::new(), marks: Vec::new() };
                (blocks.len() == 2).then(|| (blocks[0].clone(), blocks[1].clone(), untold))
            });
            let Some((x, y, clash)) = found else { continue };
            return arrow.clash_row(&x, &y, &clash);
        }
        Vec::new()
    }

    /// Why the arrow the board breaks by cannot hold its blocks, where `broken_by` names no two
    /// of them: as `ArrowAnalysis::explained_rows` tells of one of the blocks placed on it, or
    /// - `WHY_UNBRIDGED`: the fewest and the most blocks to lie between two blocks placed, by the
    ///   cells each has and may spread over; the fewest and most cells of the earlier and of the
    ///   later; the earlier block, the later, the arrow cells between them that may hold a block;
    /// - `WHY_BLOCKS`: the arrow; then each block placed on it.
    pub fn arrow_why(&self, s: &State) -> Vec<Vec<i32>> {
        let look = self.look(s);
        let Some(arrow) = look.analysis.arrows.iter().find(|a| !a.possible()) else { return Vec::new() };
        let placed: Vec<&Rc<Cand>> = arrow.chain.iter().filter(|c| c.placed).collect();
        for x in &placed {
            if let Some(why) = arrow.explained(x) {
                let rows = arrow.explained_rows(x, &why);
                if !rows.is_empty() {
                    return rows;
                }
            }
        }
        if let Some((first, second)) = arrow.unbridged() {
            let sizes = [min_of(&first.sizes), max_of(&first.sizes), min_of(&second.sizes), max_of(&second.sizes)];
            let (fewest, most) = ((sizes[2] - sizes[1] - 1).max(0), sizes[3] - sizes[0] - 1);
            let mut head = vec![WHY_UNBRIDGED, fewest as i32, most as i32];
            head.extend(sizes.iter().map(|&n| n as i32));
            return vec![head, ints(&first.core), ints(&second.core), ints(&arrow.open_between(&first, &second))];
        }
        let mut rows = vec![vec![WHY_BLOCKS, arrow.arrow as i32]];
        rows.extend(placed.iter().map(|x| ints(&x.core)));
        rows
    }

    /// Why the block of the arrow cell, or of the block on an arrow, that holds `anchor` cannot
    /// be a block of its arrow once it takes the cells given, with the squares off the arrows
    /// they join: as `ArrowAnalysis::explained_rows`, or nothing when no one reason tells it.
    pub fn joined_why(&self, s: &State, anchor: usize, cells: &[usize]) -> Vec<Vec<i32>> {
        let look = self.look(s);
        let analysis = &look.analysis;
        let Some(x) = analysis.arrows.iter().flat_map(|a| a.chain.iter()).find(|x| x.cell == anchor || (x.placed && x.core.contains(&anchor))) else { return Vec::new() };
        let taken = self.taken_with(&analysis.board, cells);
        if !taken.iter().all(|&c| x.hull.contains(c)) {
            return Vec::new();
        }
        let arrow = analysis.of(x);
        let supposed = if taken.iter().all(|c| x.core.contains(c)) { x.clone() } else { arrow.supposing(x, &taken) };
        if !any(&supposed.sizes) {
            return Vec::new();
        }
        arrow.explained(&supposed).map_or(Vec::new(), |why| arrow.explained_rows(&supposed, &why))
    }

    /// The shapes that lie nowhere in the room of a later block, each telling alone that the
    /// block of the arrow cell, or of the block on an arrow, that holds `anchor` cannot be a
    /// block of its arrow once it takes the cells given, with the squares off the arrows they
    /// join: as `ArrowAnalysis::slides`.
    pub fn joined_slides(&self, s: &State, anchor: usize, cells: &[usize]) -> Vec<Vec<i32>> {
        let look = self.look(s);
        let analysis = &look.analysis;
        let Some(x) = analysis.arrows.iter().flat_map(|a| a.chain.iter()).find(|x| x.cell == anchor || (x.placed && x.core.contains(&anchor))) else { return Vec::new() };
        let taken = self.taken_with(&analysis.board, cells);
        if !taken.iter().all(|&c| x.hull.contains(c)) {
            return Vec::new();
        }
        let arrow = analysis.of(x);
        let supposed = if taken.iter().all(|c| x.core.contains(c)) { x.clone() } else { arrow.supposing(x, &taken) };
        arrow.slides(x, &supposed)
    }

    /// The cells with the squares off the arrows they join.
    fn taken_with(&self, b: &Board, cells: &[usize]) -> Vec<usize> {
        let mut taken: Vec<usize> = Vec::new();
        for &c in cells {
            let from: Vec<usize> = if b.square(c) { vec![c] } else { self.problem.neighbors(c).to_vec() };
            for n in from {
                if let Some(block) = b.block(n).filter(|k| k.anchors.is_empty()) {
                    for &y in &block.cells {
                        push_once(&mut taken, y);
                    }
                }
            }
            push_once(&mut taken, c);
        }
        taken
    }

    /// Why no arrow cell takes the block off the arrows that holds the cell: how many arrow cells
    /// it reaches, then those, as `candidate_row`, and per such arrow cell why its block cannot take
    /// the block, as `Refusal::row`. Nothing when some arrow cell takes it.
    pub fn no_fit_why(&self, s: &State, cell: usize) -> Vec<Vec<i32>> {
        let look = self.look(s);
        let analysis = &look.analysis;
        let Some(piece) = analysis.board.block(cell) else { return Vec::new() };
        let reaching = analysis.reaching(piece);
        let Some(why) = reaching.iter().map(|x| analysis.of(x).refusal(x, &piece.cells)).collect::<Option<Vec<Refusal>>>() else { return Vec::new() };
        let mut rows = vec![vec![reaching.len() as i32]];
        rows.extend(reaching.iter().map(|x| candidate_row(x)));
        rows.extend(why.iter().map(|r| r.row()));
        rows
    }

    /// Why the block of the arrow cell, or of the block on an arrow, that holds `anchor` cannot
    /// take the cells given, with the squares off the arrows they join, leaving out the cell to
    /// avoid: as `Refusal::row` with the cases telling it, or nothing when it can.
    pub fn refusal_told(&self, s: &State, anchor: usize, cells: &[usize], avoid: Option<usize>) -> Vec<i32> {
        let look = self.look(s);
        let analysis = &look.analysis;
        let b = &analysis.board;
        let Some(x) = analysis.arrows.iter().flat_map(|a| a.chain.iter()).find(|x| x.cell == anchor || (x.placed && x.core.contains(&anchor))) else { return Vec::new() };
        let taken = self.taken_with(b, cells);
        analysis.of(x).told(x, &taken, avoid).map_or(Vec::new(), |r| r.row())
    }

    /// The cells that the smallest block made of the block of the arrow cell, or of the block on an
    /// arrow, that holds `anchor` and of the cells given, with the squares off the arrows they
    /// join, has beyond those: whether it is known, then the cells.
    pub fn joined_way(&self, s: &State, anchor: usize, cells: &[usize]) -> Vec<i32> {
        let look = self.look(s);
        let analysis = &look.analysis;
        let Some(x) = analysis.arrows.iter().flat_map(|a| a.chain.iter()).find(|x| x.cell == anchor || (x.placed && x.core.contains(&anchor))) else { return Vec::new() };
        let taken = self.taken_with(&analysis.board, cells);
        let Some(way) = analysis.of(x).smallest_join(x, cells[0]) else { return Vec::new() };
        std::iter::once(1).chain(way.into_iter().filter(|c| !taken.contains(c)).map(|c| c as i32)).collect()
    }

    /// A rule the board surely breaks, from what each cell may still be, as `brokenRule`.
    fn broken_rule(&self, b: &Board) -> Option<(i32, Vec<usize>)> {
        let p = &*self.problem;
        for block in &b.blocks {
            if block.anchors.len() > 1 {
                return Some((TWO_ANCHORS, block.cells.clone()));
            }
            if block.anchors.is_empty() && (block.closed || !self.reaches_arrow(b, &block.cells)) {
                return Some((NO_ANCHOR, block.cells.clone()));
            }
        }
        for cells in &p.arrows {
            if most_apart(&cells.iter().map(|&c| b.may(c)).collect::<Vec<bool>>()) < 2 {
                return Some((FEW_BLOCKS, cells.clone()));
            }
        }
        let anchor_of = |k: usize| b.blocks[k].anchors[0];
        for cells in &p.arrows {
            let on: Vec<(usize, usize)> = cells.iter().enumerate().filter(|&(_, &c)| b.square(c)).map(|(i, &c)| (i, b.block_of[c] as usize)).collect();
            if on.is_empty() {
                continue;
            }
            let mut low: Vec<i64> = on.iter().map(|&(_, k)| b.blocks[k].cells.len() as i64).collect();
            let mut high: Vec<i64> =
                on.iter().map(|&(_, k)| if b.blocks[k].closed { b.blocks[k].cells.len() as i64 } else { self.largest(b, &b.blocks[k], anchor_of(k)) as i64 }).collect();
            let tight: Vec<bool> = (0..on.len()).map(|k| k > 0 && cells[on[k - 1].0 + 1..on[k].0].iter().all(|&c| !b.may(c))).collect();
            for _ in 0..2 {
                for k in 1..on.len() {
                    low[k] = low[k].max(low[k - 1] + 1);
                    if tight[k] {
                        high[k] = high[k].min(high[k - 1] + 1);
                    }
                }
                for k in (0..on.len().saturating_sub(1)).rev() {
                    high[k] = high[k].min(high[k + 1] - 1);
                    if tight[k + 1] {
                        low[k] = low[k].max(low[k + 1] - 1);
                    }
                }
            }
            if (0..on.len()).any(|k| low[k] > high[k]) {
                return Some((SIZES, on.iter().flat_map(|&(_, k)| b.blocks[k].cells.iter().copied()).collect()));
            }
            let ways: Vec<Option<Vec<Vec<usize>>>> = on.iter().enumerate().map(|(k, &(_, block))| self.completions(b, &b.blocks[block], low[k], high[k])).collect();
            for k in 0..on.len() {
                if ways[k].as_ref().is_some_and(|w| w.is_empty()) {
                    return Some((SIZES, b.blocks[on[k].1].cells.clone()));
                }
            }
            for k in 1..on.len() {
                if !tight[k] {
                    continue;
                }
                let before = &b.blocks[on[k - 1].1];
                let after = &b.blocks[on[k].1];
                let pair: Vec<usize> = before.cells.iter().chain(&after.cells).copied().collect();
                if before.closed && !self.fits_any(b, &grown_shapes(&p.grid, &before.cells), after, anchor_of(on[k].1)) {
                    return Some((SHAPES, pair));
                }
                if after.closed && !self.fits_any(b, &shrunk_shapes(p, &after.cells), before, anchor_of(on[k - 1].1)) {
                    return Some((SHAPES, pair));
                }
                if let (Some(first), Some(second)) = (&ways[k - 1], &ways[k]) {
                    if !self.evolves(first, second) {
                        return Some((SHAPES, pair));
                    }
                }
            }
        }
        None
    }

    fn reaches_arrow(&self, b: &Board, cells: &[usize]) -> bool {
        let p = &self.problem;
        let mut seen = CellSet::of(self.count(), cells.iter().copied());
        let mut todo = cells.to_vec();
        while let Some(t) = todo.pop() {
            for &m in p.neighbors(t) {
                if seen.contains(m) || !b.may(m) {
                    continue;
                }
                if p.on_arrow(m) {
                    return true;
                }
                seen.insert(m);
                todo.push(m);
            }
        }
        false
    }

    /// How many cells the block may spread over without taking in another arrow cell or a block on one.
    fn largest(&self, b: &Board, block: &Block, anchor: usize) -> usize {
        let p = &self.problem;
        let mut seen = CellSet::of(self.count(), block.cells.iter().copied());
        let mut todo = block.cells.clone();
        while let Some(t) = todo.pop() {
            for &m in p.neighbors(t) {
                if seen.contains(m) || !b.may(m) || (p.on_arrow(m) && m != anchor) {
                    continue;
                }
                if b.square(m) && b.block(m).unwrap().anchors.iter().any(|&a| a != anchor) {
                    continue;
                }
                seen.insert(m);
                todo.push(m);
            }
        }
        seen.len()
    }

    /// The ways the block may be completed with its size between the bounds, each holding no other
    /// arrow cell and leaving no square around it; none when there are too many to try.
    fn completions(&self, b: &Board, block: &Block, least: i64, most: i64) -> Option<Vec<Vec<usize>>> {
        if most > MOST_TRIED_SIZE as i64 {
            return None;
        }
        struct Search<'a> {
            e: &'a Evolmino,
            b: &'a Board,
            anchor: usize,
            least: i64,
            most: i64,
            found: Vec<Vec<usize>>,
            found_keys: HashMap<Vec<usize>, usize>,
            seen: std::collections::HashSet<Vec<usize>>,
            tried: usize,
        }
        impl Search<'_> {
            fn grow(&mut self, cells: Vec<usize>) -> bool {
                let p = &*self.e.problem;
                let b = self.b;
                let mut key = cells.clone();
                key.sort_unstable();
                if self.seen.contains(&key) {
                    return true;
                }
                self.seen.insert(key.clone());
                self.tried += 1;
                if self.tried > MOST_TRIED {
                    return false;
                }
                let mut around: Vec<usize> = Vec::new();
                for &c in &cells {
                    for &m in p.neighbors(c) {
                        if !cells.contains(&m) {
                            push_once(&mut around, m);
                        }
                    }
                }
                if cells.len() as i64 >= self.least && around.iter().all(|&m| !b.square(m)) {
                    match self.found_keys.get(&key) {
                        Some(&at) => self.found[at] = cells.clone(),
                        None => {
                            self.found_keys.insert(key, self.found.len());
                            self.found.push(cells.clone());
                        }
                    }
                }
                if cells.len() as i64 >= self.most {
                    return true;
                }
                for &m in &around {
                    if !b.may(m) || b.square(m) || (p.on_arrow(m) && m != self.anchor) {
                        continue;
                    }
                    // A square next to the cell joins the block with all of its own.
                    let mut added = vec![m];
                    let mut joins_other = false;
                    for &x in p.neighbors(m) {
                        if cells.contains(&x) || !b.square(x) || added.contains(&x) {
                            continue;
                        }
                        let other = b.block(x).unwrap();
                        if other.anchors.iter().any(|&a| a != self.anchor) {
                            joins_other = true;
                        }
                        for &y in &other.cells {
                            push_once(&mut added, y);
                        }
                    }
                    if joins_other || (cells.len() + added.len()) as i64 > self.most {
                        continue;
                    }
                    let mut next = cells.clone();
                    next.extend(added);
                    if !self.grow(next) {
                        return false;
                    }
                }
                true
            }
        }
        let mut search = Search {
            e: self,
            b,
            anchor: block.anchors[0],
            least,
            most,
            found: Vec::new(),
            found_keys: HashMap::new(),
            seen: std::collections::HashSet::new(),
            tried: 0,
        };
        search.grow(block.cells.clone()).then_some(search.found)
    }

    /// Whether some way of the second block is some way of the first moved, with a square added, apart from it.
    fn evolves(&self, first: &[Vec<usize>], second: &[Vec<usize>]) -> bool {
        let grid = &self.problem.grid;
        let mut by_shape: HashMap<Vec<usize>, Vec<&Vec<usize>>> = HashMap::new();
        for cells in first {
            by_shape.entry(shape_key(grid, cells)).or_default().push(cells);
        }
        for cells in second {
            for &y in cells {
                let rest: Vec<usize> = cells.iter().copied().filter(|&c| c != y).collect();
                let Some(candidates) = by_shape.get(&shape_key(grid, &rest)) else { continue };
                let mut near = CellSet::new(self.count());
                for &c in cells {
                    near.insert(c);
                    for &n in self.problem.neighbors(c) {
                        near.insert(n);
                    }
                }
                if candidates.iter().any(|other| other.iter().all(|&c| !near.contains(c))) {
                    return true;
                }
            }
        }
        false
    }

    /// Whether some placement of one of the shapes holds the known block and could be a whole block there.
    fn fits_any(&self, b: &Board, shapes: &[Shape], block: &Block, anchor: usize) -> bool {
        shapes.iter().any(|shape| !self.placements(b, shape, &block.cells, anchor).is_empty())
    }

    /// Where a shape may lie as a whole block holding the arrow cell and the squares known of it,
    /// as `placements`.
    fn placements(&self, b: &Board, shape: &Shape, block: &[usize], anchor: usize) -> Vec<Vec<usize>> {
        let p = &*self.problem;
        let (ar, ac) = p.grid.position(anchor);
        let mut found = Vec::new();
        for &(dr, dc) in shape {
            let mut placed: Vec<usize> = Vec::new();
            for &(r, c) in shape {
                let cell = p.cell_at(ar as i64 - dr + r, ac as i64 - dc + c);
                if cell < 0 || !b.may(cell as usize) || (p.on_arrow(cell as usize) && cell as usize != anchor) {
                    break;
                }
                placed.push(cell as usize);
            }
            if placed.len() < shape.len() {
                continue;
            }
            if !block.iter().all(|c| placed.contains(c)) {
                continue;
            }
            if placed.iter().any(|&c| p.neighbors(c).iter().any(|&m| !placed.contains(&m) && b.square(m))) {
                continue;
            }
            found.push(placed);
        }
        found
    }

    /// A rule the board surely breaks by the blocks an arrow may hold, as `brokenArrow`.
    fn broken_arrow(&self, analysis: &Analysis) -> Option<(i32, Vec<usize>)> {
        for arrow in &analysis.arrows {
            if arrow.possible() {
                continue;
            }
            let cells = &self.problem.arrows[arrow.arrow];
            let placed: Vec<&Rc<Cand>> = arrow.chain.iter().filter(|c| c.placed).collect();
            for block in &placed {
                match arrow.unfit(block) {
                    Some(Unfit::Order { reason, placed: other, .. }) => {
                        return Some((if reason == SIZE { SIZES } else { SHAPES }, block.core.iter().chain(&other.core).copied().collect()));
                    }
                    Some(Unfit::Alone { .. }) => return Some((ALONE, block.core.clone())),
                    None => {}
                }
            }
            if placed.is_empty() {
                return Some((NO_PAIR, cells.clone()));
            }
            let mut all = cells.clone();
            for c in &placed {
                for &x in &c.core {
                    push_once(&mut all, x);
                }
            }
            return Some((CHAIN, all));
        }
        for &k in &analysis.pieces {
            let piece = &analysis.board.blocks[k];
            if !analysis.joins(piece) {
                return Some((NO_FIT, piece.cells.clone()));
            }
        }
        None
    }
}

/// The most cells that may be chosen of a row with none side by side, choosing only those allowed.
fn most_apart(allowed: &[bool]) -> usize {
    let mut count = 0;
    let mut i = 0;
    while i < allowed.len() {
        if allowed[i] {
            count += 1;
            i += 1;
        }
        i += 1;
    }
    count
}

/// The shape of the cells wherever they lie, as a key.
fn shape_key(grid: &Grid, cells: &[usize]) -> Vec<usize> {
    if cells.is_empty() {
        return Vec::new();
    }
    let at: Vec<(usize, usize)> = cells.iter().map(|&c| grid.position(c)).collect();
    let top = at.iter().map(|&(r, _)| r).min().unwrap();
    let left = at.iter().map(|&(_, c)| c).min().unwrap();
    let mut key: Vec<usize> = at.iter().map(|&(r, c)| (r - top) * 64 + (c - left)).collect();
    key.sort_unstable();
    key
}

fn shape_of(grid: &Grid, cells: &[usize]) -> Shape {
    cells.iter().map(|&c| grid.position(c)).map(|(r, c)| (r as i64, c as i64)).collect()
}

/// The shapes of the cells with one cell added beside them.
fn grown_shapes(grid: &Grid, cells: &[usize]) -> Vec<Shape> {
    let shape = shape_of(grid, cells);
    let mut added: Vec<(i64, i64)> = Vec::new();
    for &(r, c) in &shape {
        for (dr, dc) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
            let k = (r + dr, c + dc);
            if !shape.contains(&k) && !added.contains(&k) {
                added.push(k);
            }
        }
    }
    added
        .into_iter()
        .map(|k| {
            let mut s = shape.clone();
            s.push(k);
            s
        })
        .collect()
}

/// The cells in one piece among those given, from the first.
fn connected(p: &Problem, cells: &[usize]) -> bool {
    if cells.is_empty() {
        return true;
    }
    let mut seen = vec![cells[0]];
    let mut todo = vec![cells[0]];
    while let Some(t) = todo.pop() {
        for &m in p.neighbors(t) {
            if cells.contains(&m) && !seen.contains(&m) {
                seen.push(m);
                todo.push(m);
            }
        }
    }
    seen.len() == cells.len()
}

/// The shapes of the cells with one taken away, still in one piece.
fn shrunk_shapes(p: &Problem, cells: &[usize]) -> Vec<Shape> {
    cells
        .iter()
        .filter_map(|&c| {
            let rest: Vec<usize> = cells.iter().copied().filter(|&x| x != c).collect();
            (!rest.is_empty() && connected(p, &rest)).then(|| shape_of(&p.grid, &rest))
        })
        .collect()
}

fn raw(changes: Vec<(usize, u8)>, reasons: &[usize], facts: Vec<Vec<i32>>) -> Raw {
    Raw { changes: changes.into_iter().map(|(c, v)| cell(c, v)).collect(), reasons: reasons.iter().map(|&c| cell(c, 0)).collect(), facts }
}

fn set_all(cells: &[usize], value: u8) -> Vec<(usize, u8)> {
    cells.iter().map(|&c| (c, value)).collect()
}

fn joined(lists: &[&[usize]]) -> Vec<usize> {
    lists.iter().flat_map(|l| l.iter().copied()).collect()
}

fn undecided(s: &State, c: usize) -> bool {
    s.cells[c] == UNKNOWN
}

/// The cells a candidate stands for in a hint: its block when placed, its arrow cell otherwise.
fn cells_of(x: &Cand) -> Vec<usize> {
    if x.placed { x.core.clone() } else { vec![x.cell] }
}

/// A candidate as the facts tell it: whether it is placed, then the cells it stands for.
fn candidate_row(x: &Cand) -> Vec<i32> {
    std::iter::once(x.placed as i32).chain(cells_of(x).into_iter().map(|c| c as i32)).collect()
}

/// The partners an `Alone` tells, two rows each: whether placed, whether after, the reason, the
/// arrow cell, whether it has to be told that it and the block it is told of keep off each other,
/// and the core; then the sizes it may have.
fn partner_rows(others: &[Partner]) -> Vec<Vec<i32>> {
    others
        .iter()
        .flat_map(|o| {
            let c = &o.candidate;
            let head = [c.placed as i32, o.after as i32, o.reason, c.cell as i32, o.keeps_off as i32].into_iter().chain(c.core.iter().map(|&x| x as i32)).collect();
            [head, o.sizes.clone()]
        })
        .collect()
}

/// Facts: the cells of the blocks on arrow cells it reasons from (A).
fn one_anchor(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let b = &look.analysis.board;
    let pr = &*p.problem;
    let anchored: Vec<usize> = (0..b.blocks.len()).filter(|&k| b.blocks[k].anchors.len() == 1).collect();
    let deduction = |reasons: Vec<usize>, cells: Vec<usize>| raw(set_all(&cells, EMPTY), &reasons, vec![ints(&reasons)]);
    let mut found = Vec::new();
    for &k in &anchored {
        let block = &b.blocks[k];
        let cells: Vec<usize> = p.around(&block.cells).into_iter().filter(|&m| undecided(s, m) && pr.on_arrow(m)).collect();
        if !cells.is_empty() {
            found.push(deduction(block.cells.clone(), cells));
        }
    }
    for &k in &anchored {
        let block = &b.blocks[k];
        let mut between: Vec<(usize, Vec<usize>)> = Vec::new();
        for m in p.around(&block.cells) {
            if !undecided(s, m) || pr.on_arrow(m) {
                continue;
            }
            for &n in pr.neighbors(m) {
                let other = b.block_of[n];
                if other <= k as i32 || !anchored.contains(&(other as usize)) {
                    continue;
                }
                match between.iter_mut().find(|(o, _)| *o == other as usize) {
                    Some((_, cells)) => push_once(cells, m),
                    None => between.push((other as usize, vec![m])),
                }
            }
        }
        for (other, cells) in between {
            found.push(deduction(joined(&[&block.cells, &b.blocks[other].cells]), cells));
        }
    }
    found
}

/// Per arrow cell that may be a square, the cells its block may spread over, as `hullsOf`.
fn hulls_of(p: &Evolmino, b: &Board) -> Vec<(usize, CellSet)> {
    let pr = &*p.problem;
    let other_block = |c: usize, anchor: usize| b.block(c).is_some_and(|k| k.anchors.iter().any(|&a| a != anchor));
    let mut hulls = Vec::new();
    for &anchor in pr.arrows.iter().flatten() {
        if !b.may(anchor) || other_block(anchor, anchor) {
            continue;
        }
        let mut hull = CellSet::of(p.count(), [anchor]);
        let mut todo = vec![anchor];
        while let Some(t) = todo.pop() {
            for &m in pr.neighbors(t) {
                if hull.contains(m) || !b.may(m) || (pr.on_arrow(m) && m != anchor) || other_block(m, anchor) {
                    continue;
                }
                if !b.square(m) && pr.neighbors(m).iter().any(|&n| other_block(n, anchor)) {
                    continue;
                }
                hull.insert(m);
                todo.push(m);
            }
        }
        hulls.push((anchor, hull));
    }
    hulls
}

/// Facts: none; the cells decided are those no arrow cell reaches.
fn unreachable(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let pr = &*p.problem;
    let mut reached = vec![false; p.count()];
    for (_, hull) in hulls_of(p, &look.analysis.board) {
        for &c in &hull.list {
            reached[c] = true;
        }
    }
    let mut seen = vec![false; p.count()];
    let mut found = Vec::new();
    for start in 0..p.count() {
        if seen[start] || reached[start] || !undecided(s, start) {
            continue;
        }
        let mut cells = vec![start];
        seen[start] = true;
        let mut k = 0;
        while k < cells.len() {
            for &m in pr.neighbors(cells[k]) {
                if seen[m] || reached[m] || !undecided(s, m) {
                    continue;
                }
                seen[m] = true;
                cells.push(m);
            }
            k += 1;
        }
        found.push(raw(set_all(&cells, EMPTY), &[], vec![]));
    }
    found
}

/// Facts: the block off the arrows (A); the arrow cell it reaches (B, when decided).
fn only_anchor(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let b = &look.analysis.board;
    let pr = &*p.problem;
    let hulls = hulls_of(p, b);
    let mut found = Vec::new();
    for block in &b.blocks {
        if !block.anchors.is_empty() {
            continue;
        }
        let reaching: Vec<&(usize, CellSet)> = hulls.iter().filter(|(_, hull)| hull.contains(block.cells[0])).collect();
        if reaching.len() != 1 {
            continue;
        }
        let (anchor, hull) = (reaching[0].0, &reaching[0].1);
        let joins = |without: usize| {
            let mut seen = CellSet::of(p.count(), block.cells.iter().copied());
            let mut todo = block.cells.clone();
            while let Some(t) = todo.pop() {
                for &m in pr.neighbors(t) {
                    if m == without || seen.contains(m) || !hull.contains(m) {
                        continue;
                    }
                    if m == anchor {
                        return true;
                    }
                    seen.insert(m);
                    todo.push(m);
                }
            }
            false
        };
        let needed: Vec<usize> = hull.list.iter().copied().filter(|&c| undecided(s, c) && (c == anchor || !joins(c))).collect();
        if needed.is_empty() {
            continue;
        }
        let reasons = if undecided(s, anchor) { block.cells.clone() } else { joined(&[&block.cells, &[anchor]]) };
        found.push(raw(set_all(&needed, SQUARE), &reasons, vec![ints(&block.cells), vec![anchor as i32]]));
    }
    found
}

/// Per cell among those given that may be a square, the cells its block would hold at once, and
/// those with the cells beside them, as `squaresAt`.
fn squares_at(p: &Evolmino, b: &Board, cells: &[usize]) -> Vec<(usize, Vec<usize>, CellSet)> {
    let pr = &*p.problem;
    let mut result = Vec::new();
    for &c in cells {
        if !b.may(c) {
            continue;
        }
        let mut joined: Vec<usize> = Vec::new();
        let from: Vec<usize> = if b.square(c) { vec![c] } else { pr.neighbors(c).to_vec() };
        for n in from {
            if b.block_of[n] >= 0 {
                push_once(&mut joined, b.block_of[n] as usize);
            }
        }
        if !b.square(c) && joined.iter().any(|&k| !b.blocks[k].anchors.is_empty()) {
            continue;
        }
        let mut held = vec![c];
        for &k in &joined {
            held.extend_from_slice(&b.blocks[k].cells);
        }
        let mut near = CellSet::new(p.count());
        for &h in &held {
            near.insert(h);
            for &n in pr.neighbors(h) {
                near.insert(n);
            }
        }
        result.push((c, held, near));
    }
    result
}

/// Facts: the arrow (A), whether the cells are told apart only by lying side by side.
fn two_on_arrow(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let b = &look.analysis.board;
    let pr = &*p.problem;
    let mut found = Vec::new();
    for (a, cells) in pr.arrows.iter().enumerate() {
        let open = squares_at(p, b, cells);
        let mut apart: Vec<(usize, usize)> = Vec::new();
        let mut plain = true;
        for i in 0..open.len() {
            for j in i + 1..open.len() {
                if !open[i].1.iter().any(|&c| open[j].2.contains(c)) {
                    apart.push((open[i].0, open[j].0));
                } else if !pr.neighbors(open[i].0).contains(&open[j].0) {
                    plain = false;
                }
            }
        }
        if apart.is_empty() {
            continue;
        }
        let facts = vec![vec![a as i32, plain as i32]];
        let has = |pair: &(usize, usize), c: usize| pair.0 == c || pair.1 == c;
        let needed: Vec<usize> = open.iter().map(|o| o.0).filter(|&c| undecided(s, c) && apart.iter().all(|pair| has(pair, c))).collect();
        if !needed.is_empty() {
            found.push(raw(set_all(&needed, SQUARE), cells, facts.clone()));
        }
        let alone: Vec<usize> = open.iter().map(|o| o.0).filter(|&c| undecided(s, c) && !apart.iter().any(|pair| has(pair, c))).collect();
        if !alone.is_empty() {
            found.push(raw(set_all(&alone, EMPTY), cells, facts));
        }
    }
    found
}

/// Facts: the block off the arrows (A).
fn only_exit(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let b = &look.analysis.board;
    let mut found = Vec::new();
    for block in &b.blocks {
        if !block.anchors.is_empty() {
            continue;
        }
        let exits: Vec<usize> = p.around(&block.cells).into_iter().filter(|&m| undecided(s, m)).collect();
        if exits.len() != 1 {
            continue;
        }
        found.push(raw(set_all(&exits, SQUARE), &block.cells, vec![ints(&block.cells)]));
    }
    found
}

/// Each two blocks one right after the other on an arrow, with the arrow cells between them empty.
fn successive(p: &Evolmino, s: &State, b: &Board) -> Vec<(usize, usize)> {
    let pr = &*p.problem;
    let mut pairs = Vec::new();
    for cells in &pr.arrows {
        let mut last: i32 = -1;
        for &c in cells {
            if s.cells[c] == UNKNOWN {
                last = -1;
            }
            if s.cells[c] != SQUARE && !pr.given[c] {
                continue;
            }
            let k = b.block_of[c];
            if k < 0 || b.blocks[k as usize].anchors.len() != 1 {
                last = -1;
                continue;
            }
            if last >= 0 {
                pairs.push((last as usize, k as usize));
            }
            last = k;
        }
    }
    pairs
}

/// Facts: whether the open block comes after the closed one, how many ways its shape has; the
/// closed block (A); the open block (B).
fn closed_next(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let b = &look.analysis.board;
    let grid = &p.problem.grid;
    let easier = p.decided_by_easier(s, 3);
    let mut found = Vec::new();
    for (before, after) in successive(p, s, b) {
        for (closed, open, forward) in [(before, after, true), (after, before, false)] {
            let (closed, open) = (&b.blocks[closed], &b.blocks[open]);
            if !closed.closed || open.closed {
                continue;
            }
            let shapes = if forward { grown_shapes(grid, &closed.cells) } else { shrunk_shapes(&p.problem, &closed.cells) };
            let mut keys: Vec<Vec<usize>> = Vec::new();
            let mut ways: Vec<Vec<usize>> = Vec::new();
            for shape in &shapes {
                for w in p.placements(b, shape, &open.cells, open.anchors[0]) {
                    let mut key = w.clone();
                    key.sort_unstable();
                    match keys.iter().position(|k| *k == key) {
                        Some(at) => ways[at] = w,
                        None => {
                            keys.push(key);
                            ways.push(w);
                        }
                    }
                }
            }
            if ways.is_empty() || ways.len() > FEW_WAYS {
                continue;
            }
            let in_all: Vec<usize> = ways[0].iter().copied().filter(|&c| undecided(s, c) && ways.iter().all(|w| w.contains(&c))).collect();
            let outside: Vec<usize> = p.around(&open.cells).into_iter().filter(|&m| undecided(s, m) && !ways.iter().any(|w| w.contains(&m)) && !easier[m]).collect();
            if in_all.is_empty() && outside.is_empty() {
                continue;
            }
            let mut changes = set_all(&in_all, SQUARE);
            changes.extend(set_all(&outside, EMPTY));
            found.push(raw(changes, &joined(&[&closed.cells, &open.cells]), vec![vec![forward as i32, ways.len() as i32], ints(&closed.cells), ints(&open.cells)]));
        }
    }
    found
}

/// Each two blocks placed on the arrow, the first before the second, as places in the chain: how
/// many blocks on the second is from the first, and whether no cell between them may hold another.
fn placed_pairs(arrow: &ArrowAnalysis) -> Vec<(usize, usize, usize, bool)> {
    let placed: Vec<usize> = (0..arrow.chain.len()).filter(|&i| arrow.chain[i].placed).collect();
    let mut pairs = Vec::new();
    for p in 0..placed.len() {
        for q in p + 1..placed.len() {
            pairs.push((placed[p], placed[q], q - p, placed[q] - placed[p] == q - p));
        }
    }
    pairs
}

/// The cells of the arrow between two of its cells that hold no square.
fn cells_between(p: &Evolmino, s: &State, a: &Cand, b: &Cand) -> Vec<usize> {
    let (from, to) = (a.position.min(b.position), a.position.max(b.position));
    p.problem.arrows[a.arrow][from + 1..to].iter().copied().filter(|&c| s.cells[c] != SQUARE).collect()
}

/// What two blocks placed on an arrow tell of the size of one of them, by places in the chain.
#[derive(Clone, Copy)]
struct SizeBound {
    block: usize,
    before: usize,
    after: usize,
    gap: usize,
    /// Whether it holds only as no cell between the two may hold a further block.
    exactly: bool,
    value: i64,
}

/// The fewest and the most cells of blocks placed on an arrow, by places in the chain.
type Bounds = (HashMap<usize, SizeBound>, HashMap<usize, SizeBound>);

/// Per block placed on the arrow, the tightest bounds on its size another block placed on it
/// tells, as `sizeBounds`, by places in the chain.
fn size_bounds(arrow: &ArrowAnalysis) -> Option<Bounds> {
    let mut least: HashMap<usize, SizeBound> = HashMap::new();
    let mut most: HashMap<usize, SizeBound> = HashMap::new();
    for (before, after, gap, exact) in placed_pairs(arrow) {
        let (bc, ac) = (&arrow.chain[before], &arrow.chain[after]);
        let (a, b) = (bc.core.len() as i64, ac.core.len() as i64);
        let (room_before, room_after) = (max_of(&bc.sizes), max_of(&ac.sizes));
        let g = gap as i64;
        if room_after < a + g || (exact && room_before + g < b) {
            return None;
        }
        let bound = |block: usize, value: i64, exactly: bool| SizeBound { block, before, after, gap, exactly, value };
        let mut at_least = |block: usize, value: i64, exactly: bool| {
            let better = match least.get(&block) {
                Some(known) => value > known.value || (value == known.value && gap < known.gap),
                None => value > arrow.chain[block].core.len() as i64,
            };
            if better {
                least.insert(block, bound(block, value, exactly));
            }
        };
        at_least(after, a + g, false);
        if exact {
            at_least(before, b - g, true);
        }
        let mut at_most = |block: usize, value: i64, exactly: bool| {
            let better = match most.get(&block) {
                Some(known) => value < known.value || (value == known.value && gap < known.gap),
                None => true,
            };
            if better {
                most.insert(block, bound(block, value, exactly));
            }
        };
        at_most(before, room_after - g, false);
        if exact {
            at_most(after, room_before + g, true);
        }
    }
    Some((least, most))
}

/// Facts: how it is told (0: the later block grown, stopping the earlier one; 1: the later block
/// grown; 2: the earlier block grown; 3: the earlier block stopped; 4: the later block stopped),
/// how many blocks on the later is from the earlier, whether no cell between them may hold
/// another, the size told, how many cells the earlier and the later may spread over, and the
/// largest sizes they may have; the earlier block (A); the later block (B); the arrow cells
/// between them holding no square.
fn sizes(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let mut found = Vec::new();
    for arrow in &look.analysis.arrows {
        let Some((least, most)) = size_bounds(arrow) else { continue };
        let chain = &arrow.chain;
        let deduction = |variant: i32, bound: &SizeBound, changes: Vec<(usize, u8)>| {
            let (before, after) = (&chain[bound.before], &chain[bound.after]);
            let between = cells_between(p, s, before, after);
            let mut reasons = joined(&[&before.core, &after.core]);
            if bound.exactly {
                reasons.extend_from_slice(&between);
            }
            let numbers = vec![
                variant,
                bound.gap as i32,
                bound.exactly as i32,
                bound.value as i32,
                before.hull.len() as i32,
                after.hull.len() as i32,
                max_of(&before.sizes) as i32,
                max_of(&after.sizes) as i32,
            ];
            raw(changes, &reasons, vec![numbers, ints(&before.core), ints(&after.core), ints(&between)])
        };
        let mut merged: Vec<usize> = Vec::new();
        for (i, block) in chain.iter().enumerate() {
            let Some(up) = least.get(&i) else { continue };
            let cells = arrow.needed(block, &block.hull, up.value, &[]);
            if cells.is_empty() {
                continue;
            }
            let before = &chain[up.before];
            let a = before.core.len() as i64;
            if i == up.after {
                let down = most.get(&up.before);
                let closing: Vec<usize> = if down.is_some_and(|d| d.after == up.after && up.gap == 1 && d.value == a) {
                    p.around(&before.core).into_iter().filter(|&m| undecided(s, m) && before.hull.contains(m)).collect()
                } else {
                    Vec::new()
                };
                if !closing.is_empty() {
                    merged.push(up.before);
                    let mut changes = set_all(&cells, SQUARE);
                    changes.extend(set_all(&closing, EMPTY));
                    found.push(deduction(0, up, changes));
                } else {
                    found.push(deduction(1, up, set_all(&cells, SQUARE)));
                }
            } else {
                found.push(deduction(2, up, set_all(&cells, SQUARE)));
            }
        }
        for (i, block) in chain.iter().enumerate() {
            let Some(down) = most.get(&i) else { continue };
            if merged.contains(&i) {
                continue;
            }
            let cells: Vec<usize> =
                p.around(&block.core).into_iter().filter(|&m| undecided(s, m) && block.hull.contains(m) && arrow.grown(block, m) as i64 > down.value).collect();
            if cells.is_empty() {
                continue;
            }
            found.push(deduction(if i == down.before { 3 } else { 4 }, down, set_all(&cells, EMPTY)));
        }
    }
    found
}

/// Facts: how many blocks limit the cells, then for one alone whether it comes first of the two
/// telling its size, how many blocks on the later is from the earlier, the size told, and the
/// largest sizes the later and the earlier may have; the blocks limited (A); for one alone, the
/// other block telling its size (B).
fn out_of_reach(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let analysis = &look.analysis;
    let pr = &*p.problem;
    let mut reaching: Vec<(usize, Vec<Rc<Cand>>)> = Vec::new();
    let mut place = vec![usize::MAX; p.count()];
    for arrow in &analysis.arrows {
        for z in &arrow.chain {
            for &c in &z.hull.list {
                if !undecided(s, c) || pr.on_arrow(c) {
                    continue;
                }
                if place[c] == usize::MAX {
                    place[c] = reaching.len();
                    reaching.push((c, Vec::new()));
                }
                reaching[place[c]].1.push(z.clone());
            }
        }
    }
    let bounds: Vec<Option<Bounds>> = analysis.arrows.iter().map(size_bounds).collect();
    // Per arrow cells reaching the cells, the bounds limiting them, by arrow, and the cells.
    type Group = (Vec<usize>, Vec<(usize, SizeBound)>, Vec<usize>);
    let mut groups: Vec<Group> = Vec::new();
    for (cell, candidates) in &reaching {
        let limits: Vec<Option<(usize, SizeBound)>> = candidates
            .iter()
            .map(|z| {
                let arrow = analysis.of(z);
                let limit = if z.placed { bounds[z.arrow].as_ref().and_then(|(_, most)| most.get(&arrow.index(z)).copied()) } else { None };
                limit.filter(|l| arrow.costs(z)[*cell] > l.value).map(|l| (z.arrow, l))
            })
            .collect();
        if limits.iter().any(|l| l.is_none()) || limits.len() > FEW_WAYS {
            continue;
        }
        let key: Vec<usize> = candidates.iter().map(|z| z.cell).collect();
        match groups.iter_mut().find(|g| g.0 == key) {
            Some(group) => group.2.push(*cell),
            None => groups.push((key, limits.into_iter().map(Option::unwrap).collect(), vec![*cell])),
        }
    }
    let mut found = Vec::new();
    for (_, blocks, cells) in groups {
        let chain = |arrow: usize| &analysis.arrows[arrow].chain;
        let (arrow, only) = blocks[0];
        let (before, after) = (&chain(arrow)[only.before], &chain(arrow)[only.after]);
        let cores: Vec<usize> = blocks.iter().flat_map(|&(a, l)| chain(a)[l.block].core.iter().copied()).collect();
        let other: Vec<usize> = if blocks.len() == 1 { if only.block == only.before { after.core.clone() } else { before.core.clone() } } else { Vec::new() };
        let numbers = vec![blocks.len() as i32, (only.block == only.before) as i32, only.gap as i32, only.value as i32, max_of(&after.sizes) as i32, max_of(&before.sizes) as i32];
        found.push(raw(set_all(&cells, EMPTY), &joined(&[&cores, &other]), vec![numbers, ints(&cores), ints(&other)]));
    }
    found
}

/// The undecided candidates of an arrow no block of which fits the arrow, each with why, when one reason tells it.
fn misfits(s: &State, analysis: &Analysis) -> Vec<(usize, Rc<Cand>, Unfit)> {
    let mut found = Vec::new();
    for arrow in &analysis.arrows {
        for x in &arrow.chain {
            if x.placed || !undecided(s, x.cell) {
                continue;
            }
            if let Some(why) = arrow.unfit(x) {
                found.push((arrow.arrow, x.clone(), why));
            }
        }
    }
    found
}

/// Facts, by how it is told in the first number:
/// - 0, the block placed right beside: whether it comes after, whether only as it keeps off the
///   block of the cell its size does not go with that; the block placed (A); the arrow cells
///   between them holding no square; the core of the block of the cell; the sizes it may have;
///   those the block placed may have, beside it when so.
/// - 1, a block placed further: whether it comes after, the blocks placed between them, the
///   fewest cells of the earlier and the most of the later; whether a cell decided joins squares
///   beside it; the block placed (A).
/// - 2, no block beside it: the arrow, and the side it has to have one on, as a block is placed
///   there, or 0 for either; the core of the block of the cell; the sizes it may have; then per
///   other cell of the arrow that might hold that block, as `partner_rows`.
/// - 3, a block placed too far from it in size: as `ArrowAnalysis::explained_rows` tells it.
fn size_misfit(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let analysis = &look.analysis;
    let found = misfits(s, analysis);
    let mut result = Vec::new();
    for (a, x, why) in &found {
        let Unfit::Order { placed, after, reason: SIZE, next: true, .. } = why else { continue };
        let between = cells_between(p, s, x, placed);
        let Partner { sizes, keeps_off, .. } = analysis.arrows[*a].partner(x, placed, *after, SIZE);
        result.push(raw(
            vec![(x.cell, EMPTY)],
            &joined(&[&placed.core, &between]),
            vec![vec![0, *after as i32, keeps_off as i32], ints(&placed.core), ints(&between), ints(&x.core), size_list(&x.sizes), sizes],
        ));
    }
    // By arrow, block placed, side, blocks between and sizes told: the cells, and the block placed.
    type Group<'a> = ((usize, usize, bool, usize, i64, i64), Vec<&'a Rc<Cand>>, Rc<Cand>);
    let mut groups: Vec<Group> = Vec::new();
    for (a, x, why) in &found {
        let Unfit::Order { placed, after, between, reason: SIZE, next: false } = why else { continue };
        let beside = analysis.arrows[*a].given(placed, x).unwrap();
        let (least, most) = if *after { (min_of(&x.sizes), max_of(&beside.sizes)) } else { (min_of(&beside.sizes), max_of(&x.sizes)) };
        let key = (*a, placed.cell, *after, *between, least, most);
        match groups.iter_mut().find(|g| g.0 == key) {
            Some(group) => group.1.push(x),
            None => groups.push((key, vec![x], placed.clone())),
        }
    }
    for ((_, _, after, between, least, most), xs, placed) in groups {
        let cells: Vec<usize> = xs.iter().map(|x| x.cell).collect();
        let joins = xs.iter().any(|x| x.core.len() > 1);
        result.push(raw(
            set_all(&cells, EMPTY),
            &placed.core,
            vec![vec![1, after as i32, between as i32, least as i32, most as i32, joins as i32], ints(&placed.core)],
        ));
    }
    for (a, x, why) in &found {
        let Unfit::Alone { others } = why else { continue };
        if others.iter().any(|o| o.reason == SHAPE) {
            continue;
        }
        let sized: Vec<&Partner> = others.iter().filter(|o| o.reason == SIZE).collect();
        if sized.is_empty() {
            continue;
        }
        let mut reasons: Vec<usize> = sized.iter().filter(|o| o.candidate.placed).flat_map(|o| o.candidate.core.iter().copied()).collect();
        reasons.extend(sized.iter().filter(|o| !o.candidate.placed).map(|o| o.candidate.cell));
        let mut facts = vec![vec![2, *a as i32, BOTH_SIDES], ints(&x.core), size_list(&x.sizes)];
        facts.extend(partner_rows(others));
        result.push(raw(vec![(x.cell, EMPTY)], &reasons, facts));
    }
    for arrow in &analysis.arrows {
        for x in &arrow.chain {
            if x.placed || !undecided(s, x.cell) {
                continue;
            }
            match arrow.counted(x) {
                Some(Explained::Beside { side, others }) => {
                    let sized = || others.iter().filter(|o| o.reason == SIZE);
                    let mut reasons: Vec<usize> = sized().filter(|o| o.candidate.placed).flat_map(|o| o.candidate.core.iter().copied()).collect();
                    reasons.extend(sized().filter(|o| !o.candidate.placed).map(|o| o.candidate.cell));
                    let mut facts = vec![vec![2, arrow.arrow as i32, side], ints(&x.core), size_list(&x.sizes)];
                    facts.extend(partner_rows(&others));
                    result.push(raw(vec![(x.cell, EMPTY)], &reasons, facts));
                }
                Some(far @ Explained::Far { .. }) => {
                    let Explained::Far { first, second, .. } = &far else { continue };
                    let placed = if first.id == x.id { second } else { first };
                    let reasons = joined(&[&placed.core, &arrow.open_between(first, second)]);
                    let mut facts = vec![vec![3]];
                    facts.extend(arrow.explained_rows(x, &far));
                    result.push(raw(vec![(x.cell, EMPTY)], &reasons, facts));
                }
                _ => {}
            }
        }
    }
    result
}

/// Facts, by how it is told in the first number:
/// - 0, the block placed right beside: whether it comes after; the block placed (A); the arrow
///   cells between them holding no square.
/// - 1, a block placed further: whether it comes after; the block placed (A).
/// - 2, no block beside it: the arrow; the core of the block of the cell; the sizes it may have;
///   then per other cell of the arrow, as `partner_rows`.
fn shape_misfit(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let found = misfits(s, &look.analysis);
    let mut result = Vec::new();
    for (_, x, why) in &found {
        let Unfit::Order { placed, after, reason: SHAPE, next: true, .. } = why else { continue };
        let between = cells_between(p, s, x, placed);
        result.push(raw(vec![(x.cell, EMPTY)], &joined(&[&placed.core, &between]), vec![vec![0, *after as i32], ints(&placed.core), ints(&between)]));
    }
    // By arrow, block placed and side: the cells, and the block placed.
    type Group = ((usize, usize, bool), Vec<usize>, Rc<Cand>);
    let mut groups: Vec<Group> = Vec::new();
    for (a, x, why) in &found {
        let Unfit::Order { placed, after, reason: SHAPE, next: false, .. } = why else { continue };
        let key = (*a, placed.cell, *after);
        match groups.iter_mut().find(|g| g.0 == key) {
            Some(group) => group.1.push(x.cell),
            None => groups.push((key, vec![x.cell], placed.clone())),
        }
    }
    for ((_, _, after), cells, placed) in groups {
        result.push(raw(set_all(&cells, EMPTY), &placed.core, vec![vec![1, after as i32], ints(&placed.core)]));
    }
    for (a, x, why) in &found {
        let Unfit::Alone { others } = why else { continue };
        if !others.iter().any(|o| o.reason == SHAPE) {
            continue;
        }
        let mut reasons: Vec<usize> = others.iter().filter(|o| o.reason == SIZE).flat_map(|o| cells_of(&o.candidate)).collect();
        reasons.extend(others.iter().filter(|o| o.reason == SHAPE).flat_map(|o| cells_of(&o.candidate)));
        let mut facts = vec![vec![2, *a as i32], ints(&x.core), size_list(&x.sizes)];
        facts.extend(partner_rows(others));
        result.push(raw(vec![(x.cell, EMPTY)], &reasons, facts));
    }
    result
}

/// Why a move laying the squares of the earlier of two blocks within the room of the later does
/// not lay the two over each other: two squares of the later lie off what the earlier may hold
/// there, the one that does lies apart from it, so that it is not the square added, or what the
/// two then hold does not make two blocks a square apart, or a cell the earlier then holds lies
/// on or beside a square of the later, which makes one block of the two.
const OFF_TWICE: i32 = 0;
const OFF_APART: i32 = 1;
const OFF_OTHERWISE: i32 = 2;
const OFF_TOUCH: i32 = 3;

/// How a hint tells that two blocks lie over each other by the moves found and no other, by what
/// a player checks most easily:
/// - `PLACED_FIT`: the squares of the earlier lie within the room of the later by those moves alone.
/// - `PLACED_BESIDE`: of the moves laying them so, those alone bring them onto or beside a square
///   of the later, which the earlier reaches by no other however it spreads.
/// - `PLACED_CASES`: the other moves laying them so are few, and each is told why it fails.
/// - `PLACED_BACK`: the squares of the later, less one, lie within the room of the earlier by
///   those moves alone.
/// - `PLACED_BOTH`: the other moves laying the squares of each within the room of the other, less
///   one of the later, are few, and each is told why it fails.
/// - `PLACED_UNTOLD`: none of these.
const PLACED_FIT: i32 = 0;
const PLACED_BESIDE: i32 = 1;
const PLACED_CASES: i32 = 2;
const PLACED_BACK: i32 = 3;
const PLACED_UNTOLD: i32 = 4;
const PLACED_BOTH: i32 = 5;

/// The length of the cells when they lie on end in one row (1) or one column (2), as that and the length, or zeros.
fn straight(grid: &Grid, cells: &[usize]) -> [i32; 2] {
    let at = positions(grid, cells);
    let (rows, columns) = spans(&at);
    let length = cells.len() as i64;
    if length >= 2 && rows == 1 && columns == length {
        [1, length as i32]
    } else if length >= 2 && columns == 1 && rows == length {
        [2, length as i32]
    } else {
        [0, 0]
    }
}

/// The longest run of the cells along a row (1) or a column (2) that tells where they lie in the
/// room, as that and its length, or zeros: the cells have one run that long, and the room holds
/// a run that long in as many places as the cells are known to lie in.
fn pinning_run(grid: &Grid, cells: &[usize], room: &[usize], places: usize) -> [i32; 2] {
    let at = positions(grid, cells);
    let space = positions(grid, room);
    let mut best = [0, 0];
    for (along, along_row) in [(1, true), (2, false)] {
        let (length, starts) = longest_run(&at, along_row);
        if length < 2 || starts.len() != 1 || length as i32 <= best[1] {
            continue;
        }
        let step = if along_row { (0, 1) } else { (1, 0) };
        let held = space.iter().filter(|&&(r, c)| (1..length).all(|k| space.contains(&(r + step.0 * k, c + step.1 * k)))).count();
        if held == places {
            best = [along, length as i32];
        }
    }
    best
}

/// Facts: the earlier block (A); the later block (B); the arrow cells between them; the moves
/// laying them over each other, as rows and columns; how the hint tells that there is no other,
/// as `PLACED_FIT` and the like, with the square of B the moves bring A onto or beside (or -1),
/// the run of squares of A that tells where it lies, as `pinning_run`, whether A may still take
/// cells, for `PLACED_BACK` whether no move but those lays the squares of B so, wherever it lays
/// those of A, and whether the run is all of A;
/// the room the squares are laid in, of A for `PLACED_BACK` and of B otherwise; for
/// `PLACED_CASES` the other moves laying the squares of A within the room of B, and for
/// `PLACED_BOTH` those of them laying the squares of B, less one, within the room of A, each as
/// rows, columns, why it does not lay the two over each other and two cells that tell it (or -1);
/// the cells A may still take; then for each of those moves the cells A moved so may hold.
fn overlay(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let analysis = &look.analysis;
    let b = &analysis.board;
    let pr = &*p.problem;
    let easier = p.decided_by_easier(s, 6);
    let mut found = Vec::new();
    for arrow in &analysis.arrows {
        for (i, j, gap, exact) in placed_pairs(arrow) {
            let (before, after) = (&arrow.chain[i], &arrow.chain[j]);
            if gap > 1 || !exact || b.block(before.cell).unwrap().closed || b.block(after.cell).unwrap().closed {
                continue;
            }
            let Some(ways) = arrow.overlays(before, after) else { continue };
            if ways.is_empty() {
                continue;
            }
            let mut moves: Vec<(i64, i64)> = Vec::new();
            for w in ways.iter() {
                if !moves.contains(&(w.dr, w.dc)) {
                    moves.push((w.dr, w.dc));
                }
            }
            if moves.len() > FEW_WAYS {
                continue;
            }
            let mut changes: Vec<(usize, u8)> = Vec::new();
            let sides = [
                (before, ways.iter().map(|w| w.first_least.clone()).collect::<Vec<_>>(), ways.iter().map(|w| w.first_most.iter().map(|&c| c as i64).collect()).collect::<Vec<_>>()),
                (after, ways.iter().map(|w| w.second_least.clone()).collect(), ways.iter().map(|w| w.second_most.clone()).collect()),
            ];
            for (block, least, most) in sides {
                let sure: Vec<usize> = least[0].iter().copied().filter(|c| least.iter().all(|cells| cells.contains(c))).map(|c| c as usize).collect();
                let mut inside = block.core.clone();
                for &c in &sure {
                    push_once(&mut inside, c);
                }
                let mut beside: Vec<usize> = Vec::new();
                for &c in &inside {
                    for &m in pr.neighbors(c) {
                        push_once(&mut beside, m);
                    }
                }
                beside.retain(|&m| !inside.contains(&m) && block.hull.contains(m) && !most.iter().any(|cells| cells.contains(&(m as i64))));
                changes.extend(set_all(&sure, SQUARE));
                changes.extend(set_all(&beside, EMPTY));
            }
            let mut unique: Vec<(usize, u8)> = Vec::new();
            for (c, v) in changes {
                match unique.iter_mut().find(|u| u.0 == c) {
                    Some(u) => u.1 = v,
                    None => unique.push((c, v)),
                }
            }
            unique.retain(|&(c, _)| undecided(s, c) && !easier[c]);
            if unique.is_empty() {
                continue;
            }
            let between = cells_between(p, s, before, after);
            let flat: Vec<i32> = moves.iter().flat_map(|&(dr, dc)| [dr as i32, dc as i32]).collect();
            let count = arrow.count();
            // What the earlier block may hold once moved: the cells both may take there, in one piece with its squares.
            let reach = |dr: i64, dc: i64| -> CellSet {
                let region: Vec<bool> = (0..count).map(|c| after.hull.contains(c) && before.hull.holds(arrow.moved(c as i64, -dr, -dc))).collect();
                let start = arrow.moved(before.cell as i64, dr, dc) as usize;
                CellSet::of(count, Reached::new(pr, &region, start).at.iter().copied())
            };
            let beside = |set: &CellSet, c: usize| set.contains(c) || pr.neighbors(c).iter().any(|&n| set.contains(n));
            let mut others: Vec<(i64, i64, i32, [i32; 2], CellSet)> = Vec::new();
            for &target in &after.hull.list {
                let (dr, dc) = pr.move_between(before.cell, target);
                if moves.contains(&(dr, dc)) || !before.core.iter().all(|&c| after.hull.holds(arrow.moved(c as i64, dr, dc))) {
                    continue;
                }
                let held = reach(dr, dc);
                let off: Vec<usize> = after.core.iter().copied().filter(|&c| !held.contains(c)).collect();
                // What A surely holds: its squares, and those of B moved back but for the one off it, which is the square added.
                let mut sure = before.core.clone();
                if off.len() == 1 {
                    sure.extend(after.core.iter().filter(|&&c| c != off[0]).map(|&c| arrow.moved(c as i64, -dr, -dc) as usize));
                }
                let copy = CellSet::of(count, before.core.iter().map(|&c| arrow.moved(c as i64, dr, dc) as usize).chain(after.core.iter().copied()));
                let touching = sure.iter().find_map(|&a| if copy.contains(a) { Some([a as i32, -1]) } else { pr.neighbors(a).iter().find(|&&n| copy.contains(n)).map(|&n| [a as i32, n as i32]) });
                let (why, told) = if off.len() > 1 {
                    (OFF_TWICE, [off[0] as i32, off[1] as i32])
                } else if off.len() == 1 && !beside(&held, off[0]) {
                    (OFF_APART, [off[0] as i32, -1])
                } else if let Some(cells) = touching {
                    (OFF_TOUCH, cells)
                } else {
                    (OFF_OTHERWISE, [-1, -1])
                };
                others.push((dr, dc, why, told, held));
            }
            let images = |dr: i64, dc: i64| CellSet::of(count, before.core.iter().map(|&c| arrow.moved(c as i64, dr, dc) as usize));
            let near = after.core.iter().copied().find(|&square| {
                moves.iter().all(|&(dr, dc)| beside(&images(dr, dc), square)) && others.iter().all(|(_, _, _, _, held)| !beside(held, square))
            });
            let lays_back = |dr: i64, dc: i64| after.core.iter().filter(|&&c| !before.hull.holds(arrow.moved(c as i64, -dr, -dc))).count() <= 1;
            // A move laying all the squares of B but one within the room of A lays one of the first two there.
            let mut back: Vec<(i64, i64)> = Vec::new();
            if after.core.len() >= 2 {
                for &square in &after.core[..2] {
                    for &cell in &before.hull.list {
                        let (dr, dc) = pr.move_between(cell, square);
                        if !back.contains(&(dr, dc)) && lays_back(dr, dc) {
                            back.push((dr, dc));
                        }
                    }
                }
            }
            let back_alone = !back.is_empty() && back.iter().all(|m| moves.contains(m));
            let both: Vec<usize> = (0..others.len()).filter(|&k| lays_back(others[k].0, others[k].1)).collect();
            let (placed, plain) = if others.is_empty() {
                (PLACED_FIT, false)
            } else if near.is_some() {
                (PLACED_BESIDE, false)
            } else if others.len() <= FEW_WAYS {
                (PLACED_CASES, false)
            } else if back_alone || (after.core.len() >= 2 && others.iter().all(|&(dr, dc, _, _, _)| !lays_back(dr, dc))) {
                (PLACED_BACK, back_alone)
            } else if both.len() <= FEW_WAYS {
                (PLACED_BOTH, false)
            } else {
                (PLACED_UNTOLD, false)
            };
            let line = straight(&pr.grid, &before.core);
            let [along, length] = if placed == PLACED_FIT && line[0] == 0 { pinning_run(&pr.grid, &before.core, &after.hull.list, moves.len()) } else { line };
            let grows = max_of(&before.sizes) > before.core.len() as i64;
            let told = vec![placed, near.map_or(-1, |c| c as i32), along, length, grows as i32, plain as i32, (line[0] != 0) as i32];
            let room = if placed == PLACED_BACK { ints(&before.hull.list) } else { ints(&after.hull.list) };
            let shown: Vec<usize> = match placed {
                PLACED_CASES => (0..others.len()).collect(),
                PLACED_BOTH => both,
                _ => Vec::new(),
            };
            let cases: Vec<i32> = shown.iter().flat_map(|&k| [others[k].0 as i32, others[k].1 as i32, others[k].2, others[k].3[0], others[k].3[1]]).collect();
            let spread: Vec<usize> = before.hull.list.iter().copied().filter(|c| !before.core.contains(c)).collect();
            let mut facts = vec![ints(&before.core), ints(&after.core), ints(&between), flat, told, room, cases, ints(&spread)];
            facts.extend(shown.iter().map(|&k| ints(&others[k].4.list)));
            found.push(raw(unique, &joined(&[&before.core, &after.core, &between]), facts));
        }
    }
    found
}

/// Facts, by how it is told in the first number:
/// - 0, the cell beside a block placed: the block (A).
/// - 1, an arrow with no block placed: the arrow (A), how many ways it has to choose two cells.
fn partner(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let mut found = Vec::new();
    for arrow in &look.analysis.arrows {
        let chain = &arrow.chain;
        let cells = &p.problem.arrows[arrow.arrow];
        let placed: Vec<&Rc<Cand>> = chain.iter().filter(|c| c.placed).collect();
        let mut decided: Vec<usize> = Vec::new();
        for block in &placed {
            let Some(partners) = arrow.partners(block) else { continue };
            if partners.len() != 1 || partners[0].placed || !undecided(s, partners[0].cell) || decided.contains(&partners[0].cell) {
                continue;
            }
            decided.push(partners[0].cell);
            found.push(raw(vec![(partners[0].cell, SQUARE)], &block.core, vec![vec![0], ints(&block.core)]));
        }
        if !placed.is_empty() {
            continue;
        }
        let mut fitting: Vec<(usize, usize)> = Vec::new();
        let mut told = true;
        'pairs: for i in 0..chain.len() {
            for j in i + 1..chain.len() {
                match arrow.mismatch(&chain[i], &chain[j]) {
                    Err(()) => {
                        told = false;
                        break 'pairs;
                    }
                    Ok(None) => fitting.push((i, j)),
                    Ok(Some(_)) => {}
                }
            }
        }
        if !told || fitting.is_empty() {
            continue;
        }
        let always: Vec<usize> =
            (0..chain.len()).filter(|&k| undecided(s, chain[k].cell) && fitting.iter().all(|&(i, j)| i == k || j == k)).map(|k| chain[k].cell).collect();
        if always.is_empty() {
            continue;
        }
        found.push(raw(set_all(&always, SQUARE), cells, vec![vec![1, arrow.arrow as i32, fitting.len() as i32]]));
    }
    found
}

/// Facts: how it is told (0: the cells to pass; 1: arrow cells beside every one fitting; 2: other
/// arrow cells; 3: cells beside the block; 4: the cells to pass, as the ways around them leave a
/// later block no room; 5: other arrow cells whose block touches the one joined to an arrow cell
/// fitting, whichever way), how many arrow cells fit and how many are ruled out, for 5 followed by
/// what a square there does to each arrow cell fitting, as `NO_SQUARE` and on;
/// the block off the arrows (A); then per arrow cell fitting, and per arrow cell ruled out, as
/// `candidate_row`; then per arrow cell ruled out why it cannot take the block, and for cells
/// beside the block, per arrow cell fitting why it cannot take them with the block, and for cells
/// to pass, why the block cannot be joined around them, as `Refusal::row`.
fn fitting_anchor(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let analysis = &look.analysis;
    let b = &analysis.board;
    let pr = &*p.problem;
    let mut decided = vec![false; p.count()];
    let mut found = Vec::new();
    let same = |x: &Cand, y: &Cand| x.arrow == y.arrow && x.cell == y.cell;
    for &k in &analysis.pieces {
        let piece = &b.blocks[k];
        let first = piece.cells[0];
        let mut fitting: Vec<Rc<Cand>> = Vec::new();
        let mut ruled: Vec<Rc<Cand>> = Vec::new();
        let mut refusals: Vec<Refusal> = Vec::new();
        let mut told = true;
        for x in analysis.reaching(piece) {
            let arrow = analysis.of(&x);
            if arrow.takes(&x, &piece.cells) {
                fitting.push(x);
            } else if let Some(refusal) = arrow.refusal(&x, &piece.cells).filter(|r| r.kind != UNTOLD) {
                ruled.push(x);
                refusals.push(refusal);
            } else {
                told = false;
            }
        }
        if !told || fitting.is_empty() || fitting.len() > FEW_WAYS {
            continue;
        }
        let named = !(fitting.len() == 1 && !fitting[0].placed);
        let mut reasons = piece.cells.clone();
        if named {
            reasons.extend(fitting.iter().flat_map(|x| cells_of(x)));
        }
        reasons.extend(ruled.iter().flat_map(|x| cells_of(x)));
        let deduction = |kind: i32, changes: Vec<(usize, u8)>, growing: &[Refusal]| {
            let mut facts = vec![vec![kind, fitting.len() as i32, ruled.len() as i32], ints(&piece.cells)];
            facts.extend(fitting.iter().map(|x| candidate_row(x)));
            facts.extend(ruled.iter().map(|x| candidate_row(x)));
            facts.extend(refusals.iter().map(|r| r.row()));
            facts.extend(growing.iter().map(|r| r.row()));
            let mut reasons = reasons.clone();
            reasons.extend(refusals.iter().chain(growing).flat_map(|r| r.other.iter().copied()));
            raw(changes, &reasons, facts)
        };
        let needed: Vec<CellSet> = fitting
            .iter()
            .map(|x| {
                let mut cells = CellSet::new(p.count());
                if !x.placed {
                    cells.insert(x.cell);
                }
                for c in analysis.of(x).needed(x, &x.hull, 0, &[first]) {
                    cells.insert(c);
                }
                cells
            })
            .collect();
        let through: Vec<usize> = needed[0].list.iter().copied().filter(|&c| undecided(s, c) && !decided[c] && needed.iter().all(|cells| cells.contains(c))).collect();
        // The only arrow cell left goes without a name as one of those decided, so another block deciding it leaves nothing to tell until it holds a square.
        let nameable = named || through.contains(&fitting[0].cell);
        if !through.is_empty() && nameable && (!ruled.is_empty() || fitting.len() > 1) {
            for &c in &through {
                decided[c] = true;
            }
            found.push(deduction(0, set_all(&through, SQUARE), &[]));
        }
        if let [only] = fitting.as_slice() {
            let arrow = analysis.of(only);
            let joined = arrow.supposing(only, &piece.cells);
            // By the later block with no room for the ways around them: the cells, and that reason.
            let mut passed: Vec<(Vec<usize>, Refusal)> = Vec::new();
            for c in p.around(&joined.core) {
                if !undecided(s, c) || decided[c] || pr.on_arrow(c) || !only.hull.contains(c) {
                    continue;
                }
                let Some(why) = arrow.no_way_fits(only, &joined, Some(c)) else { continue };
                decided[c] = true;
                match passed.iter_mut().find(|(_, known)| known.same(&why)) {
                    Some((cells, _)) => cells.push(c),
                    None => passed.push((vec![c], why)),
                }
            }
            for (cells, why) in passed {
                found.push(deduction(4, set_all(&cells, SQUARE), &[why]));
            }
        }
        if !named {
            continue;
        }
        let blocking: Vec<Rc<Cand>> = analysis
            .arrows
            .iter()
            .flat_map(|a| a.chain.iter())
            .filter(|x| {
                if x.placed || !undecided(s, x.cell) || decided[x.cell] || fitting.iter().any(|z| same(z, x)) || x.core.contains(&first) {
                    return false;
                }
                fitting.iter().all(|z| !analysis.of(z).allows(z, &piece.cells, x))
            })
            .cloned()
            .collect();
        let bar = |z: &Rc<Cand>, x: &Rc<Cand>| {
            let arrow = analysis.of(z);
            if !z.placed && arrow.given(z, x).is_none() {
                NO_SQUARE
            } else if arrow.given(&arrow.supposing(z, &piece.cells), x).is_none() {
                ONE_BLOCK
            } else {
                NO_MATCH
            }
        };
        let mut groups: Vec<(i32, Vec<i32>, Vec<usize>)> = vec![(1, Vec::new(), Vec::new()), (2, Vec::new(), Vec::new())];
        for x in &blocking {
            let bars: Vec<i32> = fitting.iter().map(|z| bar(z, x)).collect();
            if !bars.contains(&ONE_BLOCK) {
                groups[usize::from(bars.contains(&NO_MATCH))].2.push(x.cell);
            } else if let Some((_, _, cells)) = groups.iter_mut().find(|(_, known, _)| *known == bars) {
                cells.push(x.cell);
            } else {
                groups.push((5, bars, vec![x.cell]));
            }
        }
        for (kind, bars, cells) in groups {
            if cells.is_empty() {
                continue;
            }
            for &c in &cells {
                decided[c] = true;
            }
            let mut told = deduction(kind, set_all(&cells, EMPTY), &[]);
            told.facts[0].extend(bars);
            found.push(told);
        }
        // By why each arrow cell fitting cannot take them: the cells beside the block, and those reasons.
        let mut growing: Vec<(Vec<usize>, Vec<Refusal>)> = Vec::new();
        for m in p.around(&piece.cells) {
            if !undecided(s, m) || decided[m] || pr.on_arrow(m) {
                continue;
            }
            let mut blocks: Vec<usize> = Vec::new();
            for &n in pr.neighbors(m) {
                if b.block_of[n] >= 0 {
                    push_once(&mut blocks, b.block_of[n] as usize);
                }
            }
            if blocks.iter().any(|&j| !b.blocks[j].anchors.is_empty()) {
                continue;
            }
            let mut cells: Vec<usize> = blocks.iter().flat_map(|&j| b.blocks[j].cells.iter().copied()).collect();
            cells.push(m);
            let Some(why) = fitting.iter().map(|z| analysis.of(z).refusal(z, &cells)).collect::<Option<Vec<Refusal>>>() else { continue };
            decided[m] = true;
            match growing.iter_mut().find(|(_, known)| known.iter().zip(&why).all(|(x, y)| x.same(y))) {
                Some((cells, _)) => cells.push(m),
                None => growing.push((vec![m], why)),
            }
        }
        for (cells, why) in growing {
            found.push(deduction(3, set_all(&cells, EMPTY), &why));
        }
    }
    found
}

/// Facts: whether the cells all lie beside the block on an arrow that a square there joins, how
/// many arrow cells the block of a square there may spread to; then those, as `candidate_row`, and
/// per such arrow cell why its block cannot take the square, as `Refusal::row`.
fn no_fit(p: &Evolmino, s: &State, look: &Look) -> Vec<Raw> {
    let analysis = &look.analysis;
    let b = &analysis.board;
    let pr = &*p.problem;
    let mut left = p.decided_by_easier(s, TECHNIQUES[NO_FIT_TECHNIQUE].difficulty);
    for d in p.once(s, OVERLAY_TECHNIQUE, overlay).iter() {
        for c in &d.changes {
            left[c.index as usize] = true;
        }
    }
    struct Group {
        reaching: Vec<Rc<Cand>>,
        why: Vec<Refusal>,
        cells: Vec<usize>,
        /// The squares on no arrow that squares on the cells join.
        joined: Vec<usize>,
        beside: bool,
    }
    let mut groups: Vec<Group> = Vec::new();
    for c in 0..p.count() {
        if !undecided(s, c) || pr.on_arrow(c) || left[c] {
            continue;
        }
        let mut cells = vec![c];
        let mut beside = false;
        for &n in pr.neighbors(c) {
            let Some(block) = b.block(n) else { continue };
            if block.anchors.is_empty() {
                for &x in &block.cells {
                    push_once(&mut cells, x);
                }
            } else {
                beside = true;
            }
        }
        let reaching: Vec<Rc<Cand>> = analysis.arrows.iter().flat_map(|a| a.chain.iter().filter(|x| x.hull.contains(c)).cloned()).collect();
        if reaching.is_empty() {
            continue;
        }
        let Some(why) = reaching.iter().map(|x| analysis.of(x).refusal(x, &cells)).collect::<Option<Vec<Refusal>>>() else { continue };
        let same = |g: &Group| {
            g.reaching.len() == reaching.len() && g.reaching.iter().zip(&reaching).all(|(x, y)| x.cell == y.cell) && g.why.iter().zip(&why).all(|(x, y)| x.same(y))
        };
        match groups.iter_mut().find(|g| same(g)) {
            Some(group) => {
                group.cells.push(c);
                group.beside &= beside;
                for &x in &cells[1..] {
                    push_once(&mut group.joined, x);
                }
            }
            None => groups.push(Group { reaching, why, cells: vec![c], joined: cells[1..].to_vec(), beside }),
        }
    }
    groups
        .into_iter()
        .map(|g| {
            let mut reasons: Vec<usize> = g.reaching.iter().flat_map(|x| cells_of(x)).collect();
            reasons.extend(g.joined);
            reasons.extend(g.why.iter().flat_map(|r| r.other.iter().copied()));
            let mut facts = vec![vec![g.beside as i32, g.reaching.len() as i32]];
            facts.extend(g.reaching.iter().map(|x| candidate_row(x)));
            facts.extend(g.why.iter().map(|r| r.row()));
            raw(set_all(&g.cells, EMPTY), &reasons, facts)
        })
        .collect()
}

type Finder = fn(&Evolmino, &State, &Look) -> Vec<Raw>;

/// In the order of `evolminoTechniques`, which is by difficulty.
pub const TECHNIQUE_IDS: [&str; 14] = [
    "evolmino.one-anchor",
    "evolmino.unreachable",
    "evolmino.two-on-arrow",
    "evolmino.only-exit",
    "evolmino.only-anchor",
    "evolmino.sizes",
    "evolmino.closed-next",
    "evolmino.out-of-reach",
    "evolmino.size-misfit",
    "evolmino.shape-misfit",
    "evolmino.partner",
    "evolmino.fitting-anchor",
    "evolmino.overlay",
    "evolmino.no-fit",
];

const FINDERS: [Finder; 14] =
    [one_anchor, unreachable, two_on_arrow, only_exit, only_anchor, sizes, closed_next, out_of_reach, size_misfit, shape_misfit, partner, fitting_anchor, overlay, no_fit];

const OVERLAY_TECHNIQUE: usize = 12;
const NO_FIT_TECHNIQUE: usize = 13;

/// The technique of the place, found once per board.
fn found<const T: usize>(p: &Evolmino, s: &State) -> Vec<Raw> {
    p.once(s, T, FINDERS[T]).iter().map(|r| Raw { changes: r.changes.clone(), reasons: r.reasons.clone(), facts: r.facts.clone() }).collect()
}

const TECHNIQUES: [Technique<Evolmino>; 14] = [
    Technique { difficulty: 1, merges: true, find: found::<0> },
    Technique { difficulty: 2, merges: false, find: found::<1> },
    Technique { difficulty: 2, merges: false, find: found::<2> },
    Technique { difficulty: 2, merges: false, find: found::<3> },
    Technique { difficulty: 3, merges: false, find: found::<4> },
    Technique { difficulty: 3, merges: false, find: found::<5> },
    Technique { difficulty: 3, merges: false, find: found::<6> },
    Technique { difficulty: 4, merges: false, find: found::<7> },
    Technique { difficulty: 4, merges: false, find: found::<8> },
    Technique { difficulty: 5, merges: false, find: found::<9> },
    Technique { difficulty: 5, merges: false, find: found::<10> },
    Technique { difficulty: 5, merges: false, find: found::<11> },
    Technique { difficulty: 6, merges: false, find: found::<12> },
    Technique { difficulty: 6, merges: false, find: found::<13> },
];

impl Puzzle for Evolmino {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(s).is_some()
    }

    /// The cells on arrows first, as the blocks are told by them, then those beside squares.
    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let p = &*self.problem;
        let rank = |c: usize| {
            if p.on_arrow(c) {
                0
            } else if p.neighbors(c).iter().any(|&m| s.cells[m] == SQUARE) {
                1
            } else {
                2
            }
        };
        let mut cells: Vec<usize> = (0..self.count()).filter(|&c| s.cells[c] == UNKNOWN).collect();
        cells.sort_by_key(|&c| (rank(c), c));
        cells.into_iter().map(|index| Candidate { layer: CELLS, index, values: vec![SQUARE, EMPTY] }).collect()
    }
}
