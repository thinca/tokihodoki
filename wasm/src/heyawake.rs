//! Heyawake (へやわけ): the techniques of `src/puzzles/heyawake/techniques.ts`, the rules the board
//! breaks and the candidates to assume. Cells, pairs and walls are found in the same order as there.

use crate::engine::{cell, sort_by_key, Candidate, Puzzle, Raw, State, Technique, CELLS};
use crate::grid::Grid;
use std::cell::OnceCell;

const UNKNOWN: u8 = 0;
const BLACK: u8 = 1;
const WHITE: u8 = 2;

const MAX_PLACEMENTS: usize = 20000;
const NO_CELL: u32 = u32::MAX;
/// Ways to place black cells in a room that a hint goes through one by one.
const MAX_CHECKED_WAYS: usize = 3;
/// Ways to place black cells in a room that a contradiction goes through one by one.
const MAX_CHECKED_PLACEMENTS: usize = 3;
/// Groups larger than this that are not a single line are not searched for their most black cells.
const MAX_SEARCHED_GROUP: usize = 16;

const AROUND: [(i64, i64); 8] = [(-1, -1), (-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1)];

struct Room {
    cells: Vec<usize>,
    /// -1: no clue, -2: "?", otherwise the number of shaded cells.
    clue: i32,
}

/// A row or a column, with whether a room border lies after each of its cells.
struct Line {
    cells: Vec<usize>,
    bordered: Vec<bool>,
}

pub struct Heyawake {
    grid: Grid,
    rooms: Vec<Room>,
    room_of: Vec<usize>,
    border: Vec<bool>,
    lines: Vec<Line>,
    line_of: [Vec<usize>; 2],
    /// The cells along the edges of the board in order around it, where the black cells can be
    /// counted against the pairs of cells side by side: every room has a number, and no cell
    /// lies on two opposite edges. Empty otherwise.
    rim: Vec<usize>,
}

type Pair = (usize, usize);

/// How the pairs of cells side by side are shared out on a board whose black cells are counted:
/// all of them, the white cells of the answer, which joined as one take a pair less than there
/// are of them, and the fewest pairs the black cells hold, with those left to place lying along
/// the edges as far as they can. A black cell holds the pairs at its sides alone, as no two are
/// side by side: 2 in a corner, 3 along an edge, 4 inside.
struct Adjacency {
    all: i32,
    whites: i32,
    held: i32,
}

impl Adjacency {
    /// The most pairs the black cells may hold.
    fn room(&self) -> i32 {
        self.all - (self.whites - 1)
    }
}

/// A way to place black cells that breaks a rule beyond the room: 0 for white cells through three
/// rooms, 1 for white cells cut apart, with where: the white run, or the black cells cutting.
struct Broken {
    kind: i32,
    cells: Vec<usize>,
}

/// Whether the border of the board closes in the white cells each try shuts in, told as 0 for
/// none, 1 for every one and 2 for some.
#[derive(Default)]
struct Border {
    shut: usize,
    reached: usize,
}

impl Border {
    fn add(&mut self, whites: &[usize], reached: bool) {
        if !whites.is_empty() {
            self.shut += 1;
            self.reached += usize::from(reached);
        }
    }

    fn told(&self) -> i32 {
        if self.reached == 0 {
            0
        } else if self.reached == self.shut {
            1
        } else {
            2
        }
    }
}

/// A way to place the rest of the black cells of a room, with the rule it breaks as `Broken` tells
/// it, `LEAVES_ROOM` with the cells of the room around it leaves without a way, or `KEPT`.
struct CheckedWay {
    blacks: Vec<usize>,
    rule: i32,
    cells: Vec<usize>,
}

const KEPT: i32 = -1;
const LEAVES_ROOM: i32 = 2;

/// What a way to place the black cells of a room decides outside it, in the order found.
struct Forced {
    beside: Vec<usize>,
    cutting: Vec<usize>,
    running: Vec<usize>,
}

/// The parts the cells that are not black make, each named by a cell, and the part of all the white
/// cells when they are in one.
struct Reach {
    part: Vec<u32>,
    whites: Option<u32>,
}

struct Blackened {
    cells: Vec<u8>,
    /// The cells it decides, the first black.
    changed: Vec<usize>,
    blacks: Vec<usize>,
    /// The black cell, the white cell it made, and the other cell of the pair made black.
    causes: Vec<(usize, usize, usize)>,
}

fn ints(cells: &[usize]) -> Vec<i32> {
    cells.iter().map(|&c| c as i32).collect()
}

fn raw(changes: Vec<(usize, u8)>, facts: Vec<Vec<i32>>) -> Raw {
    Raw { changes: changes.into_iter().map(|(c, v)| cell(c, v)).collect(), reasons: vec![], facts }
}

fn set_all(cells: &[usize], value: u8) -> Vec<(usize, u8)> {
    cells.iter().map(|&c| (c, value)).collect()
}

fn push_once(list: &mut Vec<usize>, value: usize) {
    if !list.contains(&value) {
        list.push(value);
    }
}

fn binomial(n: usize, k: usize) -> f64 {
    let mut result = 1.0;
    for i in 1..=k {
        result = (result * (n as f64 - k as f64 + i as f64)) / i as f64;
    }
    result
}

fn key(a: usize, b: usize) -> Pair {
    (a.min(b), a.max(b))
}

struct UnionFind(Vec<usize>);

impl UnionFind {
    fn new(n: usize) -> UnionFind {
        UnionFind((0..n).collect())
    }

    fn find(&self, mut x: usize) -> usize {
        while self.0[x] != x {
            x = self.0[x];
        }
        x
    }

    fn compress(&mut self, mut x: usize) -> usize {
        while self.0[x] != x {
            self.0[x] = self.0[self.0[x]];
            x = self.0[x];
        }
        x
    }

    fn join(&mut self, x: usize, y: usize) {
        let (a, b) = (self.compress(x), self.compress(y));
        self.0[a] = b;
    }
}

/// `pairWalls`: the walls of black cells and pairs.
struct Walls<'a> {
    h: &'a Heyawake,
    s: &'a [u8],
    pairs: &'a [Pair],
    pairs_of: Vec<Vec<usize>>,
    sets: UnionFind,
}

impl Walls<'_> {
    /// The wall a cell around `cell` makes there, if any, as -1 for none.
    fn at(&self, cell: usize, at: Option<usize>) -> i64 {
        let n = self.h.grid.cell_count;
        let Some(at) = at else { return self.sets.find(n + self.pairs.len()) as i64 };
        if self.s[at] == BLACK {
            return self.sets.find(at) as i64;
        }
        for &i in &self.pairs_of[at] {
            let (a, b) = self.pairs[i];
            if self.h.king_adjacent(cell, if a == at { b } else { a }) {
                return self.sets.find(n + i) as i64;
            }
        }
        -1
    }
}

impl Heyawake {
    /// `rooms` gives the room of each cell, numbered as the rooms are, and `borders` the edges on
    /// room borders.
    pub fn new(cols: usize, rows: usize, room_of: Vec<i32>, clues: Vec<i32>, borders: Vec<i32>) -> Heyawake {
        let grid = Grid::new(cols, rows);
        let mut rooms: Vec<Room> = clues.iter().map(|&clue| Room { cells: vec![], clue }).collect();
        for (c, &r) in room_of.iter().enumerate() {
            rooms[r as usize].cells.push(c);
        }
        let mut border = vec![false; grid.edge_count];
        for &e in &borders {
            border[e as usize] = true;
        }
        let n = grid.cell_count;
        let mut lines = Vec::new();
        let mut line_of = [vec![0; n], vec![0; n]];
        let mut add = |axis: usize, cells: Vec<usize>, lines: &mut Vec<Line>| {
            let mut bordered = vec![false; cells.len()];
            for (i, &c) in cells.iter().enumerate() {
                line_of[axis][c] = lines.len();
                if i + 1 < cells.len() && border[grid.edge_between(c, cells[i + 1]).unwrap()] {
                    bordered[i] = true;
                }
            }
            lines.push(Line { cells, bordered });
        };
        for r in 0..rows {
            add(0, (0..cols).map(|c| r * cols + c).collect(), &mut lines);
        }
        for c in 0..cols {
            add(1, (0..rows).map(|r| r * cols + c).collect(), &mut lines);
        }
        let mut rim = Vec::new();
        if rows >= 3 && cols >= 3 && clues.iter().all(|&clue| clue >= 0) {
            rim.extend(0..cols);
            rim.extend((1..rows).map(|r| r * cols + cols - 1));
            rim.extend((0..cols - 1).rev().map(|c| (rows - 1) * cols + c));
            rim.extend((1..rows - 1).rev().map(|r| r * cols));
        }
        Heyawake { grid, rooms, room_of: room_of.into_iter().map(|r| r as usize).collect(), border, lines, line_of, rim }
    }

    fn neighbors(&self, c: usize) -> &[usize] {
        &self.grid.cell_neighbors[c]
    }

    fn at(&self, cell: usize, dr: i64, dc: i64) -> Option<usize> {
        let (r, c) = self.grid.position(cell);
        self.grid.cell_at(r as i64 + dr, c as i64 + dc)
    }

    fn on_border(&self, c: usize) -> bool {
        let (r, col) = self.grid.position(c);
        r == 0 || col == 0 || r + 1 == self.grid.rows || col + 1 == self.grid.cols
    }

    /// Whether `b` lies within `reach` cells of `a` along rows, columns and diagonals.
    fn within(&self, a: usize, b: usize, reach: usize) -> bool {
        let (p, q) = (self.grid.position(a), self.grid.position(b));
        p.0.abs_diff(q.0) <= reach && p.1.abs_diff(q.1) <= reach
    }

    fn king_adjacent(&self, a: usize, b: usize) -> bool {
        let (p, q) = (self.grid.position(a), self.grid.position(b));
        a != b && p.0.abs_diff(q.0) <= 1 && p.1.abs_diff(q.1) <= 1
    }

    fn bordered(&self, a: usize, b: usize) -> bool {
        self.border[self.grid.edge_between(a, b).unwrap()]
    }

    fn count_in(s: &[u8], cells: &[usize], value: u8) -> usize {
        cells.iter().filter(|&&c| s[c] == value).count()
    }

    fn unknown_cells(s: &[u8], cells: &[usize]) -> Vec<usize> {
        cells.iter().copied().filter(|&c| s[c] == UNKNOWN).collect()
    }

    fn is_open(&self, s: &[u8], c: usize) -> bool {
        s[c] == UNKNOWN && self.neighbors(c).iter().all(|&n| s[n] != BLACK)
    }

    /// Undecided cells of `cells` that no black cell touches.
    fn open_cells(&self, s: &[u8], cells: &[usize]) -> Vec<usize> {
        cells.iter().copied().filter(|&c| self.is_open(s, c)).collect()
    }

    /// Whether each cell is undecided but settled by the board as it is, as a cell beside a black
    /// cell. A technique comparing ways leaves these out, as they come out the same without it.
    fn settled_alone(&self, s: &[u8]) -> Vec<bool> {
        let mut alone: Vec<bool> = (0..s.len())
            .map(|c| s[c] == UNKNOWN && (!self.is_open(s, c) || [true, false].iter().any(|&horizontal| self.white_run(s, c, horizontal).1 >= 2)))
            .collect();
        for c in self.cutting_cells(s) {
            alone[c] = true;
        }
        alone
    }

    fn need(&self, s: &[u8], room: usize) -> i32 {
        self.rooms[room].clue - Self::count_in(s, &self.rooms[room].cells, BLACK) as i32
    }

    /// The most pairs the black cells left to place spare by lying on open cells of the rim,
    /// `limit` of them at most and no two side by side: a cell holds a pair less for each edge of
    /// the board it lies on.
    fn most_spared(&self, open: &[bool], limit: usize) -> i32 {
        let limit = limit.min(self.rim.len() / 2);
        let spare = |i: usize| 4 - self.neighbors(self.rim[i]).len() as i32;
        let mut most = 0;
        // The rim closes on itself, so its first cell is tried both left out and taken.
        for first in [false, true] {
            if first && !(open[0] && limit > 0) {
                continue;
            }
            // The most spared with k cells taken so far, the last cell left out or taken; -1 for
            // no way.
            let mut out = vec![-1; limit + 1];
            let mut taken = vec![-1; limit + 1];
            if first {
                taken[1] = spare(0);
            } else {
                out[0] = 0;
            }
            for i in 1..self.rim.len() {
                let free = open[i] && !(first && i + 1 == self.rim.len());
                for k in (0..=limit).rev() {
                    let before = out[k].max(taken[k]);
                    taken[k] = if free && k > 0 && out[k - 1] >= 0 { out[k - 1] + spare(i) } else { -1 };
                    out[k] = before;
                }
            }
            most = most.max(*out.iter().chain(&taken).max().unwrap());
        }
        most
    }

    /// `None` where the black cells cannot be counted, or a room holds more than its number.
    fn adjacency(&self, s: &[u8]) -> Option<Adjacency> {
        if self.rim.is_empty() {
            return None;
        }
        let mut left = 0;
        for room in 0..self.rooms.len() {
            let need = self.need(s, room);
            if need < 0 {
                return None;
            }
            left += need;
        }
        let n = self.grid.cell_count;
        let held: usize = (0..n).filter(|&c| s[c] == BLACK).map(|c| self.neighbors(c).len()).sum();
        let open: Vec<bool> = self.rim.iter().map(|&c| self.is_open(s, c)).collect();
        let spared = self.most_spared(&open, left as usize);
        let blacks: i32 = self.rooms.iter().map(|room| room.clue).sum();
        let (rows, cols) = (self.grid.rows as i32, self.grid.cols as i32);
        Some(Adjacency { all: rows * (cols - 1) + cols * (rows - 1), whites: n as i32 - blacks, held: held as i32 + 4 * left - spared })
    }

    /// `whiteRun`: the white cells straight through `cell`, taken as white, and the borders crossed.
    fn white_run(&self, s: &[u8], cell: usize, horizontal: bool) -> (Vec<usize>, usize) {
        let mut cells = vec![cell];
        let mut borders = 0;
        for dir in [-1i64, 1] {
            let mut prev = cell;
            for k in 1.. {
                let next = if horizontal { self.at(cell, 0, dir * k) } else { self.at(cell, dir * k, 0) };
                let Some(next) = next.filter(|&x| s[x] == WHITE) else { break };
                if self.bordered(prev, next) {
                    borders += 1;
                }
                cells.push(next);
                prev = next;
            }
        }
        (cells, borders)
    }

    /// `cuttingCells`, in the order found there.
    fn cutting_cells(&self, s: &[u8]) -> Vec<usize> {
        let n = self.grid.cell_count;
        let total = s.iter().filter(|&&v| v == WHITE).count();
        let Some(start) = s.iter().position(|&v| v == WHITE) else { return vec![] };
        let mut order = vec![-1i64; n];
        let mut low = vec![0i64; n];
        let mut whites_below = vec![0usize; n];
        let mut cuts: Vec<usize> = Vec::new();
        let mut is_cut = vec![false; n];
        let mut time = 0;
        let mut stack: Vec<(usize, usize)> = vec![(start, 0)];
        order[start] = time;
        low[start] = time;
        time += 1;
        whites_below[start] = 1;
        while let Some(&(c, next)) = stack.last() {
            let neighbors = &self.grid.cell_neighbors[c];
            if next < neighbors.len() {
                let m = neighbors[next];
                stack.last_mut().unwrap().1 += 1;
                if s[m] == BLACK {
                    continue;
                }
                if order[m] < 0 {
                    order[m] = time;
                    low[m] = time;
                    time += 1;
                    whites_below[m] = usize::from(s[m] == WHITE);
                    stack.push((m, 0));
                } else {
                    low[c] = low[c].min(order[m]);
                }
                continue;
            }
            stack.pop();
            let Some(&(parent, _)) = stack.last() else { continue };
            low[parent] = low[parent].min(low[c]);
            whites_below[parent] += whites_below[c];
            if low[c] >= order[parent] && s[parent] == UNKNOWN && whites_below[c] > 0 && !is_cut[parent] {
                is_cut[parent] = true;
                cuts.push(parent);
            }
        }
        if whites_below[start] == total { cuts } else { vec![] }
    }

    fn whites_connected(&self, s: &[u8]) -> bool {
        let n = self.grid.cell_count;
        let Some(start) = s.iter().position(|&v| v == WHITE) else { return true };
        let whites = s.iter().filter(|&&v| v == WHITE).count();
        let mut seen = vec![false; n];
        seen[start] = true;
        let mut stack = vec![start];
        let mut reached = 0;
        while let Some(c) = stack.pop() {
            if s[c] == WHITE {
                reached += 1;
            }
            for &m in self.neighbors(c) {
                if seen[m] || s[m] == BLACK {
                    continue;
                }
                seen[m] = true;
                stack.push(m);
            }
        }
        reached == whites
    }

    /// The white cells of the group cut off from the others whose part of the board, its undecided
    /// cells too, is the smallest: the one the black cells close in. None while the whites connect.
    fn shut_group(&self, s: &[u8]) -> Option<Vec<usize>> {
        let groups = self.white_groups(s);
        if groups.len() < 2 {
            return None;
        }
        groups.into_iter().min_by_key(|(whites, size)| (*size, whites.len())).map(|(whites, _)| whites)
    }

    /// White cells in groups joined through cells that are not black, with how many
    /// cells each spans.
    fn white_groups(&self, s: &[u8]) -> Vec<(Vec<usize>, usize)> {
        let n = self.grid.cell_count;
        let mut seen = vec![false; n];
        let mut groups = Vec::new();
        for start in 0..n {
            if seen[start] || s[start] != WHITE {
                continue;
            }
            let mut group = Vec::new();
            let mut size = 0;
            let mut stack = vec![start];
            seen[start] = true;
            while let Some(c) = stack.pop() {
                size += 1;
                if s[c] == WHITE {
                    group.push(c);
                }
                for &m in self.neighbors(c) {
                    if !seen[m] && s[m] != BLACK {
                        seen[m] = true;
                        stack.push(m);
                    }
                }
            }
            groups.push((group, size));
        }
        groups
    }

    /// What each of `tried` black would shut in: [how the border of the board closes them in, as
    /// `Border` tells], the white cells cut off from the rest, and the black cells around them but
    /// `tried`.
    fn shut_in(&self, s: &[u8], tried: &[usize]) -> [Vec<i32>; 3] {
        let (mut whites, mut walls, mut border) = (Vec::new(), Vec::new(), Border::default());
        for &x in tried {
            let mut t = s.to_vec();
            t[x] = BLACK;
            let mut shut = Vec::new();
            let reached = self.cut_off(&t, tried, &mut shut, &mut walls);
            border.add(&shut, reached);
            for c in shut {
                push_once(&mut whites, c);
            }
        }
        [vec![border.told()], ints(&whites), ints(&walls)]
    }

    /// What each of `tried` black would shut in with a cell of `pair` black, the one beside it
    /// left out as it cannot be black with it, as `shut_in` tells; the white cells told are those
    /// shut in whichever cell of the pair is black, or else those shut in by any.
    fn shut_in_with_pair(&self, s: &[u8], tried: &[usize], pair: Pair) -> [Vec<i32>; 3] {
        let (mut shut, mut any, mut walls, mut border) = (None::<Vec<usize>>, Vec::new(), Vec::new(), Border::default());
        for &x in tried {
            for p in [pair.0, pair.1] {
                if self.neighbors(x).contains(&p) {
                    continue;
                }
                let mut t = s.to_vec();
                t[x] = BLACK;
                t[p] = BLACK;
                let mut whites = Vec::new();
                let reached = self.cut_off(&t, tried, &mut whites, &mut walls);
                border.add(&whites, reached);
                for &c in &whites {
                    push_once(&mut any, c);
                }
                shut = Some(match shut {
                    None => whites,
                    Some(before) => before.into_iter().filter(|c| whites.contains(c)).collect(),
                });
            }
        }
        let whites = shut.filter(|w| !w.is_empty()).unwrap_or(any);
        if whites.is_empty() {
            return [vec![0], vec![], vec![]];
        }
        [vec![border.told()], ints(&whites), ints(&walls)]
    }

    /// What white cells cut apart already shut in, as `shut_in` tells.
    fn shut_already(&self, s: &[u8]) -> [Vec<i32>; 3] {
        let (mut whites, mut walls) = (Vec::new(), Vec::new());
        let border = self.cut_off(s, &[], &mut whites, &mut walls);
        [vec![i32::from(border)], ints(&whites), ints(&walls)]
    }

    /// Adds the white cells of the smallest group cut off from the rest and the black cells closing
    /// them in but `skip`, telling whether they reach the border of the board.
    fn cut_off(&self, s: &[u8], skip: &[usize], whites: &mut Vec<usize>, walls: &mut Vec<usize>) -> bool {
        let Some(smallest) = self.shut_group(s) else { return false };
        self.close_in(s, &smallest, skip, whites, walls)
    }

    /// Adds the white cells of the group `smallest` and the black cells closing them in but `skip`,
    /// telling whether they reach the border of the board.
    fn close_in(&self, s: &[u8], smallest: &[usize], skip: &[usize], whites: &mut Vec<usize>, walls: &mut Vec<usize>) -> bool {
        let mut border = false;
        let mut seen = vec![false; self.grid.cell_count];
        let mut around = Vec::new();
        seen[smallest[0]] = true;
        let mut stack = vec![smallest[0]];
        while let Some(c) = stack.pop() {
            border |= self.on_border(c);
            if s[c] == WHITE {
                push_once(whites, c);
            }
            for &m in self.neighbors(c) {
                if s[m] == BLACK {
                    push_once(&mut around, m);
                } else if !seen[m] {
                    seen[m] = true;
                    stack.push(m);
                }
            }
        }
        for m in around {
            if !skip.contains(&m) && self.closes_in(s, &seen, m) {
                push_once(walls, m);
            }
        }
        border
    }

    /// Whether the black cell beside the part `inside` of the board stands between it and the rest,
    /// rather than within it.
    fn closes_in(&self, s: &[u8], inside: &[bool], black: usize) -> bool {
        self.neighbors(black).iter().any(|&n| s[n] != BLACK && !inside[n])
    }

    /// The black cells closing in the smallest group cut off from the rest.
    fn cut_wall(&self, s: &[u8]) -> Option<Vec<usize>> {
        let shut = self.shut_group(s)?;
        let mut walls = Vec::new();
        self.close_in(s, &shut, &[], &mut Vec::new(), &mut walls);
        Some(walls)
    }

    /// `adjacentBlacks`.
    fn adjacent_blacks(&self, s: &[u8]) -> Option<Pair> {
        for c in 0..self.grid.cell_count {
            if s[c] != BLACK {
                continue;
            }
            if let Some(&n) = self.neighbors(c).iter().find(|&&x| x > c && s[x] == BLACK) {
                return Some((c, n));
            }
        }
        None
    }

    /// `longRun`.
    fn long_run(&self, s: &[u8]) -> Option<Vec<usize>> {
        let n = self.grid.cell_count;
        let mut long = [vec![false; n], vec![false; n]];
        for (index, line) in self.lines.iter().enumerate() {
            let along = &mut long[usize::from(index >= self.grid.rows)];
            let mut from = 0;
            while from < line.cells.len() {
                if s[line.cells[from]] != WHITE {
                    from += 1;
                    continue;
                }
                let mut to = from;
                let mut borders = 0;
                while to + 1 < line.cells.len() && s[line.cells[to + 1]] == WHITE {
                    borders += usize::from(line.bordered[to]);
                    to += 1;
                }
                if borders >= 2 {
                    for &c in &line.cells[from..=to] {
                        along[c] = true;
                    }
                }
                from = to + 1;
            }
        }
        let c = (0..n).find(|&c| long[0][c] || long[1][c])?;
        Some(self.white_run(s, c, long[0][c]).0)
    }

    fn with_placement(&self, s: &[u8], room: usize, blacks: &[usize]) -> Vec<u8> {
        let mut placed = s.to_vec();
        for &c in &self.rooms[room].cells {
            if s[c] == UNKNOWN {
                placed[c] = WHITE;
            }
        }
        for &c in blacks {
            placed[c] = BLACK;
        }
        placed
    }

    /// `threeRoomRun`.
    fn three_room_run(&self, s: &[u8], room: usize, blacks: &[usize]) -> Option<Vec<usize>> {
        let placed = self.with_placement(s, room, blacks);
        for &c in &self.rooms[room].cells {
            if s[c] != UNKNOWN || placed[c] != WHITE {
                continue;
            }
            for horizontal in [true, false] {
                let (cells, borders) = self.white_run(&placed, c, horizontal);
                if borders >= 2 {
                    return Some(cells);
                }
            }
        }
        None
    }

    /// `placementWays`.
    fn placement_ways(&self, s: &[u8], room: usize, limit: usize) -> Option<Vec<Vec<usize>>> {
        let cells = self.open_cells(s, &self.rooms[room].cells);
        let need = self.need(s, room);
        if need < 0 || binomial(cells.len(), need as usize) > MAX_PLACEMENTS as f64 {
            return None;
        }
        let mut ways = Vec::new();
        let mut chosen = Vec::new();
        self.walk_ways(&cells, need as usize, limit, 0, &mut chosen, &mut ways);
        (ways.len() <= limit).then_some(ways)
    }

    fn walk_ways(&self, cells: &[usize], need: usize, limit: usize, from: usize, chosen: &mut Vec<usize>, ways: &mut Vec<Vec<usize>>) {
        if ways.len() > limit {
            return;
        }
        if chosen.len() == need {
            ways.push(chosen.clone());
            return;
        }
        let last = cells.len() as i64 - (need - chosen.len()) as i64;
        let mut i = from as i64;
        while i <= last {
            let c = cells[i as usize];
            if !chosen.iter().any(|x| self.neighbors(c).contains(x)) {
                chosen.push(c);
                self.walk_ways(cells, need, limit, i as usize + 1, chosen, ways);
                chosen.pop();
            }
            i += 1;
        }
    }

    /// The one of the rooms `around` that placing `blacks` in the room, its other undecided cells
    /// white, leaves without a way to place the rest of its black cells keeping the rules. A room
    /// with too many ways to go through is taken to have one.
    fn room_left_without_way(&self, s: &[u8], room: usize, blacks: &[usize], around: &[usize]) -> Option<usize> {
        let placed = self.with_placement(s, room, blacks);
        let reach = OnceCell::new();
        around.iter().copied().find(|&r| {
            r != room
                && self.rooms[r].clue > 0
                && self.need(&placed, r) > 0
                && self.placement_ways(&placed, r, MAX_TIED_PLACEMENTS).is_some_and(|all| all.iter().all(|q| self.broken_rule(&placed, &reach, r, q).is_some()))
        })
    }

    /// `brokenRule`.
    fn broken_rule(&self, s: &[u8], reach: &OnceCell<Reach>, room: usize, blacks: &[usize]) -> Option<Broken> {
        if let Some(run) = self.three_room_run(s, room, blacks) {
            return Some(Broken { kind: 0, cells: run });
        }
        if self.keeps_whites(s, reach.get_or_init(|| self.reach(s)), room, blacks) {
            return None;
        }
        self.cut_wall(&self.with_placement(s, room, blacks)).map(|wall| Broken { kind: 1, cells: wall })
    }

    fn reach(&self, s: &[u8]) -> Reach {
        let n = self.grid.cell_count;
        let mut part = vec![NO_CELL; n];
        let mut whites = None;
        let mut apart = false;
        let mut stack = Vec::new();
        for start in 0..n {
            if s[start] == BLACK || part[start] != NO_CELL {
                continue;
            }
            let id = start as u32;
            part[start] = id;
            stack.push(start);
            while let Some(c) = stack.pop() {
                if s[c] == WHITE {
                    apart |= whites.is_some_and(|w| w != id);
                    whites = Some(id);
                }
                for &m in self.neighbors(c) {
                    if s[m] != BLACK && part[m] == NO_CELL {
                        part[m] = id;
                        stack.push(m);
                    }
                }
            }
        }
        Reach { part, whites: if apart { None } else { whites } }
    }

    /// Whether placing `blacks` in the room, its other undecided cells white, surely keeps the white
    /// cells together, as a walk through the board would find, without walking through it: when
    /// they are together now, each new white cell can reach them and around each black cell a walk
    /// can go by its corners instead.
    fn keeps_whites(&self, s: &[u8], reach: &Reach, room: usize, blacks: &[usize]) -> bool {
        let Some(whites) = reach.whites else { return false };
        if self.rooms[room].cells.iter().any(|&c| s[c] == UNKNOWN && !blacks.contains(&c) && reach.part[c] != whites) {
            return false;
        }
        let passable = |c: Option<usize>| c.is_some_and(|c| s[c] != BLACK && !blacks.contains(&c));
        blacks.iter().all(|&b| {
            let ring: Vec<bool> = AROUND.iter().map(|&(dr, dc)| passable(self.at(b, dr, dc))).collect();
            // The sides of the cell, in order around it, each joined to the next through the corner between.
            let mut group = [0, 1, 2, 3];
            for k in 0..4 {
                let (side, next, corner) = (2 * k + 1, (2 * k + 3) % 8, (2 * k + 2) % 8);
                if ring[side] && ring[next] && ring[corner] {
                    let (from, to) = (group[(k + 1) % 4], group[k]);
                    for g in group.iter_mut() {
                        if *g == from {
                            *g = to;
                        }
                    }
                }
            }
            let mut open = (0..4).filter(|&k| ring[2 * k + 1]).map(|k| group[k]);
            let first = open.next();
            open.all(|g| Some(g) == first)
        })
    }

    /// `failedPlacements`, the ways with the rule each breaks.
    fn failed_placements(&self, s: &[u8], reach: &OnceCell<Reach>, room: usize, limit: usize) -> Option<Vec<(Vec<usize>, Broken)>> {
        if self.need(s, room) <= 0 {
            return None;
        }
        let ways = self.placement_ways(s, room, limit)?;
        let mut cases = Vec::new();
        for blacks in ways {
            let broken = self.broken_rule(s, reach, room, &blacks)?;
            cases.push((blacks, broken));
        }
        Some(cases)
    }

    /// The number of `placements`.
    fn placement_count(&self, s: &[u8], room: usize) -> Option<usize> {
        let cells = self.open_cells(s, &self.rooms[room].cells);
        let need = self.need(s, room);
        if need < 0 || need as usize > cells.len() || binomial(cells.len(), need as usize) > MAX_PLACEMENTS as f64 {
            return None;
        }
        let mut chosen = Vec::new();
        let mut count = 0;
        self.walk_placements(s, room, &cells, need as usize, 0, &mut chosen, &mut count);
        Some(count)
    }

    #[allow(clippy::too_many_arguments)]
    fn walk_placements(&self, s: &[u8], room: usize, cells: &[usize], need: usize, from: usize, chosen: &mut Vec<usize>, count: &mut usize) {
        if chosen.len() == need {
            if self.three_room_run(s, room, chosen).is_none() && self.whites_connected(&self.with_placement(s, room, chosen)) {
                *count += 1;
            }
            return;
        }
        let last = cells.len() as i64 - (need - chosen.len()) as i64;
        let mut i = from as i64;
        while i <= last {
            let c = cells[i as usize];
            if !chosen.iter().any(|x| self.neighbors(c).contains(x)) {
                chosen.push(c);
                self.walk_placements(s, room, cells, need, i as usize + 1, chosen, count);
                chosen.pop();
            }
            i += 1;
        }
    }

    /// `adjacentGroups`.
    fn adjacent_groups(&self, cells: &[usize]) -> Vec<Vec<usize>> {
        let mut seen = vec![false; self.grid.cell_count];
        let mut groups = Vec::new();
        for &start in cells {
            if seen[start] {
                continue;
            }
            let mut group = Vec::new();
            let mut stack = vec![start];
            seen[start] = true;
            while let Some(c) = stack.pop() {
                group.push(c);
                for &n in self.neighbors(c) {
                    if cells.contains(&n) && !seen[n] {
                        seen[n] = true;
                        stack.push(n);
                    }
                }
            }
            groups.push(group);
        }
        groups
    }

    /// `pathOrder`.
    fn path_order(&self, group: &[usize]) -> Option<Vec<usize>> {
        let links = |c: usize| -> Vec<usize> { self.neighbors(c).iter().copied().filter(|n| group.contains(n)).collect() };
        if group.iter().any(|&c| links(c).len() > 2) {
            return None;
        }
        let start = if group.len() == 1 { group[0] } else { *group.iter().find(|&&c| links(c).len() == 1)? };
        let mut order = vec![start];
        let mut prev = usize::MAX;
        let mut cur = start;
        while let Some(next) = links(cur).into_iter().find(|&n| n != prev) {
            order.push(next);
            prev = cur;
            cur = next;
        }
        (order.len() == group.len()).then_some(order)
    }

    /// `fullestPlacement`: the most black cells, and the cells black and white in every way to place them.
    fn fullest_placement(&self, group: &[usize]) -> Option<(usize, Vec<usize>, Vec<usize>)> {
        if let Some(line) = self.path_order(group) {
            let most = line.len().div_ceil(2);
            if line.len() % 2 == 0 {
                return Some((most, vec![], vec![]));
            }
            let pick = |parity: usize| -> Vec<usize> { line.iter().enumerate().filter(|(i, _)| i % 2 == parity).map(|(_, &c)| c).collect() };
            return Some((most, pick(0), pick(1)));
        }
        if group.len() > MAX_SEARCHED_GROUP {
            return None;
        }
        let mut most: i64 = -1;
        let mut ways: Vec<Vec<usize>> = Vec::new();
        let mut chosen = Vec::new();
        self.walk_fullest(group, 0, &mut chosen, &mut most, &mut ways);
        Some((
            most as usize,
            group.iter().copied().filter(|c| ways.iter().all(|w| w.contains(c))).collect(),
            group.iter().copied().filter(|c| ways.iter().all(|w| !w.contains(c))).collect(),
        ))
    }

    fn walk_fullest(&self, group: &[usize], from: usize, chosen: &mut Vec<usize>, most: &mut i64, ways: &mut Vec<Vec<usize>>) {
        if ((chosen.len() + group.len() - from) as i64) < *most {
            return;
        }
        if from == group.len() {
            if chosen.len() as i64 > *most {
                *most = chosen.len() as i64;
                ways.clear();
            }
            ways.push(chosen.clone());
            return;
        }
        let c = group[from];
        if !chosen.iter().any(|x| self.neighbors(c).contains(x)) {
            chosen.push(c);
            self.walk_fullest(group, from + 1, chosen, most, ways);
            chosen.pop();
        }
        self.walk_fullest(group, from + 1, chosen, most, ways);
    }

    /// `runPairs`.
    fn run_pairs(&self, s: &[u8]) -> Vec<Pair> {
        let mut partners = [vec![NO_CELL; self.grid.cell_count], vec![NO_CELL; self.grid.cell_count]];
        for line in 0..self.lines.len() {
            self.line_partners(s, line, &mut partners);
        }
        self.pairs_of_partners(s, &partners)
    }

    /// The pairs in the order `runPairs` finds them, from the cell each undecided cell makes a
    /// pair with along each axis, if any.
    fn pairs_of_partners(&self, s: &[u8], partners: &[Vec<u32>; 2]) -> Vec<Pair> {
        let mut pairs = Vec::new();
        for a in 0..self.grid.cell_count {
            if s[a] != UNKNOWN {
                continue;
            }
            for axis in partners {
                if axis[a] != NO_CELL {
                    pairs.push((a, axis[a] as usize));
                }
            }
        }
        pairs
    }

    /// The cells of a row or a column pair with along it, as `runPairs` finds them.
    fn line_partners(&self, s: &[u8], line: usize, partners: &mut [Vec<u32>; 2]) {
        let white = |c: usize| s[c] == WHITE;
        let Line { cells, bordered } = &self.lines[line];
        let axis = &mut partners[usize::from(line >= self.grid.rows)];
        for i in 0..cells.len() {
            let a = cells[i];
            axis[a] = NO_CELL;
            if s[a] != UNKNOWN {
                continue;
            }
            let mut borders = 0;
            let mut k = i;
            while k > 0 && white(cells[k - 1]) {
                borders += usize::from(bordered[k - 1]);
                k -= 1;
            }
            let mut j = i;
            while j + 1 < cells.len() && white(cells[j + 1]) {
                borders += usize::from(bordered[j]);
                j += 1;
            }
            if borders >= 2 || j + 1 >= cells.len() {
                continue;
            }
            let b = cells[j + 1];
            if s[b] != UNKNOWN {
                continue;
            }
            borders += usize::from(bordered[j]);
            j += 1;
            while j + 1 < cells.len() && white(cells[j + 1]) {
                borders += usize::from(bordered[j]);
                j += 1;
            }
            if borders >= 2 {
                axis[a] = b as u32;
            }
        }
    }

    /// `numberPairs`, with the room of each.
    fn number_pairs(&self, s: &[u8]) -> Vec<(Pair, usize)> {
        (0..self.rooms.len()).filter_map(|room| self.number_pair(s, room).map(|p| (p, room))).collect()
    }

    fn number_pair(&self, s: &[u8], room: usize) -> Option<Pair> {
        if self.need(s, room) != 1 {
            return None;
        }
        let open = self.open_cells(s, &self.rooms[room].cells);
        (open.len() == 2).then(|| (open[0], open[1]))
    }

    fn black_pairs(&self, s: &[u8]) -> Vec<Pair> {
        let mut pairs = self.run_pairs(s);
        pairs.extend(self.number_pairs(s).into_iter().map(|(p, _)| p));
        pairs
    }

    fn may_wall(&self, s: &[u8], cell: usize) -> bool {
        self.on_border(cell) || [(-1, -1), (-1, 1), (1, -1), (1, 1)].iter().any(|&(dr, dc)| self.at(cell, dr, dc).is_some_and(|d| s[d] == BLACK))
    }

    /// `eitherOfPair`: the index of each pair with the cells it whitens.
    fn either_of_pair(&self, s: &[u8], pairs: &[Pair]) -> Vec<(usize, Vec<usize>)> {
        let mut shut: Vec<Option<Vec<usize>>> = vec![None; self.grid.cell_count];
        let mut shut_by = |a: usize| -> Vec<usize> {
            if shut[a].is_none() {
                let mut blackened = s.to_vec();
                blackened[a] = BLACK;
                let mut cells: Vec<usize> = self.neighbors(a).iter().copied().filter(|&n| s[n] == UNKNOWN).collect();
                for c in self.cutting_cells(&blackened) {
                    push_once(&mut cells, c);
                }
                shut[a] = Some(cells);
            }
            shut[a].clone().unwrap()
        };
        let alone = OnceCell::new();
        let mut found = Vec::new();
        for (i, &(a, b)) in pairs.iter().enumerate() {
            if !self.may_wall(s, a) || !self.may_wall(s, b) {
                continue;
            }
            let by_b = shut_by(b);
            let mut whites: Vec<usize> = shut_by(a).into_iter().filter(|&x| x != a && x != b && by_b.contains(&x) && !alone.get_or_init(|| self.settled_alone(s))[x]).collect();
            if !whites.is_empty() {
                whites.sort();
                found.push((i, whites));
            }
        }
        found
    }

    /// `whitesSplitWhicheverBlack`.
    fn whites_split(&self, s: &[u8], pairs: &[Pair], near: Option<usize>, avoid: Option<&[usize]>) -> Option<Pair> {
        let g = &self.grid;
        let n = g.cell_count;
        let distance = |c: usize| -> usize {
            let (p, q) = (g.position(c), g.position(near.unwrap()));
            p.0.abs_diff(q.0) + p.1.abs_diff(q.1) + if avoid.is_some_and(|a| a.contains(&c)) { n } else { 0 }
        };
        let closer = |a: usize, b: usize| near.is_some() && distance(a) < distance(b);
        const NONE: u32 = u32::MAX;
        // The pairs of each cell in one, by the slot of the cell, as few cells are in pairs.
        let mut slot = vec![NONE; n];
        let mut pair_cells: Vec<usize> = Vec::new();
        let mut pairs_of: Vec<Vec<u32>> = Vec::new();
        for (i, &(a, b)) in pairs.iter().enumerate() {
            for c in [a, b] {
                if slot[c] == NONE {
                    slot[c] = pair_cells.len() as u32;
                    pair_cells.push(c);
                    pairs_of.push(Vec::with_capacity(2));
                }
                pairs_of[slot[c] as usize].push(i as u32);
            }
        }
        let shares = |x: u32, y: u32| pairs_of[x as usize].iter().any(|i| pairs_of[y as usize].contains(i));
        let mut area = vec![NONE; n];
        let mut dead_end: Vec<bool> = Vec::new();
        let mut stack = Vec::new();
        let mut shared: Vec<u32> = Vec::new();
        for start in 0..n {
            if area[start] != NONE || s[start] == BLACK || slot[start] != NONE {
                continue;
            }
            let id = dead_end.len() as u32;
            let mut touched = false;
            shared.clear();
            area[start] = id;
            stack.push(start);
            while let Some(c) = stack.pop() {
                for &m in &g.cell_neighbors[c] {
                    if s[m] == BLACK || area[m] != NONE {
                        continue;
                    }
                    if slot[m] != NONE {
                        let of = &pairs_of[slot[m] as usize];
                        if touched {
                            shared.retain(|i| of.contains(i));
                        } else {
                            touched = true;
                            shared.extend_from_slice(of);
                        }
                        continue;
                    }
                    area[m] = id;
                    stack.push(m);
                }
            }
            dead_end.push(touched && !shared.is_empty());
        }
        let d = dead_end.len();
        let mut sets = UnionFind::new(d + pair_cells.len());
        for (k, &c) in pair_cells.iter().enumerate() {
            for &m in &g.cell_neighbors[c] {
                if s[m] == BLACK {
                    continue;
                }
                if slot[m] != NONE {
                    if !shares(slot[m], k as u32) {
                        sets.join(d + k, d + slot[m] as usize);
                    }
                } else if !dead_end[area[m] as usize] {
                    sets.join(d + k, area[m] as usize);
                }
            }
        }
        let mut sides: Vec<(usize, usize)> = Vec::new();
        for c in 0..n {
            if s[c] != WHITE || dead_end[area[c] as usize] {
                continue;
            }
            let root = sets.find(area[c] as usize);
            match sides.iter_mut().find(|(r, _)| *r == root) {
                Some(side) => {
                    if closer(c, side.1) {
                        side.1 = c;
                    }
                }
                None => sides.push((root, c)),
            }
            if near.is_none() && sides.len() > 1 {
                break;
            }
        }
        if sides.len() < 2 {
            return None;
        }
        let mut cells: Vec<usize> = sides.into_iter().map(|(_, c)| c).collect();
        cells.sort_by(|&a, &b| {
            if closer(a, b) {
                std::cmp::Ordering::Less
            } else if closer(b, a) {
                std::cmp::Ordering::Greater
            } else {
                a.cmp(&b)
            }
        });
        Some((cells[0], cells[1]))
    }

    /// `neededPairs`.
    fn needed_pairs(&self, s: &[u8], pairs: &[Pair]) -> Vec<Pair> {
        let mut kept = vec![true; pairs.len()];
        self.leave_out(s, pairs, &mut kept, 0, pairs.len());
        pairs.iter().zip(&kept).filter(|(_, &k)| k).map(|(&p, _)| p).collect()
    }

    fn leave_out(&self, s: &[u8], pairs: &[Pair], kept: &mut [bool], from: usize, to: usize) {
        let without: Vec<Pair> = pairs.iter().enumerate().filter(|&(i, _)| kept[i] && (i < from || i >= to)).map(|(_, &p)| p).collect();
        if self.whites_split(s, &without, None, None).is_some() {
            kept[from..to].fill(false);
        } else if to - from > 1 {
            let middle = (from + to) >> 1;
            self.leave_out(s, pairs, kept, middle, to);
            self.leave_out(s, pairs, kept, from, middle);
        }
    }

    /// `alongWall`.
    fn along_wall(&self, pairs: &[Pair], from: Option<usize>) -> Vec<Pair> {
        let g = &self.grid;
        let center = |(a, b): Pair| {
            let (p, q) = (g.position(a), g.position(b));
            ((p.0 + q.0) as f64 / 2.0, (p.1 + q.1) as f64 / 2.0)
        };
        let to_border = |(r, c): (f64, f64)| r.min(c).min((g.rows - 1) as f64 - r).min((g.cols - 1) as f64 - c);
        let apart = |p: (f64, f64), q: (f64, f64)| (p.0 - q.0).abs().max((p.1 - q.1).abs());
        let mut left = pairs.to_vec();
        let mut ordered: Vec<Pair> = Vec::new();
        while !left.is_empty() {
            let distance = |pair: Pair| match ordered.last() {
                Some(&last) => apart(center(pair), center(last)),
                None => match from {
                    None => to_border(center(pair)),
                    Some(f) => {
                        let (r, c) = g.position(f);
                        apart(center(pair), (r as f64, c as f64))
                    }
                },
            };
            let mut best = 0;
            for j in 1..left.len() {
                if distance(left[j]) < distance(left[best]) {
                    best = j;
                }
            }
            ordered.push(left.remove(best));
        }
        ordered
    }

    /// `wallOfPairs`: of the pairs, those along a wall, and two white cells that wall splits apart,
    /// as all the pairs together may split others too.
    fn wall_of_pairs(&self, s: &[u8], pairs: &[Pair], from: Option<usize>, avoid: Option<&[usize]>) -> Option<(Vec<Pair>, Pair)> {
        self.whites_split(s, pairs, None, None)?;
        let needed = self.needed_pairs(s, pairs);
        let split = self.whites_split(s, &needed, from, avoid)?;
        Some((self.along_wall(&needed, from), split))
    }

    /// The pairs, each followed by whether both of its cells white would run through three rooms.
    fn named_pairs(&self, s: &[u8], pairs: &[Pair]) -> Vec<i32> {
        Self::flag_runs(&self.run_pairs(s), pairs)
    }

    fn flag_runs(runs: &[Pair], pairs: &[Pair]) -> Vec<i32> {
        let runs: Vec<Pair> = runs.iter().map(|&(a, b)| key(a, b)).collect();
        pairs.iter().flat_map(|&(a, b)| [a as i32, b as i32, i32::from(runs.contains(&key(a, b)))]).collect()
    }

    fn walls<'a>(&'a self, s: &'a [u8], pairs: &'a [Pair]) -> Walls<'a> {
        let n = self.grid.cell_count;
        let border = n + pairs.len();
        let mut sets = UnionFind::new(border + 1);
        let around = |c: usize| AROUND.iter().filter_map(move |&(dr, dc)| self.at(c, dr, dc));
        let mut pairs_of: Vec<Vec<usize>> = vec![vec![]; n];
        for (i, &(a, b)) in pairs.iter().enumerate() {
            pairs_of[a].push(i);
            pairs_of[b].push(i);
        }
        for c in 0..n {
            if s[c] != BLACK {
                continue;
            }
            if self.on_border(c) {
                sets.join(c, border);
            }
            for m in around(c) {
                if s[m] == BLACK {
                    sets.join(c, m);
                }
            }
        }
        for (i, &(a, b)) in pairs.iter().enumerate() {
            if self.on_border(a) && self.on_border(b) {
                sets.join(n + i, border);
            }
            for m in around(a) {
                if !self.king_adjacent(b, m) {
                    continue;
                }
                if s[m] == BLACK {
                    sets.join(n + i, m);
                }
                for &j in &pairs_of[m] {
                    let (x, y) = pairs[j];
                    if j != i && [x, y].iter().all(|&q| self.king_adjacent(a, q) && self.king_adjacent(b, q)) {
                        sets.join(n + i, n + j);
                    }
                }
            }
        }
        Walls { h: self, s, pairs, pairs_of, sets }
    }

    /// `wallPieces`.
    fn wall_pieces(&self, s: &[u8], partners: &[Vec<usize>], cell: usize) -> usize {
        let mut pieces = 0;
        let mut last = false;
        for i in 0..=AROUND.len() {
            let (dr, dc) = AROUND[i % AROUND.len()];
            let wall = match self.at(cell, dr, dc) {
                None => true,
                Some(m) => s[m] == BLACK || !partners[m].is_empty(),
            };
            if wall && !last && i > 0 {
                pieces += 1;
            }
            last = wall;
        }
        pieces
    }

    /// `closesWall`.
    fn closes_wall(&self, walls: &Walls, blacks: &[usize]) -> bool {
        let ring = |b: usize| -> Vec<i64> {
            AROUND
                .iter()
                .map(|&(dr, dc)| {
                    let m = self.at(b, dr, dc);
                    match m {
                        Some(m) if blacks.contains(&m) => -2 - m as i64,
                        _ => walls.at(b, m),
                    }
                })
                .collect()
        };
        let rings: Vec<Vec<i64>> = blacks.iter().map(|&b| ring(b)).collect();
        for (bi, &b) in blacks.iter().enumerate() {
            let mut parent: Vec<(i64, i64)> = Vec::new();
            let find = |parent: &Vec<(i64, i64)>, mut x: i64| {
                while let Some(&(_, p)) = parent.iter().find(|(k, _)| *k == x) {
                    x = p;
                }
                x
            };
            for (oi, &other) in blacks.iter().enumerate() {
                if oi == bi {
                    continue;
                }
                let me = -2 - other as i64;
                for &w in &rings[oi] {
                    if w == -1 || w == -2 - b as i64 || find(&parent, w) == find(&parent, me) {
                        continue;
                    }
                    let (from, to) = (find(&parent, w), find(&parent, me));
                    parent.push((from, to));
                }
            }
            let walls_around: Vec<i64> = rings[bi].iter().map(|&w| if w == -1 { -1 } else { find(&parent, w) }).collect();
            let Some(start) = walls_around.iter().position(|&w| w == -1) else { continue };
            let mut seen: Vec<i64> = Vec::new();
            let mut piece: Vec<i64> = Vec::new();
            for k in 1..=walls_around.len() {
                let w = walls_around[(start + k) % walls_around.len()];
                if w != -1 {
                    piece.push(w);
                    continue;
                }
                if piece.iter().any(|x| seen.contains(x)) {
                    return true;
                }
                seen.append(&mut piece);
            }
        }
        false
    }

    /// `blackenedWithPairs`.
    fn blackened_with_pairs(&self, s: &[u8], cell: usize, partners: &[Vec<usize>]) -> Option<Blackened> {
        let mut cells = s.to_vec();
        cells[cell] = BLACK;
        let mut blacks = vec![cell];
        let mut changed = vec![cell];
        let mut causes = Vec::new();
        let mut k = 0;
        while k < blacks.len() {
            let by = blacks[k];
            for &n in self.neighbors(by) {
                if cells[n] == BLACK {
                    return None;
                }
                if cells[n] == WHITE {
                    continue;
                }
                cells[n] = WHITE;
                changed.push(n);
                for &other in &partners[n] {
                    if cells[other] == WHITE {
                        return None;
                    }
                    if cells[other] == BLACK {
                        continue;
                    }
                    cells[other] = BLACK;
                    changed.push(other);
                    blacks.push(other);
                    causes.push((by, n, other));
                }
            }
            k += 1;
        }
        Some(Blackened { cells, changed, blacks, causes })
    }

    /// `forcedOutside`.
    fn forced_outside(&self, s: &[u8], room: usize, blacks: &[usize]) -> Forced {
        let g = &self.grid;
        let placed = self.with_placement(s, room, blacks);
        let outside = |c: usize| self.room_of[c] != room && s[c] == UNKNOWN;
        let mut beside = Vec::new();
        for &b in blacks {
            for &n in self.neighbors(b) {
                if outside(n) {
                    push_once(&mut beside, n);
                }
            }
        }
        let cutting: Vec<usize> = self.cutting_cells(&placed).into_iter().filter(|&c| outside(c) && !beside.contains(&c)).collect();
        let mut in_lines = vec![false; g.cell_count];
        let mut lines = Vec::new();
        for &c in &self.rooms[room].cells {
            let (r, col) = g.position(c);
            for x in (0..g.cols).map(|k| r * g.cols + k).chain((0..g.rows).map(|k| k * g.cols + col)) {
                if !in_lines[x] {
                    in_lines[x] = true;
                    lines.push(x);
                }
            }
        }
        let running = lines
            .into_iter()
            .filter(|&c| outside(c) && !beside.contains(&c) && !cutting.contains(&c) && [true, false].iter().any(|&h| self.white_run(&placed, c, h).1 >= 2))
            .collect();
        Forced { beside, cutting, running }
    }

    /// `roomRows`: the cells of a rectangular room as rows.
    fn room_rows(&self, room: usize) -> Option<Vec<Vec<usize>>> {
        let g = &self.grid;
        let cells = &self.rooms[room].cells;
        let positions: Vec<(usize, usize)> = cells.iter().map(|&c| g.position(c)).collect();
        let top = positions.iter().map(|p| p.0).min()?;
        let left = positions.iter().map(|p| p.1).min()?;
        let height = positions.iter().map(|p| p.0).max()? - top + 1;
        let width = positions.iter().map(|p| p.1).max()? - left + 1;
        if height * width != cells.len() {
            return None;
        }
        Some((0..height).map(|r| (0..width).map(|c| (top + r) * g.cols + left + c).collect()).collect())
    }

    /// `beyond`: the cell beyond `cell` seen from its neighbor `from`.
    fn beyond(&self, cell: usize, from: usize) -> Option<usize> {
        let (p, q) = (self.grid.position(cell), self.grid.position(from));
        self.grid.cell_at(2 * p.0 as i64 - q.0 as i64, 2 * p.1 as i64 - q.1 as i64)
    }

    /// Why a cell is worth assuming: the key to sort by, and the numbers its reason is told with:
    /// the decided cells around it, then its room, what the room needs and its placements, -1 when
    /// not counted.
    fn candidate_info(&self, s: &[u8], counts: &mut [Option<Option<usize>>], c: usize) -> (Vec<f64>, Vec<i32>) {
        let room = self.room_of[c];
        let need = self.need(s, room);
        let decided = self.neighbors(c).iter().filter(|&&n| s[n] != UNKNOWN).count();
        if self.rooms[room].clue > 0 && need > 0 {
            let count = *counts[room].get_or_insert_with(|| self.placement_count(s, room));
            let key = count.map_or(f64::INFINITY, |n| n as f64);
            return (vec![0.0, key], vec![decided as i32, room as i32, need, count.map_or(-1, |n| n as i32)]);
        }
        (vec![1.0, -(decided as f64)], vec![decided as i32, -1, 0, -1])
    }

    pub fn info_of(&self, s: &[u8], c: usize) -> Vec<i32> {
        self.candidate_info(s, &mut vec![None; self.rooms.len()], c).1
    }

    /// The rule the board breaks, as `findContradiction` finds it: the rule, then what its message
    /// tells, laid out as `index.ts` reads it.
    pub fn broken_by(&self, s: &[u8]) -> Option<Vec<Vec<i32>>> {
        if let Some(found) = self.broken_simply(s) {
            return Some(found);
        }
        let reach = OnceCell::new();
        for (i, room) in self.rooms.iter().enumerate() {
            if room.clue <= 0 || Self::count_in(s, &room.cells, UNKNOWN) == 0 {
                continue;
            }
            let Some(cases) = self.failed_placements(s, &reach, i, MAX_CHECKED_PLACEMENTS) else { continue };
            // The black cells every way puts break a rule already, which the steps reach by placing
            // them, so the ways would each show the same contradiction.
            if self.common_blacks_break(s, &cases) {
                continue;
            }
            // A cell breaking a rule either way tells it in two cases, where a player would
            // otherwise go through three ways or more.
            if cases.len() > 2 {
                if let Some(facts) = self.breaks_either_way(s, i) {
                    return Some(facts);
                }
            }
            let mut facts = vec![vec![6, i as i32]];
            for (blacks, broken) in cases {
                facts.push(std::iter::once(broken.kind).chain(ints(&blacks)).collect());
                facts.push(ints(&broken.cells));
            }
            return Some(facts);
        }
        None
    }

    /// A cell of the room that cuts the white cells apart as black and leaves white cells through
    /// three rooms as white, laid out as `[8, room, cell], [1], wall, [0], run`.
    fn breaks_either_way(&self, s: &[u8], room: usize) -> Option<Vec<Vec<i32>>> {
        self.open_cells(s, &self.rooms[room].cells).into_iter().find_map(|c| {
            let mut placed = s.to_vec();
            placed[c] = BLACK;
            let wall = self.cut_wall(&placed)?;
            placed[c] = WHITE;
            let run = self.long_run(&placed)?;
            Some(vec![vec![8, room as i32, c as i32], vec![1], ints(&wall), vec![0], ints(&run)])
        })
    }

    fn common_blacks_break(&self, s: &[u8], cases: &[(Vec<usize>, Broken)]) -> bool {
        if cases.len() < 2 {
            return false;
        }
        let common: Vec<usize> = cases[0].0.iter().copied().filter(|c| cases.iter().all(|(blacks, _)| blacks.contains(c))).collect();
        if common.is_empty() {
            return false;
        }
        let mut placed = s.to_vec();
        for &c in &common {
            placed[c] = BLACK;
        }
        self.broken_simply(&placed).is_some()
    }

    /// The rules `broken_by` tells a broken one of by the board alone, before trying the ways of a room.
    fn broken_simply(&self, s: &[u8]) -> Option<Vec<Vec<i32>>> {
        if let Some((a, b)) = self.adjacent_blacks(s) {
            return Some(vec![vec![0, a as i32, b as i32]]);
        }
        for (i, room) in self.rooms.iter().enumerate() {
            if room.clue < 0 {
                continue;
            }
            let blacks = Self::count_in(s, &room.cells, BLACK) as i32;
            let unknown = Self::count_in(s, &room.cells, UNKNOWN) as i32;
            if blacks > room.clue {
                return Some(vec![vec![1, i as i32]]);
            }
            if blacks + unknown < room.clue {
                return Some(vec![vec![2, i as i32]]);
            }
        }
        if let Some(run) = self.long_run(s) {
            return Some(vec![vec![3], ints(&run)]);
        }
        if let Some(shut) = self.shut_group(s) {
            return Some(vec![vec![4], ints(&shut)]);
        }
        if let Some((pairs, (a, b))) = self.wall_of_pairs(s, &self.black_pairs(s), None, None) {
            return Some(vec![vec![5], self.named_pairs(s, &pairs), vec![a as i32, b as i32]]);
        }
        if let Some(count) = self.adjacency(s).filter(|count| count.held > count.room()) {
            return Some(vec![vec![9, count.all, count.whites, count.held]]);
        }
        if s.iter().all(|&v| v == WHITE) {
            return Some(vec![vec![7]]);
        }
        None
    }
}

/// facts: [[room]]
fn zero(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue != 0 {
            continue;
        }
        let unknown = Heyawake::unknown_cells(s, &room.cells);
        if unknown.is_empty() {
            continue;
        }
        found.push(raw(set_all(&unknown, WHITE), vec![vec![i as i32]]));
    }
    found
}

/// facts: [[black cell]]
fn adjacent(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for c in 0..h.grid.cell_count {
        if s[c] != BLACK {
            continue;
        }
        let unknown = Heyawake::unknown_cells(s, h.neighbors(c));
        if unknown.is_empty() {
            continue;
        }
        found.push(Raw {
            changes: unknown.iter().map(|&n| cell(n, WHITE)).collect(),
            reasons: vec![cell(c, 0)],
            facts: vec![vec![c as i32]],
        });
    }
    found
}

/// facts: [[the one undecided cell]]
fn last_black(_h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    if s.contains(&BLACK) {
        return vec![];
    }
    let mut unknown = (0..s.len()).filter(|&c| s[c] == UNKNOWN);
    match (unknown.next(), unknown.next()) {
        (Some(c), None) => vec![raw(vec![(c, BLACK)], vec![vec![c as i32]])],
        _ => vec![],
    }
}

/// facts: [[room]]
fn room_full(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue < 0 {
            continue;
        }
        let unknown = Heyawake::unknown_cells(s, &room.cells);
        if unknown.is_empty() || Heyawake::count_in(s, &room.cells, BLACK) as i32 != room.clue {
            continue;
        }
        found.push(raw(set_all(&unknown, WHITE), vec![vec![i as i32]]));
    }
    found
}

/// facts: [[room, black cells in it]]
fn room_needs_all(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue <= 0 {
            continue;
        }
        let unknown = Heyawake::unknown_cells(s, &room.cells);
        let blacks = Heyawake::count_in(s, &room.cells, BLACK);
        if unknown.is_empty() || (blacks + unknown.len()) as i32 != room.clue {
            continue;
        }
        found.push(raw(set_all(&unknown, BLACK), vec![vec![i as i32, blacks as i32]]));
    }
    found
}

/// `fixedPlacement`: changes making `blacks` black and `whites` white, unless a decided cell disagrees.
fn fixed_placement(s: &[u8], blacks: &[usize], whites: &[usize]) -> Option<Vec<(usize, u8)>> {
    let wanted: Vec<(usize, u8)> = blacks.iter().map(|&c| (c, BLACK)).chain(whites.iter().map(|&c| (c, WHITE))).collect();
    if wanted.iter().any(|&(c, v)| s[c] != UNKNOWN && s[c] != v) {
        return None;
    }
    Some(wanted.into_iter().filter(|&(c, _)| s[c] == UNKNOWN).collect())
}

fn transpose(rows: &[Vec<usize>]) -> Vec<Vec<usize>> {
    (0..rows[0].len()).map(|c| rows.iter().map(|row| row[c]).collect()).collect()
}

/// facts: [[room]]
fn stepping_stones(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue <= 0 || room.cells.len() as i32 != 2 * room.clue - 1 {
            continue;
        }
        let Some(rows) = h.room_rows(i) else { continue };
        if rows.len() != 1 && rows[0].len() != 1 {
            continue;
        }
        let line: Vec<usize> = rows.concat();
        let pick = |parity: usize| -> Vec<usize> { line.iter().enumerate().filter(|(k, _)| k % 2 == parity).map(|(_, &c)| c).collect() };
        let Some(changes) = fixed_placement(s, &pick(0), &pick(1)) else { continue };
        if changes.is_empty() {
            continue;
        }
        found.push(raw(changes, vec![vec![i as i32]]));
    }
    found
}

/// facts: [[1 if horizontal], the white cells of the run]; the cells a run rules out come in one with
/// those a part of it rules out, as both stop the same white cells
fn three_rooms(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found: Vec<(Vec<usize>, bool, Vec<usize>, Vec<usize>)> = Vec::new();
    let within = |part: &[usize], whole: &[usize]| part.iter().all(|x| whole.binary_search(x).is_ok());
    for c in 0..h.grid.cell_count {
        if s[c] != UNKNOWN {
            continue;
        }
        for horizontal in [true, false] {
            let (cells, borders) = h.white_run(s, c, horizontal);
            if borders < 2 {
                continue;
            }
            let others: Vec<usize> = cells.into_iter().filter(|&x| x != c).collect();
            let mut run = others.clone();
            run.sort_unstable();
            let mut entry = (vec![c], horizontal, run, others);
            let mut i = 0;
            while i < found.len() {
                let (_, along, cells, _) = &found[i];
                if *along != horizontal || !(within(cells, &entry.2) || within(&entry.2, cells)) {
                    i += 1;
                    continue;
                }
                let mut met = found.remove(i);
                if met.2.len() < entry.2.len() {
                    std::mem::swap(&mut met.2, &mut entry.2);
                    std::mem::swap(&mut met.3, &mut entry.3);
                }
                met.0.extend(entry.0);
                entry = met;
                i = 0;
            }
            entry.0.sort_unstable();
            let at = found.iter().position(|(ends, ..)| ends[0] > entry.0[0]).unwrap_or(found.len());
            found.insert(at, entry);
            break;
        }
    }
    found
        .into_iter()
        .map(|(ends, horizontal, _, others)| raw(set_all(&ends, BLACK), vec![vec![i32::from(horizontal)], ints(&others)]))
        .collect()
}

/// facts: [[room, need], the cells left for black cells, the most each part takes]
fn divided_room(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    'rooms: for (i, room) in h.rooms.iter().enumerate() {
        if room.clue <= 0 {
            continue;
        }
        let need = h.need(s, i);
        if need <= 0 {
            continue;
        }
        let open = h.open_cells(s, &room.cells);
        let mut parts = Vec::new();
        let mut most = 0;
        for group in h.adjacent_groups(&open) {
            let Some(fullest) = h.fullest_placement(&group) else { continue 'rooms };
            most += fullest.0;
            parts.push(fullest);
        }
        if most as i32 != need {
            continue;
        }
        let blacks: Vec<usize> = parts.iter().flat_map(|p| p.1.iter().copied()).collect();
        let whites: Vec<usize> = parts.iter().flat_map(|p| p.2.iter().copied()).collect();
        if blacks.is_empty() && whites.is_empty() {
            continue;
        }
        let mut changes = set_all(&blacks, BLACK);
        changes.extend(set_all(&whites, WHITE));
        let counts = parts.iter().map(|p| p.0 as i32).collect();
        found.push(raw(changes, vec![vec![i as i32, need], ints(&open), counts]));
    }
    found
}

/// facts: [[room]]
fn corner_2x2(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue != 2 || room.cells.len() != 4 {
            continue;
        }
        let Some(rows) = h.room_rows(i) else { continue };
        if rows.len() != 2 {
            continue;
        }
        let (a, b, c, d) = (rows[0][0], rows[0][1], rows[1][0], rows[1][1]);
        for (corner, opposite, others) in [(a, d, [b, c]), (d, a, [b, c]), (b, c, [a, d]), (c, b, [a, d])] {
            if h.neighbors(corner).len() != 2 {
                continue;
            }
            if let Some(changes) = fixed_placement(s, &[corner, opposite], &others).filter(|c| !c.is_empty()) {
                found.push(raw(changes, vec![vec![i as i32]]));
            }
            break;
        }
    }
    found
}

/// facts: [[room]]
fn edge_2x3(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue != 3 || room.cells.len() != 6 {
            continue;
        }
        let Some(rows) = h.room_rows(i) else { continue };
        let rows = if rows.len() == 2 { rows } else { transpose(&rows) };
        if rows[0].len() != 3 {
            continue;
        }
        let (first, second) = (&rows[0], &rows[1]);
        for (outer, inner) in [(first, second), (second, first)] {
            if h.beyond(outer[0], inner[0]).is_some() {
                continue;
            }
            if let Some(changes) = fixed_placement(s, &[outer[1], inner[0], inner[2]], &[outer[0], outer[2], inner[1]]).filter(|c| !c.is_empty()) {
                found.push(raw(changes, vec![vec![i as i32]]));
            }
            break;
        }
    }
    found
}

/// facts: [[room]]
fn white_cross(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue != 4 || room.cells.len() != 9 {
            continue;
        }
        let Some(rows) = h.room_rows(i) else { continue };
        if rows.len() != 3 {
            continue;
        }
        let corners = [rows[0][0], rows[0][2], rows[2][0], rows[2][2]];
        if !corners.iter().any(|&c| h.neighbors(c).len() == 2) {
            continue;
        }
        let others: Vec<usize> = room.cells.iter().copied().filter(|c| !corners.contains(c)).collect();
        let Some(changes) = fixed_placement(s, &corners, &others) else { continue };
        if changes.is_empty() {
            continue;
        }
        found.push(raw(changes, vec![vec![i as i32]]));
    }
    found
}

/// facts: [[room]], then for each way to place its black cells that the board allows and that
/// breaks no rule beyond the room, its black cells and what the cells it does not touch would
/// shut in if black (`shut_in`)
fn beside_foot(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let reach = OnceCell::new();
    let alone = OnceCell::new();
    let settled_alone = |c: usize| alone.get_or_init(|| h.settled_alone(s))[c];
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue < 2 || room.cells.len() as i32 != 2 * room.clue {
            continue;
        }
        let Some(rows) = h.room_rows(i) else { continue };
        let across = if rows[0].len() == 2 { rows } else { transpose(&rows) };
        if across[0].len() != 2 {
            continue;
        }
        let ways: Vec<Vec<usize>> = (0..2).map(|k| across.iter().enumerate().map(|(r, row)| row[(r + k) % 2]).collect()).collect();
        let ways: Vec<&Vec<usize>> = ways
            .iter()
            .filter(|w| fixed_placement(s, w, &[]).is_some() && room.cells.iter().all(|c| w.contains(c) || s[*c] != BLACK) && h.broken_rule(s, &reach, i, w).is_none())
            .collect();
        // With one way left, the cells beside follow from that way by the rules alone, which simpler techniques tell.
        if ways.len() < 2 {
            continue;
        }
        // Beside each row but the far end, a black cell would touch the black cell of the row in
        // one way, and in the other shut in its white cell between the black cells above and
        // below, or the border.
        let last = across.len() - 1;
        for from_last in [false, true] {
            let mut ordered = across.clone();
            if from_last {
                ordered.reverse();
            }
            if h.beyond(ordered[0][0], ordered[1][0]).is_some() {
                continue;
            }
            let free = |c: &usize| !settled_alone(*c);
            let mut beside: Vec<usize> = ordered[..last].iter().flat_map(|row| [h.beyond(row[0], row[1]), h.beyond(row[1], row[0])]).flatten().filter(free).collect();
            // Beside the far end, a black cell shuts in a white cell only where the board around
            // does, as along the border, so each way is tried.
            let far = &ordered[last];
            for c in [h.beyond(far[0], far[1]), h.beyond(far[1], far[0])].into_iter().flatten() {
                let breaks = |way: &Vec<usize>| {
                    let mut tried = s.to_vec();
                    for &x in &room.cells {
                        tried[x] = if way.contains(&x) { BLACK } else { WHITE };
                    }
                    if h.neighbors(c).iter().any(|&m| tried[m] == BLACK) {
                        return true;
                    }
                    tried[c] = BLACK;
                    !h.whites_connected(&tried)
                };
                if s[c] == UNKNOWN && free(&c) && ways.iter().all(|w| breaks(w)) {
                    beside.push(c);
                }
            }
            let Some(changes) = fixed_placement(s, &[], &beside) else { continue };
            if changes.is_empty() {
                continue;
            }
            let mut facts = vec![vec![i as i32]];
            for w in &ways {
                let cuts: Vec<usize> = changes.iter().map(|&(c, _)| c).filter(|&c| h.neighbors(c).iter().all(|n| !w.contains(n))).collect();
                facts.push(ints(w));
                facts.extend(h.shut_in(&h.with_placement(s, i, w), &cuts));
            }
            found.push(raw(changes, facts));
        }
    }
    found
}

/// facts: [[cell], ...what the cell black would shut in, as `shut_in` tells]
fn connectivity(h: &Heyawake, s: &State) -> Vec<Raw> {
    let mut cuts = h.cutting_cells(&s.cells);
    cuts.sort();
    cuts.into_iter()
        .map(|c| {
            let [border, whites, walls] = h.shut_in(&s.cells, &[c]);
            raw(vec![(c, WHITE)], vec![vec![c as i32], border, whites, walls])
        })
        .collect()
}

/// facts: [[room, black cells in it], the cells left for black cells, those a black cell may take,
/// the white cells outside the room the runs go through]
fn one_theorem(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        let blacks = Heyawake::count_in(s, &room.cells, BLACK) as i32;
        if room.clue - blacks != 1 {
            continue;
        }
        let unknown = Heyawake::unknown_cells(s, &room.cells);
        let candidates = h.open_cells(s, &room.cells);
        if candidates.len() < 2 {
            continue;
        }
        let runs: Vec<Option<Vec<usize>>> = candidates.iter().map(|&c| h.three_room_run(s, i, &[c])).collect();
        let allowed: Vec<usize> = candidates.iter().zip(&runs).filter(|(_, r)| r.is_none()).map(|(&c, _)| c).collect();
        if allowed.is_empty() || allowed.len() == candidates.len() {
            continue;
        }
        let mut outside = Vec::new();
        for run in runs.iter().flatten() {
            for &c in run {
                if !room.cells.contains(&c) {
                    push_once(&mut outside, c);
                }
            }
        }
        let mut changes = if allowed.len() == 1 { set_all(&allowed, BLACK) } else { vec![] };
        changes.extend(unknown.iter().filter(|c| !allowed.contains(c)).map(|&c| (c, WHITE)));
        found.push(raw(changes, vec![vec![i as i32, blacks], ints(&candidates), ints(&allowed), ints(&outside)]));
    }
    found
}

/// A cell outside a room that would run white through three rooms with cells of the room, unless
/// one of those is black: the cell, those cells of the room, and the white cells of the run.
struct Pushed {
    cell: usize,
    inside: Vec<usize>,
    whites: Vec<usize>,
}

impl Heyawake {
    /// The cells the room pushes, in the order of the lines: where a stretch of a line across two
    /// borders has no black cell and, but for one cell outside the room, only white cells and
    /// undecided cells of the room that may still be black.
    fn pushed(&self, s: &[u8], room: usize) -> Vec<Pushed> {
        let mut found: Vec<Pushed> = Vec::new();
        for line in &self.lines {
            let borders: Vec<usize> = (0..line.cells.len()).filter(|&i| line.bordered[i]).collect();
            for k in 1..borders.len() {
                let stretch = &line.cells[borders[k - 1]..=borders[k] + 1];
                if stretch.iter().any(|&c| s[c] == BLACK) {
                    continue;
                }
                let undecided = Self::unknown_cells(s, stretch);
                let (inside, outside): (Vec<usize>, Vec<usize>) = undecided.iter().partition(|&&c| self.room_of[c] == room);
                if outside.len() != 1 || inside.is_empty() || self.open_cells(s, &undecided).len() != undecided.len() {
                    continue;
                }
                let whites = stretch.iter().copied().filter(|&c| s[c] == WHITE).collect();
                found.push(Pushed { cell: outside[0], inside, whites });
            }
        }
        found
    }
}

/// facts: [[kind, room, the two cells one of which is black, whether one of them has no white cell
/// in line, as the room lies on both sides of it], the cells of the room in line with
/// either, the white cells in line with them], then by kind: 0 for the rest of the room of the two
/// cells, which takes one more black cell, []; 1 for the cells beside both, []; 2 for a third cell
/// the room pushes, black as the two are side by side, [the cell], the cells of the room in line
/// with it and the white cells in line with it; 3 for cells that would cut the white cells apart
/// whichever of the two is black, what they would shut in, as `shut_in_with_pair` tells. A room
/// that takes one more black cell has it in line with one of the two cells at most, so that the
/// other is black, as it would run white through three rooms.
fn joint_one(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    let mut seen: Vec<Pair> = Vec::new();
    for (j, room) in h.rooms.iter().enumerate() {
        if room.clue < 0 || h.need(s, j) != 1 {
            continue;
        }
        let pushed = h.pushed(s, j);
        let apart = |a: &Pushed, b: &Pushed| a.cell != b.cell && a.inside.iter().all(|c| !b.inside.contains(c));
        for (i, a) in pushed.iter().enumerate() {
            for b in &pushed[i + 1..] {
                if !apart(a, b) || seen.contains(&key(a.cell, b.cell)) {
                    continue;
                }
                seen.push(key(a.cell, b.cell));
                let (x, y) = (a.cell, b.cell);
                let mut whites = a.whites.clone();
                for &c in &b.whites {
                    push_once(&mut whites, c);
                }
                let bare = a.whites.is_empty() || b.whites.is_empty();
                let head = |kind: i32| vec![vec![kind, j as i32, x as i32, y as i32, bare as i32], ints(&[a.inside.clone(), b.inside.clone()].concat()), ints(&whites)];
                let r = h.room_of[x];
                if r == h.room_of[y] && h.rooms[r].clue >= 0 && h.need(s, r) == 1 {
                    let others: Vec<usize> = h.rooms[r].cells.iter().copied().filter(|&c| s[c] == UNKNOWN && c != x && c != y).collect();
                    if !others.is_empty() {
                        let mut facts = head(0);
                        facts.push(vec![]);
                        found.push(raw(set_all(&others, WHITE), facts));
                    }
                }
                let beside: Vec<usize> = h.neighbors(x).iter().copied().filter(|&z| s[z] == UNKNOWN && h.neighbors(y).contains(&z)).collect();
                if !beside.is_empty() {
                    let mut facts = head(1);
                    facts.push(vec![]);
                    found.push(raw(set_all(&beside, WHITE), facts));
                }
                let cutting: Vec<usize> = h.either_of_pair(s, &[(x, y)]).into_iter().flat_map(|(_, cells)| cells).filter(|c| !beside.contains(c)).collect();
                if !cutting.is_empty() {
                    let mut facts = head(3);
                    facts.extend(h.shut_in_with_pair(s, &cutting, (x, y)));
                    found.push(raw(set_all(&cutting, WHITE), facts));
                }
                if h.neighbors(x).contains(&y) {
                    for c in pushed.iter().filter(|c| apart(a, c) && apart(b, c)) {
                        let mut facts = head(2);
                        facts.extend([vec![c.cell as i32], ints(&c.inside), ints(&c.whites)]);
                        found.push(raw(vec![(c.cell, BLACK)], facts));
                    }
                }
            }
        }
    }
    found
}

/// facts, by the first number:
/// - [0, room, ways], then each way: within the room alone, shown one by one;
/// - [1, room, value tried, black cells left], the cells: cells whose other value leaves no way;
/// - [2, room, ways, ways left], then for each way breaking a rule beyond the room, [rule, ...its
///   black cells] and the cells where (`Broken`);
/// - [3, room], the cells, [rule, ...black cells] and the cells where: cells whose black leaves the
///   room one way only, which breaks a rule beyond it.
fn room_placement(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let reach = OnceCell::new();
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue <= 0 {
            continue;
        }
        let unknown = Heyawake::unknown_cells(s, &room.cells);
        if unknown.is_empty() {
            continue;
        }
        let Some(ways) = h.placement_ways(s, i, MAX_PLACEMENTS) else { continue };
        if ways.is_empty() {
            continue;
        }
        let decided = |valid: &[&Vec<usize>]| -> (Vec<usize>, Vec<usize>) {
            (
                unknown.iter().copied().filter(|c| valid.iter().all(|w| w.contains(c))).collect(),
                unknown.iter().copied().filter(|c| valid.iter().all(|w| !w.contains(c))).collect(),
            )
        };
        // A few ways are shown one by one; with more, a cell is decided only where the other value
        // leaves no way at all within the room, which shows at once.
        let all: Vec<&Vec<usize>> = ways.iter().collect();
        let (blacks, whites) = decided(&all);
        let within = blacks.len() + whites.len();
        if ways.len() > MAX_CHECKED_WAYS {
            // The cells that leave no way with the same value tried come in one, as trying any of them shows the same.
            for (value, cells) in [(WHITE, &blacks), (BLACK, &whites)] {
                let mut failing = Vec::new();
                let mut need = 0;
                for &c in cells {
                    if value == BLACK && h.neighbors(c).iter().any(|&n| s[n] == BLACK) {
                        continue;
                    }
                    let mut tried = s.to_vec();
                    tried[c] = value;
                    if !h.placement_ways(&tried, i, 0).is_some_and(|w| w.is_empty()) {
                        continue;
                    }
                    need = h.need(&tried, i);
                    failing.push(c);
                }
                if failing.is_empty() {
                    continue;
                }
                let opposite = if value == BLACK { WHITE } else { BLACK };
                let mut facts = vec![vec![1, i as i32, value as i32, need]];
                facts.push(ints(&failing));
                found.push(raw(failing.iter().map(|&c| (c, opposite)).collect(), facts));
            }
            // A black cell leaving the room one way only, which breaks a rule beyond it, is white,
            // and so is every other cell that way is the only one of, as black there leads to the same.
            let mut alone: Vec<(&Vec<usize>, Vec<usize>)> = Vec::new();
            for &c in &unknown {
                let mut with = ways.iter().filter(|w| w.contains(&c));
                let (Some(way), None) = (with.next(), with.next()) else { continue };
                if way.len() < 2 {
                    continue;
                }
                match alone.iter_mut().find(|(w, _)| *w == way) {
                    Some((_, cells)) => cells.push(c),
                    None => alone.push((way, vec![c])),
                }
            }
            for (way, cells) in alone {
                let Some(broken) = h.broken_rule(s, &reach, i, way) else { continue };
                let facts = vec![vec![3, i as i32], ints(&cells), std::iter::once(broken.kind).chain(ints(way)).collect(), ints(&broken.cells)];
                found.push(raw(set_all(&cells, WHITE), facts));
            }
            continue;
        }
        // Ruling out every way by rules beyond the room takes checking them one by one, so only a few.
        let broken: Vec<Option<Broken>> = ways.iter().map(|w| h.broken_rule(s, &reach, i, w)).collect();
        let valid: Vec<&Vec<usize>> = ways.iter().zip(&broken).filter(|(_, b)| b.is_none()).map(|(w, _)| w).collect();
        let (left_blacks, left_whites) = if valid.is_empty() { (vec![], vec![]) } else { decided(&valid) };
        // Comparing the ways left decides at once what the room alone would leave to the next hint.
        if left_blacks.len() + left_whites.len() <= within {
            if within > 0 {
                let mut changes = set_all(&blacks, BLACK);
                changes.extend(set_all(&whites, WHITE));
                let mut facts = vec![vec![0, i as i32, ways.len() as i32]];
                facts.extend(ways.iter().map(|w| ints(w)));
                found.push(raw(changes, facts));
            }
            continue;
        }
        let mut changes = set_all(&left_blacks, BLACK);
        changes.extend(set_all(&left_whites, WHITE));
        let mut facts = vec![vec![2, i as i32, ways.len() as i32, valid.len() as i32]];
        for (w, b) in ways.iter().zip(&broken) {
            if let Some(b) = b {
                facts.push(std::iter::once(b.kind).chain(ints(w)).collect());
                facts.push(ints(&b.cells));
            }
        }
        found.push(raw(changes, facts));
    }
    found
}

/// facts: [[room, ways, cells whitened, cells shaded, ways breaking a rule]], then for each way: [whether a whitened
/// cell is beside a black cell, whether one would cut the white cells apart, ...its black cells]
/// and what those cutting the white cells apart would shut in, as `shut_in` tells
fn either_way(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let reach = OnceCell::new();
    let alone = OnceCell::new();
    let settled_alone = |c: usize| alone.get_or_init(|| h.settled_alone(s))[c];
    let mut found = Vec::new();
    for (i, room) in h.rooms.iter().enumerate() {
        if room.clue <= 0 || h.need(s, i) <= 0 {
            continue;
        }
        let Some(ways) = h.placement_ways(s, i, MAX_CHECKED_WAYS) else { continue };
        let valid: Vec<&Vec<usize>> = ways.iter().filter(|w| h.broken_rule(s, &reach, i, w).is_none()).collect();
        if valid.len() < 2 {
            continue;
        }
        let forced: Vec<Forced> = valid.iter().map(|w| h.forced_outside(s, i, w)).collect();
        let white_in = |f: &Forced, c: usize| f.beside.contains(&c) || f.cutting.contains(&c);
        let mut candidates = Vec::new();
        for f in &forced {
            for &c in f.beside.iter().chain(&f.cutting).chain(&f.running) {
                if !settled_alone(c) {
                    push_once(&mut candidates, c);
                }
            }
        }
        let whites: Vec<usize> = candidates.iter().copied().filter(|&c| forced.iter().all(|f| white_in(f, c))).collect();
        let blacks: Vec<usize> = candidates.iter().copied().filter(|&c| forced.iter().all(|f| f.running.contains(&c))).collect();
        if whites.is_empty() && blacks.is_empty() {
            continue;
        }
        let mut facts = vec![vec![i as i32, valid.len() as i32, whites.len() as i32, blacks.len() as i32, (ways.len() - valid.len()) as i32]];
        for (w, f) in valid.iter().zip(&forced) {
            let beside = whites.iter().any(|c| f.beside.contains(c));
            let cutting = whites.iter().any(|c| f.cutting.contains(c));
            facts.push([i32::from(beside), i32::from(cutting)].into_iter().chain(ints(w)).collect());
            let cuts: Vec<usize> = whites.iter().copied().filter(|c| f.cutting.contains(c)).collect();
            facts.extend(h.shut_in(&h.with_placement(s, i, w), &cuts));
        }
        let mut changes = set_all(&blacks, BLACK);
        changes.extend(set_all(&whites, WHITE));
        found.push(raw(changes, facts));
    }
    found
}

/// facts: [the pair], then what the cells whitened would shut in, as `shut_in_with_pair` tells
fn crossing_corridor(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let pairs = h.run_pairs(s);
    h.either_of_pair(s, &pairs)
        .into_iter()
        .map(|(i, whites)| {
            let mut facts = vec![vec![pairs[i].0 as i32, pairs[i].1 as i32]];
            facts.extend(h.shut_in_with_pair(s, &whites, pairs[i]));
            raw(set_all(&whites, WHITE), facts)
        })
        .collect()
}

/// facts: [[room], the pair], then what the cells whitened would shut in, as `shut_in_with_pair` tells
fn number_either_way(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let rooms = h.number_pairs(s);
    let pairs: Vec<Pair> = rooms.iter().map(|r| r.0).collect();
    h.either_of_pair(s, &pairs)
        .into_iter()
        .map(|(i, whites)| {
            let mut facts = vec![vec![rooms[i].1 as i32], vec![pairs[i].0 as i32, pairs[i].1 as i32]];
            facts.extend(h.shut_in_with_pair(s, &whites, pairs[i]));
            raw(set_all(&whites, WHITE), facts)
        })
        .collect()
}

/// Ways to place the rest of the black cells of a room that `two_ways` checks against the rules, at most.
const MAX_TIED_PLACEMENTS: usize = 200;

/// What a link between two cells follows from, as bits of `two_ways` facts.
const BY_ADJACENT: i32 = 1;
const BY_RUN: i32 = 2;
const BY_NUMBER: i32 = 4;
const BY_ROOM_WAYS: i32 = 8;

/// The literals of `cell` black and white, the white one being the black one with the last bit set.
fn black_of(cell: usize) -> usize {
    2 * cell
}

/// Implications between cells black or white, from clauses of two literals each.
struct Implications {
    next: Vec<Vec<(usize, i32)>>,
}

impl Implications {
    fn either(&mut self, a: usize, b: usize, by: i32) {
        self.next[a ^ 1].push((b, by));
        self.next[b ^ 1].push((a, by));
    }

    /// The strongly connected component of each literal, numbered in reverse topological order.
    fn components(&self) -> Vec<usize> {
        let n = self.next.len();
        let mut index = vec![usize::MAX; n];
        let mut low = vec![0; n];
        let mut component = vec![usize::MAX; n];
        let mut stack = Vec::new();
        let mut counter = 0;
        let mut count = 0;
        for root in 0..n {
            if index[root] != usize::MAX {
                continue;
            }
            // Iterative Tarjan, as the chains of implications can be longer than the call stack allows.
            let mut work = vec![(root, 0)];
            index[root] = counter;
            low[root] = counter;
            counter += 1;
            stack.push(root);
            while let Some(&mut (v, ref mut i)) = work.last_mut() {
                if let Some(&(w, _)) = self.next[v].get(*i) {
                    *i += 1;
                    if index[w] == usize::MAX {
                        index[w] = counter;
                        low[w] = counter;
                        counter += 1;
                        stack.push(w);
                        work.push((w, 0));
                    } else if component[w] == usize::MAX {
                        low[v] = low[v].min(index[w]);
                    }
                    continue;
                }
                work.pop();
                if let Some(&(u, _)) = work.last() {
                    low[u] = low[u].min(low[v]);
                }
                if low[v] == index[v] {
                    while let Some(w) = stack.pop() {
                        component[w] = count;
                        if w == v {
                            break;
                        }
                    }
                    count += 1;
                }
            }
        }
        component
    }
}

/// facts: [[what the links follow from, as `BY_` bits, 0], the cells black in one way, those black
/// in the other, then for each way [whether a cell decided would touch a black cell, whether it
/// would cut the white cells apart] and what those cutting them apart would shut in, as `shut_in`
/// tells], or [[the bits, 1, 0, 0, whether a placement left a room around without a way], the cells
/// black in each way, then for each way [the rooms whose placements decide a cell not beside a black
/// cell], for each [room, placements] and for each placement [what it breaks, as `CheckedWay` tells,
/// ...its black cells] and the cells where] for the cells of their rooms that the black cells left
/// to place there decide the same in either way, when the placements are few, or [[the bits, 2,
/// what the way breaks, the way, whether a placement left a room around without a way, whether one
/// of the room the way breaks in did], the cells black in each way, and for white cells cut apart
/// what that shuts in, as `shut_in` tells] for the cells decided as one way breaks a rule by itself]
fn two_ways(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let n = h.grid.cell_count;
    let mut links = Implications { next: vec![vec![]; 2 * n] };
    for c in 0..n {
        if s[c] != UNKNOWN {
            continue;
        }
        for &m in h.neighbors(c) {
            if m > c && s[m] == UNKNOWN {
                links.either(black_of(c) ^ 1, black_of(m) ^ 1, BY_ADJACENT);
            }
        }
    }
    for (a, b) in h.run_pairs(s) {
        links.either(black_of(a), black_of(b), BY_RUN);
    }
    for ((a, b), _) in h.number_pairs(s) {
        links.either(black_of(a), black_of(b), BY_NUMBER);
        links.either(black_of(a) ^ 1, black_of(b) ^ 1, BY_NUMBER);
    }
    let reach = OnceCell::new();
    for (i, room) in h.rooms.iter().enumerate() {
        // A room taking its last black cell in either of two cells is linked as a number pair.
        if room.clue <= 0 || h.need(s, i) <= 0 || h.number_pair(s, i).is_some() {
            continue;
        }
        let Some(ways) = h.placement_ways(s, i, MAX_CHECKED_WAYS) else { continue };
        let valid: Vec<&Vec<usize>> = ways.iter().filter(|w| h.broken_rule(s, &reach, i, w).is_none()).collect();
        let [first, second] = valid[..] else { continue };
        let only: Vec<usize> = first.iter().copied().filter(|c| !second.contains(c)).collect();
        let other: Vec<usize> = second.iter().copied().filter(|c| !first.contains(c)).collect();
        let Some(&r) = only.first() else { continue };
        for &c in &only[1..] {
            links.either(black_of(r) ^ 1, black_of(c), BY_ROOM_WAYS);
            links.either(black_of(r), black_of(c) ^ 1, BY_ROOM_WAYS);
        }
        for &c in &other {
            links.either(black_of(r), black_of(c), BY_ROOM_WAYS);
            links.either(black_of(r) ^ 1, black_of(c) ^ 1, BY_ROOM_WAYS);
        }
    }
    let component = links.components();
    let unpaired: Vec<Vec<usize>> = vec![vec![]; n];
    let mut members: Vec<Vec<usize>> = vec![vec![]; 2 * n];
    for (literal, &k) in component.iter().enumerate() {
        if s[literal / 2] == UNKNOWN {
            members[k].push(literal);
        }
    }
    let alone = OnceCell::new();
    let settled_alone = |c: usize| alone.get_or_init(|| h.settled_alone(s))[c];
    let mut found = Vec::new();
    for literals in &members {
        let Some(&first) = literals.first() else { continue };
        let opposite = component[first ^ 1];
        // Each pair of components is taken once, from the one holding the lower literal; one
        // holding both values of a cell is a contradiction, told by other techniques.
        if literals.len() < 2 || opposite == component[first] || members[opposite][0] < first {
            continue;
        }
        let blacks: Vec<usize> = literals.iter().filter(|&&l| l % 2 == 0).map(|&l| l / 2).collect();
        let whites: Vec<usize> = literals.iter().filter(|&&l| l % 2 == 1).map(|&l| l / 2).collect();
        let mut by = 0;
        for &l in literals.iter().chain(&members[opposite]) {
            for &(w, kind) in &links.next[l] {
                if component[w] == component[l] {
                    by |= kind;
                }
            }
        }
        let ways: Vec<Vec<u8>> = [(&blacks, &whites), (&whites, &blacks)]
            .iter()
            .map(|(b, w)| {
                let mut placed = s.to_vec();
                for &c in b.iter() {
                    placed[c] = BLACK;
                }
                for &c in w.iter() {
                    placed[c] = WHITE;
                }
                placed
            })
            .collect();
        let chain: Vec<usize> = blacks.iter().chain(&whites).copied().collect();
        let mut rooms: Vec<usize> = chain.iter().map(|&c| h.room_of[c]).collect();
        rooms.sort();
        rooms.dedup();
        // The rooms around the cells, which a placement next to them may leave without a way.
        let mut around: Vec<usize> = chain.iter().flat_map(|&c| h.neighbors(c).iter().map(|&m| h.room_of[m])).chain(rooms.iter().copied()).collect();
        around.sort();
        around.dedup();
        // The ways to place the rest of the black cells of each room the cells lie in, keeping
        // the rules and leaving the rooms around a way each, per way; None for a room with too many
        // to go through.
        let simply: Vec<i32> = ways
            .iter()
            .map(|w| {
                if h.adjacent_blacks(w).is_some() {
                    1
                } else if !h.whites_connected(w) {
                    2
                } else if h.long_run(w).is_some() {
                    3
                } else {
                    0
                }
            })
            .collect();
        if simply.iter().all(|&b| b > 0) {
            continue;
        }
        let mut leaving = [false; 2];
        let checked: Vec<Vec<Option<Vec<CheckedWay>>>> = ways
            .iter()
            .zip(leaving.iter_mut())
            .zip(&simply)
            .map(|((w, leaving), &breaks)| {
                let reach = OnceCell::new();
                rooms
                    .iter()
                    .map(|&r| {
                        // A way breaking a rule by itself is ruled out whatever its rooms take.
                        if breaks > 0 || h.rooms[r].clue < 0 {
                            return None;
                        }
                        if h.need(w, r) < 0 {
                            return Some(vec![]);
                        }
                        let all = h.placement_ways(w, r, MAX_TIED_PLACEMENTS)?;
                        let checked: Vec<CheckedWay> = all
                            .into_iter()
                            .map(|blacks| {
                                let (rule, cells) = match h.broken_rule(w, &reach, r, &blacks) {
                                    Some(b) => (b.kind, b.cells),
                                    None => match h.room_left_without_way(w, r, &blacks, &around) {
                                        Some(other) => (LEAVES_ROOM, h.rooms[other].cells.clone()),
                                        None => (KEPT, vec![]),
                                    },
                                };
                                CheckedWay { blacks, rule, cells }
                            })
                            .collect();
                        *leaving |= checked.iter().any(|way| way.rule == LEAVES_ROOM);
                        Some(checked)
                    })
                    .collect()
            })
            .collect();
        let placements: Vec<Vec<Option<Vec<Vec<usize>>>>> = checked
            .iter()
            .map(|rooms| {
                rooms
                    .iter()
                    .map(|ways| ways.as_ref().map(|ways| ways.iter().filter(|way| way.rule == KEPT).map(|way| way.blacks.clone()).collect()))
                    .collect()
            })
            .collect();
        // What a way breaks by itself: 1 black cells side by side, 2 white cells cut apart, 3 white
        // cells through three rooms, 4 a room left without a way to place its black cells, told after
        // the cells as the cells of the room, then by the rule its one way breaks when it has none
        // left to place.
        let broken: Vec<i32> = simply
            .iter()
            .zip(&placements)
            .map(|(&breaks, p)| if breaks > 0 { breaks } else { 4 * i32::from(p.iter().any(|q| q.as_ref().is_some_and(|q| q.is_empty()))) })
            .collect();
        if broken.iter().all(|&b| b > 0) {
            continue;
        }
        if let Some(k) = broken.iter().position(|&b| b > 0) {
            // One way breaking a rule leaves the other, and what the rooms take in it.
            let (on, off) = if k == 0 { (&whites, &blacks) } else { (&blacks, &whites) };
            let mut changes = set_all(on, BLACK);
            changes.extend(set_all(off, WHITE));
            let left = &ways[1 - k];
            for (j, &r) in rooms.iter().enumerate() {
                let Some(ways_here) = &placements[1 - k][j] else { continue };
                for &c in h.rooms[r].cells.iter().filter(|&&c| left[c] == UNKNOWN) {
                    let black = ways_here.iter().filter(|q| q.contains(&c)).count();
                    if black == ways_here.len() {
                        changes.push((c, BLACK));
                    } else if black == 0 {
                        changes.push((c, WHITE));
                    }
                }
            }
            let stuck = placements[k].iter().position(|q| q.as_ref().is_some_and(|q| q.is_empty())).filter(|_| broken[k] == 4);
            let starving = stuck.and_then(|j| checked[k][j].as_ref()).is_some_and(|ways| ways.iter().any(|way| way.rule == LEAVES_ROOM));
            let mut facts = vec![vec![by, 2, broken[k], k as i32, i32::from(leaving[1 - k]), i32::from(starving)], ints(&blacks), ints(&whites)];
            if broken[k] == 2 {
                facts.extend(h.shut_already(&ways[k]));
            }
            if let Some(j) = stuck {
                facts.push(ints(&h.rooms[rooms[j]].cells));
                // A room its number fills already has its rest white, which the hint tells along
                // with the rule that breaks, as no black cells are left to place.
                if let Some([only]) = checked[k][j].as_deref() {
                    if only.blacks.is_empty() {
                        facts.push(vec![only.rule]);
                        facts.push(ints(&only.cells));
                    }
                }
            }
            found.push(raw(changes, facts));
            continue;
        }
        // In each way, the rooms the cells lie in may take the rest of their black cells in a few
        // ways only; what comes out the same in all of them in both ways holds.
        let mut settled: Vec<(usize, u8)> = Vec::new();
        let mut settling: Vec<usize> = Vec::new();
        for (j, &r) in rooms.iter().enumerate() {
            let mut agreed: Option<Vec<(usize, u8)>> = None;
            for (w, p) in ways.iter().zip(&placements) {
                let Some(ways_here) = &p[j] else {
                    agreed = Some(vec![]);
                    break;
                };
                let open: Vec<usize> = h.rooms[r].cells.iter().copied().filter(|&c| w[c] == UNKNOWN).collect();
                let same: Vec<(usize, u8)> = open
                    .iter()
                    .filter_map(|&c| {
                        let black = ways_here.iter().filter(|q| q.contains(&c)).count();
                        (black == ways_here.len()).then_some((c, BLACK)).or((black == 0).then_some((c, WHITE)))
                    })
                    .collect();
                agreed = Some(match agreed {
                    None => same,
                    Some(before) => before.into_iter().filter(|x| same.contains(x)).collect(),
                });
            }
            let before = settled.len();
            settled.extend(agreed.unwrap_or_default().into_iter().filter(|&(c, _)| s[c] == UNKNOWN && !chain.contains(&c) && !settled_alone(c)));
            if settled.len() > before {
                settling.push(j);
            }
        }
        // In each way, the rooms whose ways decide a cell not already beside a black cell, which
        // the hint shows one by one, and so only when they are few.
        let told: Vec<Vec<usize>> = ways
            .iter()
            .map(|w| {
                settling
                    .iter()
                    .copied()
                    .filter(|&j| settled.iter().any(|&(c, _)| h.room_of[c] == rooms[j] && w[c] == UNKNOWN && h.neighbors(c).iter().all(|&m| w[m] != BLACK)))
                    .collect()
            })
            .collect();
        let shown = |k: usize| told[k].iter().map(|&j| checked[k][j].as_ref().map_or(0, |ways| ways.len())).sum::<usize>();
        if !settled.is_empty() && shown(0) <= MAX_CHECKED_WAYS && shown(1) <= MAX_CHECKED_WAYS {
            let mut facts = vec![vec![by, 1, 0, 0, i32::from(leaving[0] || leaving[1])], ints(&blacks), ints(&whites)];
            for (rooms_checked, told) in checked.iter().zip(&told) {
                facts.push(vec![told.len() as i32]);
                for &j in told {
                    let ways_here = rooms_checked[j].as_deref().unwrap_or_default();
                    facts.push(vec![rooms[j] as i32, ways_here.len() as i32]);
                    for way in ways_here {
                        facts.push(std::iter::once(way.rule).chain(ints(&way.blacks)).collect());
                        facts.push(ints(&way.cells));
                    }
                }
            }
            found.push(raw(settled, facts));
        }
        let mut decided = Vec::new();
        let mut cutting: [Vec<usize>; 2] = [vec![], vec![]];
        let mut flags = [[false; 2]; 2];
        // A cell cuts the white cells apart only between two pieces of wall around it, which
        // tells most cells apart without walking through the board.
        let cuts: [OnceCell<Vec<usize>>; 2] = [OnceCell::new(), OnceCell::new()];
        for x in 0..n {
            if s[x] != UNKNOWN || chain.contains(&x) || !chain.iter().any(|&c| h.within(c, x, 2)) || settled_alone(x) {
                continue;
            }
            let broken: Vec<[bool; 2]> = ways
                .iter()
                .zip(&cuts)
                .map(|(w, cut)| {
                    let beside = h.neighbors(x).iter().any(|&m| w[m] == BLACK);
                    [beside, !beside && h.wall_pieces(w, &unpaired, x) >= 2 && cut.get_or_init(|| h.cutting_cells(w)).contains(&x)]
                })
                .collect();
            if broken.iter().all(|b| b[0] || b[1]) {
                decided.push(x);
                for ((f, b), cuts) in flags.iter_mut().zip(&broken).zip(cutting.iter_mut()) {
                    f[0] |= b[0];
                    f[1] |= b[1];
                    if b[1] {
                        cuts.push(x);
                    }
                }
            }
        }
        if decided.is_empty() {
            continue;
        }
        let mut facts = vec![vec![by, 0], ints(&blacks), ints(&whites)];
        for ((f, w), cuts) in flags.iter().zip(&ways).zip(&cutting) {
            facts.push(vec![i32::from(f[0]), i32::from(f[1])]);
            facts.extend(h.shut_in(w, cuts));
        }
        found.push(raw(set_all(&decided, WHITE), facts));
    }
    found
}

/// facts: [[cell], the cascade as (black cell, white cell it made, cell made black, whether that
/// pair is of a run) each, the pairs of the wall as (cell, cell, whether of a run) each, the two
/// white cells split apart, and per pair of the wall whether it is one before the cell is black]
fn pair_wall(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let n = h.grid.cell_count;
    let pairs = h.black_pairs(s);
    if pairs.is_empty() {
        return vec![];
    }
    let mut partners: Vec<Vec<usize>> = vec![vec![]; n];
    for &(a, b) in &pairs {
        partners[a].push(b);
        partners[b].push(a);
    }
    let walls = h.walls(s, &pairs);
    let mut base_partners = [vec![NO_CELL; n], vec![NO_CELL; n]];
    for line in 0..h.lines.len() {
        h.line_partners(s, line, &mut base_partners);
    }
    let base_numbers: Vec<Option<Pair>> = (0..h.rooms.len()).map(|room| h.number_pair(s, room)).collect();
    let runs: Vec<Pair> = h.pairs_of_partners(s, &base_partners).into_iter().map(|(a, b)| key(a, b)).collect();
    let mut found: Vec<FoundWall> = Vec::new();
    for x in 0..n {
        if s[x] != UNKNOWN {
            continue;
        }
        let cascades = h.neighbors(x).iter().any(|&m| !partners[m].is_empty());
        if !cascades && (h.wall_pieces(s, &partners, x) < 2 || !h.closes_wall(&walls, &[x])) {
            continue;
        }
        // A cell whose black would make black cells touch through the pairs is left to the
        // techniques that tell that, as no wall is to be shown.
        let Some(blackened) = h.blackened_with_pairs(s, x, &partners) else { continue };
        if cascades && !h.closes_wall(&walls, &blackened.blacks) {
            continue;
        }
        let cells = &blackened.cells;
        // The pairs change only along the rows and the columns of the cells decided, and in the
        // rooms they touch, so the others are taken from the board as it is, as finding them all
        // again for each cell would take most of the time.
        let mut partners = base_partners.clone();
        let mut lines: Vec<usize> = Vec::new();
        let mut rooms: Vec<usize> = Vec::new();
        for &c in &blackened.changed {
            push_once(&mut lines, h.line_of[0][c]);
            push_once(&mut lines, h.line_of[1][c]);
            push_once(&mut rooms, h.room_of[c]);
            for &m in h.neighbors(c) {
                push_once(&mut rooms, h.room_of[m]);
            }
        }
        for &line in &lines {
            h.line_partners(cells, line, &mut partners);
        }
        let runs_after = h.pairs_of_partners(cells, &partners);
        let mut pairs_after = runs_after.clone();
        for (room, &base) in base_numbers.iter().enumerate() {
            let pair = if rooms.contains(&room) { h.number_pair(cells, room) } else { base };
            pairs_after.extend(pair);
        }
        // A cell white only because `x` is black would need telling why it is white, while a cell
        // white on the board already reads as one.
        let Some((wall, (a, b))) = h.wall_of_pairs(cells, &pairs_after, Some(x), Some(&blackened.changed)) else { continue };
        let causes = blackened.causes.iter().flat_map(|&(by, white, black)| [by as i32, white as i32, black as i32, i32::from(runs.contains(&key(white, black)))]).collect();
        let flagged = Heyawake::flag_runs(&runs_after, &wall);
        let held = |pair: Pair, run: bool| if run { runs.contains(&pair) } else { base_numbers.iter().flatten().any(|&(a, b)| key(a, b) == pair) };
        let already = wall.iter().zip(flagged.chunks(3)).map(|(&(a, b), flags)| i32::from(held(key(a, b), flags[2] == 1))).collect();
        found.push(FoundWall {
            cell: x,
            length: blackened.causes.len() + wall.len(),
            blacks: blackened.causes.iter().map(|&(_, _, black)| black).collect(),
            raw: raw(vec![(x, WHITE)], vec![vec![x as i32], causes, flagged, vec![a as i32, b as i32], already]),
        });
    }
    let told: Vec<bool> = found.iter().map(|wall| !found.iter().any(|on_way| on_way.shortens(wall))).collect();
    found.into_iter().zip(told).filter(|(_, told)| *told).map(|(wall, _)| wall.raw).collect()
}

struct FoundWall {
    cell: usize,
    /// The pairs told, in the cascade and in the wall.
    length: usize,
    /// The cells the cascade makes black.
    blacks: Vec<usize>,
    raw: Raw,
}

impl FoundWall {
    /// Whether the cascade of `other` only leads to this wall, which takes no more pairs to tell.
    fn shortens(&self, other: &FoundWall) -> bool {
        self.blacks.len() < other.blacks.len() && self.length <= other.length && other.blacks.contains(&self.cell)
    }
}

/// facts: [[0 for cells that leave the white cells too few pairs side by side as white and 1 for
/// cells that do as black, all the pairs, the white cells of the answer, the fewest pairs the
/// black cells would then hold], the open cells of the rim]
fn adjacency_count(h: &Heyawake, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let Some(count) = h.adjacency(s) else { return vec![] };
    let room = count.room();
    // No cell tried raises the fewest pairs held by more than 4, as a black cell does that keeps
    // four cells of the rim around it white.
    if count.held > room || room - count.held >= 4 {
        return vec![];
    }
    let open = h.open_cells(s, &h.rim);
    let mut tried = s.to_vec();
    let mut over_as = |c: usize, value: u8| {
        tried[c] = value;
        let held = h.adjacency(&tried).map(|count| count.held).filter(|&held| held > room);
        tried[c] = UNKNOWN;
        held.map(|held| (c, held))
    };
    let mut kind = 0;
    let mut found: Vec<(usize, i32)> = open.iter().filter_map(|&c| over_as(c, WHITE)).collect();
    if found.is_empty() {
        kind = 1;
        found = (0..h.grid.cell_count).filter(|&c| h.is_open(s, c) && h.need(s, h.room_of[c]) > 0).filter_map(|c| over_as(c, BLACK)).collect();
    }
    let Some(least) = found.iter().map(|&(_, held)| held).min() else { return vec![] };
    let cells: Vec<usize> = found.iter().map(|&(c, _)| c).collect();
    vec![raw(set_all(&cells, if kind == 0 { BLACK } else { WHITE }), vec![vec![kind, count.all, count.whites, least], ints(&open)])]
}

pub const TECHNIQUE_IDS: [&str; 22] = [
    "heyawake.zero",
    "heyawake.adjacent",
    "heyawake.last-black",
    "heyawake.room-full",
    "heyawake.room-needs-all",
    "heyawake.stepping-stones",
    "heyawake.three-rooms",
    "heyawake.divided-room",
    "heyawake.corner-2x2",
    "heyawake.edge-2x3",
    "heyawake.white-cross",
    "heyawake.beside-foot",
    "heyawake.connectivity",
    "heyawake.one-theorem",
    "heyawake.room-placement",
    "heyawake.either-way",
    "heyawake.crossing-corridor",
    "heyawake.number-either-way",
    "heyawake.two-ways",
    "heyawake.pair-wall",
    "heyawake.joint-one",
    "heyawake.adjacency-count",
];

const TECHNIQUES: [Technique<Heyawake>; 22] = [
    Technique { difficulty: 1, merges: false, find: zero },
    Technique { difficulty: 1, merges: true, find: adjacent },
    Technique { difficulty: 1, merges: false, find: last_black },
    Technique { difficulty: 2, merges: false, find: room_full },
    Technique { difficulty: 2, merges: false, find: room_needs_all },
    Technique { difficulty: 2, merges: false, find: stepping_stones },
    Technique { difficulty: 3, merges: false, find: three_rooms },
    Technique { difficulty: 3, merges: false, find: divided_room },
    Technique { difficulty: 3, merges: false, find: corner_2x2 },
    Technique { difficulty: 3, merges: false, find: edge_2x3 },
    Technique { difficulty: 3, merges: false, find: white_cross },
    Technique { difficulty: 4, merges: false, find: beside_foot },
    Technique { difficulty: 4, merges: false, find: connectivity },
    Technique { difficulty: 4, merges: false, find: one_theorem },
    Technique { difficulty: 5, merges: false, find: room_placement },
    Technique { difficulty: 5, merges: false, find: either_way },
    Technique { difficulty: 5, merges: false, find: crossing_corridor },
    Technique { difficulty: 5, merges: false, find: number_either_way },
    Technique { difficulty: 6, merges: false, find: two_ways },
    Technique { difficulty: 6, merges: false, find: pair_wall },
    Technique { difficulty: 6, merges: false, find: joint_one },
    Technique { difficulty: 6, merges: false, find: adjacency_count },
];

impl Puzzle for Heyawake {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.cells).is_some()
    }

    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let mut counts = vec![None; self.rooms.len()];
        let keyed: Vec<(usize, Vec<f64>)> = (0..self.grid.cell_count).filter(|&c| s.cells[c] == UNKNOWN).map(|c| (c, self.candidate_info(&s.cells, &mut counts, c).0)).collect();
        sort_by_key(keyed).into_iter().map(|c| Candidate { layer: CELLS, index: c, values: vec![BLACK, WHITE] }).collect()
    }
}
