//! Masyu (ましゅ): the techniques of `src/puzzles/masyu/techniques.ts`, finding what they decide and
//! the numbers their explanations tell, and the rules the board breaks.

use crate::center_lines::{across, ints, unique, CenterLines, CROSS, DOWN, LEFT, LINE, OPPOSITE, RIGHT, SIDES, UNKNOWN, UP};
use crate::engine::{cell, compare_ways, edge, with_deductions, Candidate, Change, Puzzle, Raw, State, Technique, EDGES};

const WHITE: i32 = 1;
const BLACK: i32 = 2;

/// The axes a white pearl is passed along, by their first side and both of them.
const AXES: [(usize, [usize; 2]); 2] = [(UP, [UP, DOWN]), (LEFT, [LEFT, RIGHT])];

pub struct Masyu {
    lines: CenterLines,
    /// Per cell: 0 for none, 1 white, 2 black.
    pearls: Vec<i32>,
}

/// The rules a board may break at once, numbered as `findContradiction` tells them.
const BRANCH: i32 = 0;
const DEAD_END: i32 = 1;
const PEARL_BLOCKED: i32 = 2;
const WHITE_BLOCKED: i32 = 3;
const BLACK_BLOCKED: i32 = 4;
/// Where, the links of the loop rather than cells.
const CLOSED_EARLY: i32 = 5;

impl Masyu {
    pub fn new(cols: usize, rows: usize, pearls: Vec<i32>) -> Masyu {
        Masyu { lines: CenterLines::new(cols, rows), pearls }
    }

    /// The value of the link through the side, CROSS for the border.
    fn side_value(&self, s: &[u8], cell: Option<usize>, side: usize) -> u8 {
        cell.and_then(|c| self.lines.link_at(c, side)).map_or(CROSS, |e| s[e])
    }

    /// Whether a line may still run straight through the cell along the axis of the side.
    fn straight_possible(&self, s: &[u8], cell: Option<usize>, side: usize) -> bool {
        self.side_value(s, cell, side) != CROSS && self.side_value(s, cell, OPPOSITE[side]) != CROSS && across(side).iter().all(|&a| self.side_value(s, cell, a) != LINE)
    }

    /// Whether a white pearl may still be passed along the axis of the side: straight through it,
    /// with the line turning in at least one of the cells before and after it.
    fn white_axis_possible(&self, s: &[u8], cell: usize, side: usize) -> bool {
        if !self.straight_possible(s, Some(cell), side) {
            return false;
        }
        let before = self.lines.step_from(cell, side);
        let after = self.lines.step_from(cell, OPPOSITE[side]);
        !(self.side_value(s, before, side) == LINE && self.side_value(s, after, OPPOSITE[side]) == LINE)
    }

    /// Whether the line may still leave a black pearl through the side: not through the opposite
    /// side too, and on straight through the next cell.
    fn black_leg_possible(&self, s: &[u8], cell: usize, side: usize) -> bool {
        if self.side_value(s, Some(cell), side) == CROSS || self.side_value(s, Some(cell), OPPOSITE[side]) == LINE {
            return false;
        }
        self.straight_possible(s, self.lines.step_from(cell, side), side)
    }

    /// The links of a leg leaving the black pearl through the side: its own and the next one
    /// straight on.
    fn leg_of(&self, cell: usize, side: usize) -> Vec<usize> {
        let own = self.lines.link_at(cell, side);
        let next = self.lines.step_from(cell, side).and_then(|n| self.lines.link_at(n, side));
        own.into_iter().chain(next).collect()
    }

    /// The rule the board breaks at once and where, as `brokenBy`: the rule, then the cells, or
    /// the links of the loop closed too early.
    pub fn broken_by(&self, s: &[u8]) -> Option<(i32, Vec<usize>)> {
        let lines = &self.lines;
        let paths = lines.paths(s);
        let open = |c: usize| SIDES.iter().filter(|&&side| self.side_value(s, Some(c), side) != CROSS).count();
        for c in 0..lines.cell_count() {
            let degree = paths.degree[c];
            if degree > 2 {
                return Some((BRANCH, vec![c]));
            }
            if degree == 1 && open(c) < 2 {
                return Some((DEAD_END, vec![c]));
            }
            if self.pearls[c] != 0 && open(c) < 2 {
                return Some((PEARL_BLOCKED, vec![c]));
            }
            if self.pearls[c] == WHITE && !self.white_axis_possible(s, c, UP) && !self.white_axis_possible(s, c, LEFT) {
                return Some((WHITE_BLOCKED, vec![c]));
            }
            if self.pearls[c] == BLACK {
                let vertical = self.black_leg_possible(s, c, UP) || self.black_leg_possible(s, c, DOWN);
                let horizontal = self.black_leg_possible(s, c, LEFT) || self.black_leg_possible(s, c, RIGHT);
                let left_away = SIDES.iter().any(|&side| self.side_value(s, Some(c), side) == LINE && !self.black_leg_possible(s, c, side));
                if !vertical || !horizontal || left_away {
                    return Some((BLACK_BLOCKED, vec![c]));
                }
            }
        }
        let loop_path = paths.paths.iter().find(|p| p.ends.is_empty())?;
        let left = paths.paths.len() > 1 || (0..lines.cell_count()).any(|c| self.pearls[c] != 0 && paths.degree[c] == 0);
        left.then(|| (CLOSED_EARLY, loop_path.links.clone()))
    }
}

fn edges_to(links: impl IntoIterator<Item = usize>, value: u8) -> Vec<Change> {
    unique(links).into_iter().map(|e| edge(e, value)).collect()
}

fn cells_of(cells: &[usize]) -> Vec<Change> {
    cells.iter().map(|&c| cell(c, 0)).collect()
}

/// Facts: the cell.
fn full_cell(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let paths = p.lines.paths(s);
    (0..p.lines.cell_count())
        .filter(|&c| paths.degree[c] == 2)
        .filter_map(|c| {
            let rest = p.lines.undecided(s, c, &SIDES);
            (!rest.is_empty()).then(|| Raw { changes: edges_to(rest, CROSS), reasons: cells_of(&[c]), facts: vec![vec![c as i32]] })
        })
        .collect()
}

/// Facts: the cell, from which a line goes on where it decides a line, or which takes none where
/// it decides a cross.
fn dead_end(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let paths = p.lines.paths(s);
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        let rest = p.lines.undecided(s, c, &SIDES);
        if rest.len() != 1 {
            continue;
        }
        let value = match paths.degree[c] {
            1 => LINE,
            0 if p.pearls[c] == 0 => CROSS,
            _ => continue,
        };
        found.push(Raw { changes: edges_to(rest, value), reasons: cells_of(&[c]), facts: vec![vec![c as i32]] });
    }
    found
}

/// Facts: the cells of the line, then its links.
fn no_small_loop(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let paths = p.lines.paths(s);
    let mut found = Vec::new();
    for (id, path) in paths.paths.iter().enumerate() {
        let Some(e) = p.lines.closing_link(s, &path.ends) else { continue };
        let everything = paths.paths.len() == 1 && (0..p.lines.cell_count()).all(|c| p.pearls[c] == 0 || paths.path_of[c] == Some(id));
        if everything {
            continue;
        }
        found.push(Raw {
            changes: vec![edge(e, CROSS)],
            reasons: path.links.iter().map(|&l| edge(l, 0)).collect(),
            facts: vec![ints(&path.cells), ints(&path.links)],
        });
    }
    found
}

/// Why a white pearl cannot be passed along the axis of the side, as `whyNotThrough` tells: 0 for
/// a line entering across it, with the side, 1 for the border on one side, 2 for a cross on one
/// side, which may be evident rather than drawn, 3 for no turn possible before or after it.
fn why_not_through(p: &Masyu, s: &[u8], cell: usize, side: usize) -> [i32; 2] {
    if let Some(&entered) = across(side).iter().find(|&&a| p.side_value(s, Some(cell), a) == LINE) {
        return [0, entered as i32];
    }
    let ends = [side, OPPOSITE[side]];
    if ends.iter().any(|&e| p.lines.link_at(cell, e).is_none()) {
        return [1, -1];
    }
    if ends.iter().any(|&e| p.side_value(s, Some(cell), e) == CROSS) {
        return [2, -1];
    }
    [3, -1]
}

/// Facts: the pearl, the axis it cannot be passed along (0 up and down, 1 left and right), and
/// why, as `why_not_through` tells.
fn white(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        if p.pearls[c] != WHITE {
            continue;
        }
        let possible = AXES.map(|(side, _)| p.white_axis_possible(s, c, side));
        if possible[0] == possible[1] {
            continue;
        }
        let (through, blocked) = if possible[0] { (0, 1) } else { (1, 0) };
        let mut changes = edges_to(p.lines.undecided(s, c, &AXES[through].1), LINE);
        changes.extend(edges_to(p.lines.undecided(s, c, &AXES[blocked].1), CROSS));
        if changes.is_empty() {
            continue;
        }
        let [why, side] = why_not_through(p, s, c, AXES[blocked].0);
        found.push(Raw { changes, reasons: cells_of(&[c]), facts: vec![vec![c as i32, blocked as i32, why, side]] });
    }
    found
}

/// Facts: the pearl and the cell beyond it where the line goes on straight.
fn white_turn(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let lines = &p.lines;
    let mut found = Vec::new();
    for c in 0..lines.cell_count() {
        if p.pearls[c] != WHITE {
            continue;
        }
        for (_, [a, b]) in AXES {
            if p.side_value(s, Some(c), a) != LINE || p.side_value(s, Some(c), b) != LINE {
                continue;
            }
            for (straight, turning) in [(a, b), (b, a)] {
                let ahead = lines.step_from(c, straight);
                if p.side_value(s, ahead, straight) != LINE {
                    continue;
                }
                let ahead = ahead.unwrap();
                let beyond = lines.step_from(c, turning).and_then(|o| lines.link_at(o, turning));
                let Some(beyond) = beyond.filter(|&e| s[e] == UNKNOWN) else { continue };
                found.push(Raw { changes: vec![edge(beyond, CROSS)], reasons: cells_of(&[c, ahead]), facts: vec![vec![c as i32, ahead as i32]] });
            }
        }
    }
    found
}

/// Facts: the pearl; then the sides a leg cannot leave it through, so that it leaves through the
/// opposite one, where it has not left yet.
fn black(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let lines = &p.lines;
    let undecided = |e: &usize| s[*e] == UNKNOWN;
    let mut found = Vec::new();
    for c in 0..lines.cell_count() {
        if p.pearls[c] != BLACK {
            continue;
        }
        let mut legs: Vec<usize> = Vec::new();
        let mut crosses: Vec<usize> = Vec::new();
        let mut told: Vec<i32> = Vec::new();
        for side in SIDES {
            if p.black_leg_possible(s, c, side) {
                continue;
            }
            let o = OPPOSITE[side];
            crosses.extend(lines.link_at(c, side).filter(undecided));
            if p.side_value(s, Some(c), o) == LINE || !p.black_leg_possible(s, c, o) {
                continue;
            }
            told.push(side as i32);
            legs.extend(p.leg_of(c, o));
        }
        for side in SIDES {
            if p.side_value(s, Some(c), side) != LINE {
                continue;
            }
            legs.extend(p.leg_of(c, side));
            crosses.extend(lines.link_at(c, OPPOSITE[side]).filter(undecided));
            let next = lines.step_from(c, side).unwrap();
            crosses.extend(lines.undecided(s, next, &across(side)));
        }
        let mut changes = edges_to(legs.iter().copied().filter(undecided), LINE);
        changes.extend(edges_to(crosses.into_iter().filter(|e| !legs.contains(e)), CROSS));
        if changes.is_empty() {
            continue;
        }
        found.push(Raw { changes, reasons: cells_of(&[c]), facts: vec![vec![c as i32], told] });
    }
    found
}

/// Facts: the axis the pearls are in a row along (0 up and down, 1 left and right), then the
/// pearls.
fn three_whites(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let lines = &p.lines;
    let is_white = |c: Option<usize>| c.is_some_and(|c| p.pearls[c] == WHITE);
    let mut found = Vec::new();
    for (axis, (side, sides)) in AXES.into_iter().enumerate() {
        let along = sides[1];
        for c in 0..lines.cell_count() {
            if p.pearls[c] != WHITE || is_white(lines.step_from(c, sides[0])) {
                continue;
            }
            let mut run = vec![c];
            let mut n = lines.step_from(c, along);
            while let Some(x) = n.filter(|&x| p.pearls[x] == WHITE) {
                run.push(x);
                n = lines.step_from(x, along);
            }
            if run.len() < 3 {
                continue;
            }
            let mut changes = edges_to(run.iter().flat_map(|&x| lines.undecided(s, x, &across(side))), LINE);
            changes.extend(edges_to(run.iter().flat_map(|&x| lines.undecided(s, x, &sides)), CROSS));
            if changes.is_empty() {
                continue;
            }
            found.push(Raw { changes, reasons: cells_of(&run), facts: vec![vec![axis as i32], ints(&run)] });
        }
    }
    found
}

/// Facts: the two pearls.
fn two_blacks(p: &Masyu, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let lines = &p.lines;
    let mut found = Vec::new();
    for c in 0..lines.cell_count() {
        if p.pearls[c] != BLACK {
            continue;
        }
        for side in [DOWN, RIGHT] {
            let Some(n) = lines.step_from(c, side).filter(|&n| p.pearls[n] == BLACK) else { continue };
            let legs = p.leg_of(c, OPPOSITE[side]).into_iter().chain(p.leg_of(n, side));
            let mut changes = edges_to(legs.filter(|&e| s[e] == UNKNOWN), LINE);
            changes.extend(edges_to(lines.link_at(c, side).filter(|&e| s[e] == UNKNOWN), CROSS));
            if changes.is_empty() {
                continue;
            }
            found.push(Raw { changes, reasons: cells_of(&[c, n]), facts: vec![vec![c as i32, n as i32]] });
        }
    }
    found
}

/// Facts: those of `CenterLines::pockets`.
fn pocket(p: &Masyu, s: &State) -> Vec<Raw> {
    p.lines.pockets(&s.edges, |_| false, |c| p.pearls[c] != 0)
}

/// Facts: the pearl and the ways through it; then the ways breaking a rule, as `Compared` tells
/// them.
fn pearl_ways(p: &Masyu, s: &State) -> Vec<Raw> {
    let edges = &s.edges;
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        let taken: Vec<Vec<usize>> = match p.pearls[c] {
            WHITE => AXES
                .iter()
                .filter(|(side, _)| p.white_axis_possible(edges, c, *side))
                .map(|(_, sides)| sides.iter().filter_map(|&side| p.lines.link_at(c, side)).collect())
                .collect(),
            BLACK => [[UP, LEFT], [UP, RIGHT], [DOWN, LEFT], [DOWN, RIGHT]]
                .iter()
                .filter(|legs| legs.iter().all(|&side| p.black_leg_possible(edges, c, side)))
                .map(|legs| legs.iter().flat_map(|&side| p.leg_of(c, side)).collect())
                .collect(),
            _ => continue,
        };
        let own = p.lines.undecided(edges, c, &SIDES);
        let ways: Vec<Vec<Change>> = taken
            .iter()
            .map(|links| {
                let mut way = edges_to(links.iter().copied().filter(|&e| edges[e] == UNKNOWN), LINE);
                way.extend(edges_to(own.iter().copied().filter(|e| !links.contains(e)), CROSS));
                way
            })
            .collect();
        if ways.len() < 2 {
            continue;
        }
        let Some(compared) = compare_ways(s, &ways, |board| p.broken_by(&with_deductions(board, full_cell(p, board)).edges)) else { continue };
        if !compared.common.iter().any(|ch| ch.value == LINE) {
            continue;
        }
        let mut facts = vec![vec![c as i32, ways.len() as i32]];
        facts.extend(compared.broken);
        found.push(Raw { changes: compared.common, reasons: cells_of(&[c]), facts });
    }
    found
}

/// In the order of `masyuTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 10] = [
    "masyu.full-cell",
    "masyu.dead-end",
    "masyu.white",
    "masyu.no-small-loop",
    "masyu.white-turn",
    "masyu.black",
    "masyu.three-whites",
    "masyu.two-blacks",
    "masyu.pocket",
    "masyu.pearl-ways",
];

const TECHNIQUES: [Technique<Masyu>; 10] = [
    Technique { difficulty: 1, merges: true, find: full_cell },
    Technique { difficulty: 1, merges: true, find: dead_end },
    Technique { difficulty: 1, merges: false, find: white },
    Technique { difficulty: 2, merges: false, find: no_small_loop },
    Technique { difficulty: 2, merges: false, find: white_turn },
    Technique { difficulty: 2, merges: false, find: black },
    Technique { difficulty: 2, merges: false, find: three_whites },
    Technique { difficulty: 2, merges: false, find: two_blacks },
    Technique { difficulty: 3, merges: false, find: pocket },
    Technique { difficulty: 4, merges: false, find: pearl_ways },
];

impl Puzzle for Masyu {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.edges).is_some()
    }

    /// The links at the ends of lines first, as the line has few ways on there, then those at
    /// pearls.
    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let grid = &self.lines.grid;
        let degree = self.lines.paths(&s.edges).degree;
        let rank = |e: usize| {
            let cells = &grid.edge_cells[e];
            if cells.iter().any(|&c| degree[c] == 1) {
                0
            } else if cells.iter().any(|&c| self.pearls[c] != 0) {
                1
            } else {
                2
            }
        };
        let mut links: Vec<usize> = (0..grid.edge_count).filter(|&e| self.lines.is_link(e) && s.edges[e] == UNKNOWN).collect();
        links.sort_by_key(|&e| rank(e));
        links.into_iter().map(|e| Candidate { layer: EDGES, index: e, values: vec![LINE, CROSS] }).collect()
    }
}
