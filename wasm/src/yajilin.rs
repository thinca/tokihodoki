//! Yajilin (ヤジリン): the techniques of `src/puzzles/yajilin/techniques.ts`, finding what they
//! decide and the numbers their explanations tell, and the rules the board breaks.

use crate::center_lines::{ints, unique, CenterLines, CROSS, LINE, SIDES, UNKNOWN as OPEN};
use crate::engine::{cell, compare_ways, edge, with_deductions, Candidate, Change, Puzzle, Raw, State, Technique, CELLS, EDGES};

const UNKNOWN: u8 = 0;
const BLACK: u8 = 1;
const WHITE: u8 = 2;

/// A clue: the side its arrow points to, if any, and the black cells there, -1 for "?" or -2 for
/// none told.
#[derive(Clone, Copy)]
struct Clue {
    direction: Option<usize>,
    count: i32,
}

pub struct Yajilin {
    lines: CenterLines,
    clues: Vec<Option<Clue>>,
}

/// As `FEW_WAYS` of `src/puzzles/common.ts`.
const MOST_WAYS: usize = 3;

/// The rules a board may break at once, numbered as `findContradiction` tells them.
const BLACKS_SIDE_BY_SIDE: i32 = 0;
const TOO_MANY: i32 = 1;
const TOO_FEW: i32 = 2;
const BRANCH: i32 = 3;
const DEAD_END: i32 = 4;
const NEITHER: i32 = 5;
/// Where, the links of the loop rather than cells.
const CLOSED_EARLY: i32 = 6;

impl Yajilin {
    /// `directions` gives per cell -2 for no clue, -1 for a clue without an arrow, otherwise the
    /// side its arrow points to, and `counts` the number of each clue.
    pub fn new(cols: usize, rows: usize, directions: Vec<i32>, counts: Vec<i32>) -> Yajilin {
        let clues = directions.iter().zip(&counts).map(|(&d, &count)| (d != -2).then(|| Clue { direction: (d >= 0).then_some(d as usize), count })).collect();
        Yajilin { lines: CenterLines::new(cols, rows), clues }
    }

    fn has_clue(&self, c: usize) -> bool {
        self.clues[c].is_some()
    }

    /// A clue with an arrow and a number: its side and number.
    fn counting(&self, c: usize) -> Option<(usize, i32)> {
        let clue = self.clues[c]?;
        clue.direction.filter(|_| clue.count >= 0).map(|d| (d, clue.count))
    }

    /// The cells from the clue on in its direction, to the border.
    fn cells_seen(&self, c: usize, direction: usize) -> Vec<usize> {
        let mut cells = Vec::new();
        let mut next = self.lines.step_from(c, direction);
        while let Some(x) = next {
            cells.push(x);
            next = self.lines.step_from(x, direction);
        }
        cells
    }

    /// Whether the loop passes the cell, as it is marked white or a line reaches it.
    fn on_loop(&self, s: &State, c: usize) -> bool {
        s.cells[c] == WHITE || SIDES.iter().any(|&side| self.lines.link_at(c, side).is_some_and(|e| s.edges[e] == LINE))
    }

    /// Whether the loop may still go from the cell through the side.
    fn open_side(&self, s: &State, c: usize, side: usize) -> bool {
        let Some(e) = self.lines.link_at(c, side) else { return false };
        if s.edges[e] == CROSS {
            return false;
        }
        let next = self.lines.step_from(c, side).unwrap();
        !self.has_clue(next) && s.cells[next] != BLACK
    }

    fn open_sides(&self, s: &State, c: usize) -> Vec<usize> {
        SIDES.into_iter().filter(|&side| self.open_side(s, c, side)).collect()
    }

    /// Whether the cell may still be black: no clue, no line, not marked white, no black beside it.
    fn may_be_black(&self, s: &State, c: usize) -> bool {
        if self.has_clue(c) || s.cells[c] == WHITE || self.on_loop(s, c) {
            return false;
        }
        s.cells[c] == BLACK || self.lines.grid.cell_neighbors[c].iter().all(|&n| s.cells[n] != BLACK)
    }

    /// The fewest and the most black cells the clue may still see among the cells.
    fn black_bounds(&self, s: &State, cells: &[usize]) -> (i32, i32) {
        let (mut least, mut most) = (0, 0);
        let mut previous = false;
        for (i, &c) in cells.iter().enumerate() {
            if s.cells[c] == BLACK {
                least += 1;
                most += 1;
                previous = true;
                continue;
            }
            let next_black = cells.get(i + 1).is_some_and(|&n| s.cells[n] == BLACK);
            let can = !previous && self.may_be_black(s, c) && !next_black;
            if can {
                most += 1;
            }
            previous = can;
        }
        (least, most)
    }

    /// Whether the link leads to a black cell or a clue, which the board shows as having no line.
    fn blocked_link(&self, s: &State, e: usize) -> bool {
        self.lines.grid.edge_cells[e].iter().any(|&c| self.has_clue(c) || s.cells[c] == BLACK)
    }

    /// The rule the board breaks at once and where, as `brokenBy`: the rule, then the cells, or
    /// the links of the loop closed too early.
    pub fn broken_by(&self, s: &State) -> Option<(i32, Vec<usize>)> {
        let grid = &self.lines.grid;
        let paths = self.lines.paths(&s.edges);
        for c in 0..grid.cell_count {
            if s.cells[c] == BLACK {
                if let Some(&n) = grid.cell_neighbors[c].iter().find(|&&n| s.cells[n] == BLACK) {
                    return Some((BLACKS_SIDE_BY_SIDE, vec![c, n]));
                }
                continue;
            }
            if self.has_clue(c) {
                let Some((direction, count)) = self.counting(c) else { continue };
                let (least, most) = self.black_bounds(s, &self.cells_seen(c, direction));
                if least > count {
                    return Some((TOO_MANY, vec![c]));
                }
                if most < count {
                    return Some((TOO_FEW, vec![c]));
                }
                continue;
            }
            if paths.degree[c] > 2 {
                return Some((BRANCH, vec![c]));
            }
            let open = self.open_sides(s, c).len();
            if self.on_loop(s, c) && open < 2 {
                return Some((DEAD_END, vec![c]));
            }
            if open < 2 && !self.may_be_black(s, c) {
                return Some((NEITHER, vec![c]));
            }
        }
        let loop_path = paths.paths.iter().find(|p| p.ends.is_empty())?;
        let left = (0..grid.cell_count).any(|c| !loop_path.cells.contains(&c) && self.on_loop(s, c));
        left.then(|| (CLOSED_EARLY, loop_path.links.clone()))
    }
}

fn cells_to(cells: impl IntoIterator<Item = usize>, value: u8) -> Vec<Change> {
    unique(cells).into_iter().map(|c| cell(c, value)).collect()
}

fn edges_to(links: impl IntoIterator<Item = usize>, value: u8) -> Vec<Change> {
    unique(links).into_iter().map(|e| edge(e, value)).collect()
}

/// Facts: the black cell.
fn black_around(p: &Yajilin, s: &State) -> Vec<Raw> {
    let grid = &p.lines.grid;
    (0..grid.cell_count)
        .filter(|&c| s.cells[c] == BLACK)
        .filter_map(|c| {
            let cells: Vec<usize> = grid.cell_neighbors[c].iter().copied().filter(|&n| !p.has_clue(n) && s.cells[n] == UNKNOWN && !p.on_loop(s, n)).collect();
            (!cells.is_empty()).then(|| Raw { changes: cells_to(cells, WHITE), reasons: vec![cell(c, 0)], facts: vec![vec![c as i32]] })
        })
        .collect()
}

/// Facts: the cell.
fn full_cell(p: &Yajilin, s: &State) -> Vec<Raw> {
    let paths = p.lines.paths(&s.edges);
    (0..p.lines.cell_count())
        .filter(|&c| paths.degree[c] == 2)
        .filter_map(|c| {
            let rest: Vec<usize> = SIDES.iter().filter_map(|&side| p.lines.link_at(c, side)).filter(|&e| s.edges[e] == OPEN && !p.blocked_link(s, e)).collect();
            (!rest.is_empty()).then(|| Raw { changes: edges_to(rest, CROSS), reasons: vec![cell(c, 0)], facts: vec![vec![c as i32]] })
        })
        .collect()
}

/// Facts: the cell and the lines through it.
fn two_ways(p: &Yajilin, s: &State) -> Vec<Raw> {
    let paths = p.lines.paths(&s.edges);
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        if p.has_clue(c) || !p.on_loop(s, c) || paths.degree[c] >= 2 {
            continue;
        }
        let open = p.open_sides(s, c);
        if open.len() != 2 {
            continue;
        }
        let links: Vec<usize> = open.iter().filter_map(|&side| p.lines.link_at(c, side)).filter(|&e| s.edges[e] == OPEN).collect();
        if links.is_empty() {
            continue;
        }
        found.push(Raw { changes: edges_to(links, LINE), reasons: vec![cell(c, 0)], facts: vec![vec![c as i32, paths.degree[c] as i32]] });
    }
    found
}

/// Facts: the cell and the sides the loop may go through it by.
fn no_room(p: &Yajilin, s: &State) -> Vec<Raw> {
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        if p.has_clue(c) || s.cells[c] != UNKNOWN || p.on_loop(s, c) || !p.may_be_black(s, c) {
            continue;
        }
        let open = p.open_sides(s, c).len();
        if open >= 2 {
            continue;
        }
        found.push(Raw { changes: vec![cell(c, BLACK)], reasons: vec![], facts: vec![vec![c as i32, open as i32]] });
    }
    found
}

/// Facts: the clue, which has its black cells where it decides white ones, or needs those it
/// decides.
fn arrow(p: &Yajilin, s: &State) -> Vec<Raw> {
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        let Some((direction, count)) = p.counting(c) else { continue };
        let seen = p.cells_seen(c, direction);
        let (least, most) = p.black_bounds(s, &seen);
        let undecided: Vec<usize> = seen.iter().copied().filter(|&x| s.cells[x] == UNKNOWN && p.may_be_black(s, x)).collect();
        let raw = |changes| Raw { changes, reasons: vec![cell(c, 0)], facts: vec![vec![c as i32]] };
        if least == count && !undecided.is_empty() {
            found.push(raw(cells_to(undecided, WHITE)));
            continue;
        }
        if most != count {
            continue;
        }
        let mut board = s.clone();
        let needed: Vec<usize> = undecided
            .into_iter()
            .filter(|&x| {
                board.cells[x] = WHITE;
                let most = p.black_bounds(&board, &seen).1;
                board.cells[x] = s.cells[x];
                most < count
            })
            .collect();
        if needed.is_empty() {
            continue;
        }
        found.push(raw(cells_to(needed, BLACK)));
    }
    found
}

/// Facts: the cell that cannot be black, and the cell beside it the loop could then not pass.
fn black_blocks(p: &Yajilin, s: &State) -> Vec<Raw> {
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        if s.cells[c] != UNKNOWN || !p.may_be_black(s, c) {
            continue;
        }
        let blocked = SIDES.into_iter().find_map(|side| {
            let next = p.lines.step_from(c, side)?;
            if p.has_clue(next) {
                return None;
            }
            let from_next = p.open_sides(s, next).into_iter().filter(|&back| p.lines.step_from(next, back) != Some(c)).count();
            (from_next < 2).then_some((next, from_next))
        });
        let Some((next, ways)) = blocked else { continue };
        found.push(Raw { changes: vec![cell(c, WHITE)], reasons: vec![cell(next, 0)], facts: vec![vec![c as i32, next as i32, ways as i32]] });
    }
    found
}

/// Facts: the clue, which needs a black cell among the two the link joins.
fn arrow_link(p: &Yajilin, s: &State) -> Vec<Raw> {
    let mut found = Vec::new();
    let mut board = s.clone();
    for c in 0..p.lines.cell_count() {
        let Some((direction, count)) = p.counting(c) else { continue };
        let seen = p.cells_seen(c, direction);
        let mut links = Vec::new();
        for pair in seen.windows(2) {
            let Some(e) = p.lines.link_at(pair[0], direction) else { continue };
            if s.edges[e] != OPEN || pair.iter().any(|&x| !p.may_be_black(s, x) || s.cells[x] == BLACK) {
                continue;
            }
            for &x in pair {
                board.cells[x] = WHITE;
            }
            if p.black_bounds(&board, &seen).1 < count {
                links.push(e);
            }
            for &x in pair {
                board.cells[x] = s.cells[x];
            }
        }
        if links.is_empty() {
            continue;
        }
        found.push(Raw { changes: edges_to(links, CROSS), reasons: vec![cell(c, 0)], facts: vec![vec![c as i32]] });
    }
    found
}

/// Facts: the cells of the line, its links, and the other cells the loop passes.
fn no_small_loop(p: &Yajilin, s: &State) -> Vec<Raw> {
    let paths = p.lines.paths(&s.edges);
    let mut found = Vec::new();
    for (id, path) in paths.paths.iter().enumerate() {
        let Some(e) = p.lines.closing_link(&s.edges, &path.ends) else { continue };
        let others: Vec<usize> = (0..p.lines.cell_count()).filter(|&c| paths.path_of[c] != Some(id) && p.on_loop(s, c)).collect();
        if others.is_empty() {
            continue;
        }
        let reasons = path.links.iter().map(|&l| edge(l, 0)).chain(others.iter().map(|&c| cell(c, 0))).collect();
        found.push(Raw { changes: vec![edge(e, CROSS)], reasons, facts: vec![ints(&path.cells), ints(&path.links), ints(&others)] });
    }
    found
}

/// Facts: those of `CenterLines::pockets`.
fn pocket(p: &Yajilin, s: &State) -> Vec<Raw> {
    p.lines.pockets(&s.edges, |c| p.has_clue(c) || s.cells[c] == BLACK, |c| s.cells[c] == WHITE)
}

/// Facts: the cell the loop passes, the lines through it already, the ways on through it; then the
/// ways breaking a rule, as `Compared` tells them.
fn passing_ways(p: &Yajilin, s: &State) -> Vec<Raw> {
    let paths = p.lines.paths(&s.edges);
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        if p.has_clue(c) || !p.on_loop(s, c) || paths.degree[c] >= 2 {
            continue;
        }
        let open: Vec<usize> = p.open_sides(s, c).into_iter().filter_map(|side| p.lines.link_at(c, side)).filter(|&e| s.edges[e] == OPEN).collect();
        let through = |taken: &[usize]| -> Vec<Change> { open.iter().map(|&e| edge(e, if taken.contains(&e) { LINE } else { CROSS })).collect() };
        let ways: Vec<Vec<Change>> = if paths.degree[c] == 1 {
            open.iter().map(|&e| through(&[e])).collect()
        } else {
            open.iter().enumerate().flat_map(|(i, &a)| open[i + 1..].iter().map(move |&b| [a, b])).map(|pair| through(&pair)).collect()
        };
        if ways.len() < 2 || ways.len() > MOST_WAYS {
            continue;
        }
        let Some(compared) = compare_ways(s, &ways, |board| p.broken_by(&with_deductions(board, full_cell(p, board)))) else { continue };
        if !compared.common.iter().any(|ch| ch.value == LINE) {
            continue;
        }
        let mut facts = vec![vec![c as i32, paths.degree[c] as i32, ways.len() as i32]];
        facts.extend(compared.broken);
        found.push(Raw { changes: compared.common, reasons: vec![cell(c, 0)], facts });
    }
    found
}

/// In the order of `yajilinTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 10] = [
    "yajilin.black-around",
    "yajilin.full-cell",
    "yajilin.two-ways",
    "yajilin.no-room",
    "yajilin.arrow",
    "yajilin.no-small-loop",
    "yajilin.black-blocks",
    "yajilin.arrow-link",
    "yajilin.pocket",
    "yajilin.passing-ways",
];

const TECHNIQUES: [Technique<Yajilin>; 10] = [
    Technique { difficulty: 1, merges: true, find: black_around },
    Technique { difficulty: 1, merges: true, find: full_cell },
    Technique { difficulty: 1, merges: true, find: two_ways },
    Technique { difficulty: 1, merges: false, find: no_room },
    Technique { difficulty: 2, merges: false, find: arrow },
    Technique { difficulty: 2, merges: false, find: no_small_loop },
    Technique { difficulty: 2, merges: false, find: black_blocks },
    Technique { difficulty: 3, merges: false, find: arrow_link },
    Technique { difficulty: 3, merges: false, find: pocket },
    Technique { difficulty: 4, merges: false, find: passing_ways },
];

impl Puzzle for Yajilin {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(s).is_some()
    }

    /// The cells the clues see first, then the links at the ends of lines, then the rest.
    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let grid = &self.lines.grid;
        let degree = self.lines.paths(&s.edges).degree;
        let mut ranked: Vec<(u8, Candidate)> = Vec::new();
        for c in 0..grid.cell_count {
            if self.has_clue(c) || s.cells[c] != UNKNOWN || degree[c] > 0 {
                continue;
            }
            let near = grid.cell_neighbors[c].iter().any(|&n| s.cells[n] == BLACK || self.has_clue(n));
            ranked.push((if near { 1 } else { 3 }, Candidate { layer: CELLS, index: c, values: vec![BLACK, WHITE] }));
        }
        for e in 0..grid.edge_count {
            if !self.lines.is_link(e) || s.edges[e] != OPEN || self.blocked_link(s, e) {
                continue;
            }
            let at_end = grid.edge_cells[e].iter().any(|&c| degree[c] == 1);
            ranked.push((if at_end { 0 } else { 2 }, Candidate { layer: EDGES, index: e, values: vec![LINE, CROSS] }));
        }
        ranked.sort_by_key(|(rank, _)| *rank);
        ranked.into_iter().map(|(_, c)| c).collect()
    }
}
