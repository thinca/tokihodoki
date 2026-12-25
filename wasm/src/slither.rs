//! Slitherlink (スリザーリンク): the techniques of `src/puzzles/slither/techniques.ts`, the rules the
//! board breaks and the candidates to assume. The patterns of clue arrangements are derived on the
//! TypeScript side (`shapes.ts`) and given here to be matched on the board.

use crate::pockets::pockets;
use crate::engine::{edge, sort_by_key, Candidate, Puzzle, Raw, State, Technique, EDGES};
use crate::grid::Grid;

const UNKNOWN: u8 = 0;
const LINE: u8 = 1;
const CROSS: u8 = 2;

const TOP: i32 = 1;
const BOTTOM: i32 = 2;
const LEFT: i32 = 4;
const RIGHT: i32 = 8;

/// A rotation or reflection of a clue arrangement, in doubled coordinates as in `shapes.ts`.
struct Variant {
    height: i64,
    width: i64,
    clues: Vec<(i64, i64, i32)>,
    border: i32,
    decided: Vec<(i64, i64, u8)>,
}

pub struct Slither {
    grid: Grid,
    /// -1 for no clue, -2 for "?", otherwise 0 to 3.
    clues: Vec<i32>,
    /// The variants of each pattern of `SHAPE_IDS`.
    shapes: Vec<Vec<Variant>>,
}

fn ints(values: &[usize]) -> Vec<i32> {
    values.iter().map(|&v| v as i32).collect()
}

fn raw(changes: Vec<(usize, u8)>, facts: Vec<Vec<i32>>) -> Raw {
    Raw { changes: changes.into_iter().map(|(e, v)| edge(e, v)).collect(), reasons: vec![], facts }
}

fn set_all(edges: &[usize], value: u8) -> Vec<(usize, u8)> {
    edges.iter().map(|&e| (e, value)).collect()
}

/// Lines and undecided edges among the edges, as `countEdges`.
fn count(s: &[u8], edges: &[usize]) -> (usize, usize) {
    (edges.iter().filter(|&&e| s[e] == LINE).count(), edges.iter().filter(|&&e| s[e] == UNKNOWN).count())
}

fn with(s: &[u8], edges: &[usize], value: u8) -> Vec<usize> {
    edges.iter().copied().filter(|&e| s[e] == value).collect()
}

#[derive(Clone, Copy, PartialEq)]
enum Relation {
    Same,
    Diff,
}

/// `LineComponents`: the lines drawn, joined at their points.
struct Components {
    parent: Vec<usize>,
    degree: Vec<usize>,
}

impl Components {
    fn new(g: &Grid, s: &[u8]) -> Components {
        let mut c = Components { parent: (0..g.vertex_count).collect(), degree: vec![0; g.vertex_count] };
        for e in 0..g.edge_count {
            if s[e] != LINE {
                continue;
            }
            let [a, b] = g.edge_vertices[e];
            c.degree[a] += 1;
            c.degree[b] += 1;
            let (ra, rb) = (c.find(a), c.find(b));
            if ra != rb {
                c.parent[ra] = rb;
            }
        }
        c
    }

    fn find(&mut self, mut v: usize) -> usize {
        while self.parent[v] != v {
            self.parent[v] = self.parent[self.parent[v]];
            v = self.parent[v];
        }
        v
    }

    /// The groups of lines in the order of their first edges, with whether each is a closed loop.
    fn groups(&mut self, g: &Grid, s: &[u8]) -> Vec<(usize, Vec<usize>, bool)> {
        let mut groups: Vec<(usize, Vec<usize>, bool)> = Vec::new();
        for e in 0..g.edge_count {
            if s[e] != LINE {
                continue;
            }
            let root = self.find(g.edge_vertices[e][0]);
            let i = match groups.iter().position(|(r, _, _)| *r == root) {
                Some(i) => i,
                None => {
                    groups.push((root, vec![], true));
                    groups.len() - 1
                }
            };
            groups[i].1.push(e);
            for v in g.edge_vertices[e] {
                if self.degree[v] != 2 {
                    groups[i].2 = false;
                }
            }
        }
        groups
    }
}

fn choose(n: i64, k: i64) -> f64 {
    let mut result = 1.0;
    for i in 1..=k {
        result = result * (n - k + i) as f64 / i as f64;
    }
    result
}

impl Slither {
    /// `shapes` lists the patterns of `SHAPE_IDS` in turn: the number of variants, then per
    /// variant its height and width, its clues (count, then y, x and clue each), the sides on the
    /// border (bits: top 1, bottom 2, left 4, right 8), and the edges it decides (count, then y, x
    /// and value each).
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>, shapes: &[i32]) -> Slither {
        let mut at = 0;
        let mut take = || {
            at += 1;
            shapes[at - 1] as i64
        };
        let mut list = Vec::new();
        for _ in 0..SHAPE_IDS.len() {
            let count = take();
            let mut variants = Vec::new();
            for _ in 0..count {
                let (height, width) = (take(), take());
                let n = take();
                let clues = (0..n).map(|_| (take(), take(), take() as i32)).collect();
                let border = take() as i32;
                let n = take();
                let decided = (0..n).map(|_| (take(), take(), take() as u8)).collect();
                variants.push(Variant { height, width, clues, border, decided });
            }
            list.push(variants);
        }
        Slither { grid: Grid::new(cols, rows), clues, shapes: list }
    }

    /// `cornersOf`: top left, top right, bottom left, bottom right, each with its two edges.
    fn corners(&self, cell: usize) -> [(usize, [usize; 2]); 4] {
        let [top, bottom, left, right] = self.grid.cell_edges[cell];
        let [tl, tr, bl, br] = self.grid.cell_vertices[cell];
        [(tl, [top, left]), (tr, [top, right]), (bl, [bottom, left]), (br, [bottom, right])]
    }

    fn outside(&self, vertex: usize, edges: [usize; 2]) -> Vec<usize> {
        self.grid.vertex_edges[vertex].iter().copied().filter(|e| !edges.contains(e)).collect()
    }

    /// `cornerRelation`.
    fn corner_relation(&self, s: &[u8], (vertex, [a, b]): (usize, [usize; 2])) -> Option<(Relation, Vec<usize>)> {
        if s[a] != UNKNOWN && s[b] != UNKNOWN {
            return Some((if s[a] == s[b] { Relation::Same } else { Relation::Diff }, vec![a, b]));
        }
        let outside = self.outside(vertex, [a, b]);
        let (lines, unknowns) = count(s, &outside);
        if unknowns > 0 || lines > 1 {
            return None;
        }
        Some((if lines == 0 { Relation::Same } else { Relation::Diff }, outside))
    }

    /// `cornerConsequences`.
    fn corner_consequences(&self, s: &[u8], (vertex, [a, b]): (usize, [usize; 2]), relation: Relation) -> Vec<(usize, u8)> {
        let mut changes = Vec::new();
        let flip = |v: u8| if v == LINE { CROSS } else { LINE };
        if s[a] != UNKNOWN && s[b] == UNKNOWN {
            changes.push((b, if relation == Relation::Same { s[a] } else { flip(s[a]) }));
        } else if s[b] != UNKNOWN && s[a] == UNKNOWN {
            changes.push((a, if relation == Relation::Same { s[b] } else { flip(s[b]) }));
        }
        let outside = self.outside(vertex, [a, b]);
        let (lines, unknowns) = count(s, &outside);
        let open = with(s, &outside, UNKNOWN);
        if relation == Relation::Diff {
            if lines == 0 && unknowns == 1 {
                changes.extend(set_all(&open, LINE));
            }
            if lines == 1 && unknowns > 0 {
                changes.extend(set_all(&open, CROSS));
            }
        } else if lines == 1 {
            changes.extend(set_all(&with(s, &[a, b], UNKNOWN), CROSS));
            if unknowns == 1 {
                changes.extend(set_all(&open, LINE));
            }
        } else if lines == 0 && unknowns == 1 {
            changes.extend(set_all(&open, CROSS));
        }
        changes
    }

    /// The rule the board breaks, as `findContradiction`: a branching point (0) or a dead end (1)
    /// with the point; too many lines (2) or too few places (3) around a clue with the cell; a
    /// closed loop with other lines (4) or with a clue left (5, the cell), with its edges.
    pub fn broken_by(&self, s: &[u8]) -> Option<Vec<i32>> {
        let g = &self.grid;
        for v in 0..g.vertex_count {
            let (lines, unknowns) = count(s, &g.vertex_edges[v]);
            if lines > 2 {
                return Some(vec![0, v as i32]);
            }
            if lines == 1 && unknowns == 0 {
                return Some(vec![1, v as i32]);
            }
        }
        for c in 0..g.cell_count {
            if self.clues[c] < 0 {
                continue;
            }
            let (lines, unknowns) = count(s, &g.cell_edges[c]);
            if lines as i32 > self.clues[c] {
                return Some(vec![2, c as i32]);
            }
            if ((lines + unknowns) as i32) < self.clues[c] {
                return Some(vec![3, c as i32]);
            }
        }
        let mut components = Components::new(g, s);
        let groups = components.groups(g, s);
        if let Some((_, edges, _)) = groups.iter().find(|(_, _, closed)| *closed) {
            if groups.len() > 1 {
                let mut v = vec![4];
                v.extend(ints(edges));
                return Some(v);
            }
            for c in 0..g.cell_count {
                if self.clues[c] < 0 {
                    continue;
                }
                if count(s, &g.cell_edges[c]).0 as i32 != self.clues[c] {
                    let mut v = vec![5, c as i32];
                    v.extend(ints(edges));
                    return Some(v);
                }
            }
        }
        None
    }

    /// `assumptionInfo`: the key, then 0 with the line end and its ways on, 1 with the clue, its
    /// ways, its undecided edges and the lines it needs, or 2.
    fn candidate_info(&self, s: &[u8], components: &Components, e: usize) -> (Vec<f64>, Vec<i32>) {
        let g = &self.grid;
        let mut end: Option<(usize, usize)> = None;
        for v in g.edge_vertices[e] {
            if components.degree[v] != 1 {
                continue;
            }
            let ways = g.vertex_edges[v].iter().filter(|&&x| s[x] == UNKNOWN).count();
            if end.is_none_or(|(_, w)| ways < w) {
                end = Some((v, ways));
            }
        }
        if let Some((v, ways)) = end {
            return (vec![0.0, ways as f64], vec![0, v as i32, ways as i32]);
        }
        let mut numbered: Option<(usize, f64, usize, i64)> = None;
        for &c in &g.edge_cells[e] {
            if self.clues[c] <= 0 {
                continue;
            }
            let (lines, unknowns) = count(s, &g.cell_edges[c]);
            let need = self.clues[c] as i64 - lines as i64;
            if need <= 0 {
                continue;
            }
            let ways = choose(unknowns as i64, need);
            if numbered.is_none_or(|(_, w, _, _)| ways < w) {
                numbered = Some((c, ways, unknowns, need));
            }
        }
        match numbered {
            Some((c, ways, unknowns, need)) => (vec![1.0, ways], vec![1, c as i32, ways as i32, unknowns as i32, need as i32]),
            None => (vec![2.0], vec![2]),
        }
    }

    pub fn info_of(&self, s: &[u8], e: usize) -> Vec<i32> {
        self.candidate_info(s, &Components::new(&self.grid, s), e).1
    }

    /// `edgeAt` of `shapes.ts`.
    fn edge_at(&self, r0: i64, c0: i64, (y, x): (i64, i64)) -> Option<usize> {
        let g = &self.grid;
        let (rows, cols) = (g.rows as i64, g.cols as i64);
        if y % 2 == 0 {
            let (r, c) = (r0 + y / 2, c0 + (x - 1) / 2);
            (r >= 0 && r <= rows && c >= 0 && c < cols).then(|| (r * cols + c) as usize)
        } else {
            let (r, c) = (r0 + (y - 1).div_euclid(2), c0 + x / 2);
            (r >= 0 && r < rows && c >= 0 && c <= cols).then(|| g.h_edge_count + (r * (cols + 1) + c) as usize)
        }
    }

    fn matches(&self, v: &Variant, r0: i64, c0: i64) -> bool {
        let g = &self.grid;
        let (rows, cols) = (v.height / 2, v.width / 2);
        if r0 + rows > g.rows as i64 || c0 + cols > g.cols as i64 {
            return false;
        }
        let on = [(TOP, r0 == 0), (BOTTOM, r0 + rows == g.rows as i64), (LEFT, c0 == 0), (RIGHT, c0 + cols == g.cols as i64)];
        if on.iter().any(|&(side, at)| v.border & side != 0 && !at) {
            return false;
        }
        v.clues.iter().all(|&(y, x, clue)| self.clues[((r0 + (y - 1) / 2) * g.cols as i64 + c0 + (x - 1) / 2) as usize] == clue)
    }
}

/// `shapeTechnique`. Facts: none; the cells of the clues.
fn shape(p: &Slither, s: &State, index: usize) -> Vec<Raw> {
    let s = &s.edges;
    let g = &p.grid;
    let mut found = Vec::new();
    for v in &p.shapes[index] {
        for r0 in 0..g.rows as i64 {
            for c0 in 0..g.cols as i64 {
                if !p.matches(v, r0, c0) {
                    continue;
                }
                let changes: Vec<(usize, u8)> = v.decided.iter().filter_map(|&(y, x, value)| p.edge_at(r0, c0, (y, x)).filter(|&e| s[e] == UNKNOWN).map(|e| (e, value))).collect();
                if changes.is_empty() {
                    continue;
                }
                let cells: Vec<usize> = v.clues.iter().map(|&(y, x, _)| ((r0 + (y - 1) / 2) * g.cols as i64 + c0 + (x - 1) / 2) as usize).collect();
                found.push(raw(changes, vec![vec![], ints(&cells)]));
            }
        }
    }
    found
}

/// In the order the patterns are given in.
pub const SHAPE_IDS: [&str; 6] = ["slither.shape-03", "slither.shape-diagonal-03", "slither.shape-edge-02", "slither.shape-corner-30", "slither.shape-corner-10", "slither.shape-edge-11"];

fn shape_03(p: &Slither, s: &State) -> Vec<Raw> {
    shape(p, s, 0)
}
fn shape_diagonal_03(p: &Slither, s: &State) -> Vec<Raw> {
    shape(p, s, 1)
}
fn shape_edge_02(p: &Slither, s: &State) -> Vec<Raw> {
    shape(p, s, 2)
}
fn shape_corner_30(p: &Slither, s: &State) -> Vec<Raw> {
    shape(p, s, 3)
}
fn shape_corner_10(p: &Slither, s: &State) -> Vec<Raw> {
    shape(p, s, 4)
}
fn shape_edge_11(p: &Slither, s: &State) -> Vec<Raw> {
    shape(p, s, 5)
}

/// Facts: the cell.
fn zero(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    (0..p.grid.cell_count)
        .filter(|&c| p.clues[c] == 0)
        .filter_map(|c| {
            let unknown = with(s, &p.grid.cell_edges[c], UNKNOWN);
            (!unknown.is_empty()).then(|| raw(set_all(&unknown, CROSS), vec![vec![c as i32]]))
        })
        .collect()
}

/// Facts: the cell.
fn cell_satisfied(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    (0..p.grid.cell_count)
        .filter_map(|c| {
            let edges = &p.grid.cell_edges[c];
            let (lines, unknowns) = count(s, edges);
            (p.clues[c] >= 0 && unknowns > 0 && lines as i32 == p.clues[c]).then(|| raw(set_all(&with(s, edges, UNKNOWN), CROSS), vec![vec![c as i32]]))
        })
        .collect()
}

/// Facts: the cell.
fn cell_needs_all(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    (0..p.grid.cell_count)
        .filter_map(|c| {
            let edges = &p.grid.cell_edges[c];
            let (lines, unknowns) = count(s, edges);
            (p.clues[c] > 0 && unknowns > 0 && (lines + unknowns) as i32 == p.clues[c]).then(|| raw(set_all(&with(s, edges, UNKNOWN), LINE), vec![vec![c as i32]]))
        })
        .collect()
}

/// The points whose lines and undecided edges count as given, with the value for the undecided.
fn at_points(p: &Slither, s: &State, lines: usize, unknowns: Option<usize>, value: u8) -> Vec<Raw> {
    let s = &s.edges;
    (0..p.grid.vertex_count)
        .filter_map(|v| {
            let edges = &p.grid.vertex_edges[v];
            let (l, u) = count(s, edges);
            let fits = l == lines && unknowns.map_or(u > 0, |n| u == n);
            fits.then(|| raw(set_all(&with(s, edges, UNKNOWN), value), vec![vec![v as i32]]))
        })
        .collect()
}

/// Facts: the point.
fn vertex_full(p: &Slither, s: &State) -> Vec<Raw> {
    at_points(p, s, 2, None, CROSS)
}

/// Facts: the point.
fn dead_end(p: &Slither, s: &State) -> Vec<Raw> {
    at_points(p, s, 0, Some(1), CROSS)
}

/// Facts: the point.
fn extend(p: &Slither, s: &State) -> Vec<Raw> {
    at_points(p, s, 1, Some(1), LINE)
}

/// `cornerFor`. Facts: the cell, the corner's point.
fn corner_for(p: &Slither, s: &State, clue: i32) -> Vec<Raw> {
    let s = &s.edges;
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        if p.clues[c] != clue {
            continue;
        }
        for (vertex, [a, b]) in p.corners(c) {
            if s[a] != UNKNOWN || s[b] != UNKNOWN {
                continue;
            }
            if p.outside(vertex, [a, b]).iter().any(|&e| s[e] != CROSS) {
                continue;
            }
            found.push(raw(set_all(&[a, b], if clue == 1 { CROSS } else { LINE }), vec![vec![c as i32, vertex as i32]]));
        }
    }
    found
}

fn corner_1(p: &Slither, s: &State) -> Vec<Raw> {
    corner_for(p, s, 1)
}
fn corner_3(p: &Slither, s: &State) -> Vec<Raw> {
    corner_for(p, s, 3)
}

/// `cornerEntryFor`. Facts: the cell, the corner's point.
fn corner_entry_for(p: &Slither, s: &State, clue: i32) -> Vec<Raw> {
    let s = &s.edges;
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        if p.clues[c] != clue {
            continue;
        }
        let [top, bottom, left, right] = p.grid.cell_edges[c];
        let far = [[bottom, right], [bottom, left], [top, right], [top, left]];
        for (i, (vertex, [a, b])) in p.corners(c).into_iter().enumerate() {
            if s[a] != UNKNOWN || s[b] != UNKNOWN {
                continue;
            }
            let outside = p.outside(vertex, [a, b]);
            let (lines, unknowns) = count(s, &outside);
            // A 3 has a line at each corner, so that the one coming in goes on along it anyway.
            if lines != 1 || (unknowns != 0 && clue != 3) {
                continue;
            }
            let mut changes = set_all(&with(s, &far[i], UNKNOWN), if clue == 3 { LINE } else { CROSS });
            changes.extend(set_all(&with(s, &outside, UNKNOWN), CROSS));
            if changes.is_empty() {
                continue;
            }
            found.push(raw(changes, vec![vec![c as i32, vertex as i32]]));
        }
    }
    found
}

fn corner_entry_1(p: &Slither, s: &State) -> Vec<Raw> {
    corner_entry_for(p, s, 1)
}
fn corner_entry_3(p: &Slither, s: &State) -> Vec<Raw> {
    corner_entry_for(p, s, 3)
}

/// Facts: the cell, the point of the corner its last line comes to.
fn last_line_corner(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        let (lines, unknowns) = count(s, &p.grid.cell_edges[c]);
        if unknowns != 2 || lines as i32 + 1 != p.clues[c] {
            continue;
        }
        for corner in p.corners(c) {
            if corner.1.iter().any(|&e| s[e] != UNKNOWN) {
                continue;
            }
            let changes = p.corner_consequences(s, corner, Relation::Diff);
            if !changes.is_empty() {
                found.push(raw(changes, vec![vec![c as i32, corner.0 as i32]]));
            }
        }
    }
    found
}

fn relation_code(r: Relation) -> i32 {
    if r == Relation::Same { 0 } else { 1 }
}

/// Facts: the cell, the corner known, the corner decided, the relation there; the edges the known
/// relation follows from.
fn two_corners(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let opposite = [3, 2, 1, 0];
    let sides = [[1, 2], [0, 3], [0, 3], [1, 2]];
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        if p.clues[c] != 2 {
            continue;
        }
        let corners = p.corners(c);
        for i in 0..4 {
            let Some((relation, reasons)) = p.corner_relation(s, corners[i]) else { continue };
            let mut targets = vec![(opposite[i], relation)];
            if relation == Relation::Same {
                targets.extend(sides[i].iter().map(|&j| (j, Relation::Diff)));
            }
            for (j, r) in targets {
                let changes = p.corner_consequences(s, corners[j], r);
                if changes.is_empty() {
                    continue;
                }
                found.push(raw(changes, vec![vec![c as i32, corners[i].0 as i32, corners[j].0 as i32, relation_code(r)], ints(&reasons)]));
            }
        }
    }
    found
}

/// Facts: the two cells.
fn adjacent_threes(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let g = &p.grid;
    let mut found = Vec::new();
    for a in 0..g.cell_count {
        if p.clues[a] != 3 {
            continue;
        }
        let (r, c) = g.position(a);
        for b in [g.cell_at(r as i64, c as i64 + 1), g.cell_at(r as i64 + 1, c as i64)].into_iter().flatten() {
            if p.clues[b] != 3 {
                continue;
            }
            let horizontal = b == a + 1;
            let shared = g.edge_between(a, b).unwrap();
            let outer_a = if horizontal { g.cell_edges[a][2] } else { g.cell_edges[a][0] };
            let outer_b = if horizontal { g.cell_edges[b][3] } else { g.cell_edges[b][1] };
            let mut targets = vec![outer_a, outer_b];
            if has_clue_outside(p, a, b) {
                targets.push(shared);
            }
            let lines = with(s, &targets, UNKNOWN);
            let along = g.horizontal(shared);
            let extensions: Vec<usize> = g.edge_vertices[shared].iter().flat_map(|&v| g.vertex_edges[v].iter().copied().filter(move |&e| e != shared && g.horizontal(e) == along)).collect();
            let crosses = with(s, &extensions, UNKNOWN);
            if lines.is_empty() && crosses.is_empty() {
                continue;
            }
            found.push(raw(set_all(&lines, LINE).into_iter().chain(set_all(&crosses, CROSS)).collect(), vec![vec![a as i32, b as i32]]));
        }
    }
    found
}

/// `hasClueOutside`.
fn has_clue_outside(p: &Slither, a: usize, b: usize) -> bool {
    let g = &p.grid;
    let rect: Vec<usize> = g.cell_edges[a].iter().chain(g.cell_edges[b].iter()).copied().collect();
    (0..g.cell_count).any(|c| c != a && c != b && p.clues[c] > 0 && g.cell_edges[c].iter().all(|e| !rect.contains(e)))
}

/// Facts: the two cells.
fn diagonal_threes(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let g = &p.grid;
    let mut found = Vec::new();
    for a in 0..g.cell_count {
        if p.clues[a] != 3 {
            continue;
        }
        let (r, c) = g.position(a);
        for dc in [1i64, -1] {
            let Some(b) = g.cell_at(r as i64 + 1, c as i64 + dc) else { continue };
            if p.clues[b] != 3 {
                continue;
            }
            let [a_top, _, a_left, a_right] = g.cell_edges[a];
            let [_, b_bottom, b_left, b_right] = g.cell_edges[b];
            let corners = if dc == 1 { [[a_top, a_left], [b_bottom, b_right]] } else { [[a_top, a_right], [b_bottom, b_left]] };
            let lines = with(s, &corners.concat(), UNKNOWN);
            let outward: Vec<usize> = corners
                .iter()
                .flat_map(|&[x, y]| {
                    let v = g.edge_vertices[x].into_iter().find(|v| g.edge_vertices[y].contains(v)).unwrap();
                    g.vertex_edges[v].iter().copied().filter(move |&e| e != x && e != y).collect::<Vec<_>>()
                })
                .collect();
            let crosses = with(s, &outward, UNKNOWN);
            if lines.is_empty() && crosses.is_empty() {
                continue;
            }
            found.push(raw(set_all(&lines, LINE).into_iter().chain(set_all(&crosses, CROSS)).collect(), vec![vec![a as i32, b as i32]]));
        }
    }
    found
}

/// `cornerChains`: from a corner whose relation is known, the corners it passes on to, in the order
/// reached, each with its relation and the corner it came from.
fn corner_chains(p: &Slither, cell: usize, corner: usize, relation: Relation) -> Vec<(usize, Relation, Option<usize>)> {
    let opposite = [3, 2, 1, 0];
    let g = &p.grid;
    let flip = |r: Relation| if r == Relation::Same { Relation::Diff } else { Relation::Same };
    let mut found: Vec<(usize, Relation, Option<usize>)> = vec![(cell * 4 + corner, relation, None)];
    let mut head = 0;
    while head < found.len() {
        let (at, here, _) = found[head];
        head += 1;
        let (c, k) = (at / 4, at % 4);
        let mut next = Vec::new();
        let clue = p.clues[c];
        if (1..=3).contains(&clue) {
            next.push((c * 4 + opposite[k], if clue == 2 { here } else { flip(here) }));
        }
        let vertex = p.corners(c)[k].0;
        if let Some(d) = g.vertex_cells[vertex].iter().copied().find(|&d| d != c && !g.cell_neighbors[c].contains(&d)) {
            next.push((d * 4 + opposite[k], here));
        }
        for (key, r) in next {
            if !found.iter().any(|(x, _, _)| *x == key) {
                found.push((key, r, Some(at)));
            }
        }
    }
    found
}

/// Facts: the point known, the point decided, the relations there and the clue there; the cells
/// of the clues passed along; the edges the known relation follows from.
fn diagonal_corners(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let mut found = Vec::new();
    for cell in 0..p.grid.cell_count {
        if !(1..=3).contains(&p.clues[cell]) {
            continue;
        }
        let corners = p.corners(cell);
        for corner in 0..4 {
            let Some((known, reasons)) = p.corner_relation(s, corners[corner]) else { continue };
            let chains = corner_chains(p, cell, corner, known);
            for &(at, relation, _) in &chains {
                let target = at / 4;
                let target_corner = p.corners(target)[at % 4];
                let mut chain: Vec<usize> = Vec::new();
                let mut k = Some(at);
                while let Some(key) = k {
                    if chain.last() != Some(&(key / 4)) {
                        chain.push(key / 4);
                    }
                    k = chains.iter().find(|(x, _, _)| *x == key).unwrap().2;
                }
                chain.reverse();
                let cells: Vec<usize> = chain.into_iter().filter(|&c| p.clues[c] >= 1).collect();
                if cells.len() < 2 {
                    continue;
                }
                let clue = p.clues[target];
                let mut changes = p.corner_consequences(s, target_corner, relation);
                if relation == Relation::Same && (clue == 1 || clue == 3) {
                    for e in with(s, &target_corner.1, UNKNOWN) {
                        if !changes.iter().any(|&(x, _)| x == e) {
                            changes.push((e, if clue == 1 { CROSS } else { LINE }));
                        }
                    }
                }
                if changes.is_empty() {
                    continue;
                }
                let facts = vec![vec![corners[corner].0 as i32, target_corner.0 as i32, relation_code(known), relation_code(relation), clue], ints(&cells), ints(&reasons)];
                found.push(raw(changes, facts));
            }
        }
    }
    found
}

/// Facts: whether there are other lines; the edges of the line.
fn avoid_small_loop(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let g = &p.grid;
    let mut components = Components::new(g, s);
    let groups = components.groups(g, s);
    let mut found = Vec::new();
    for e in 0..g.edge_count {
        if s[e] != UNKNOWN {
            continue;
        }
        let [u, v] = g.edge_vertices[e];
        if components.degree[u] != 1 || components.degree[v] != 1 {
            continue;
        }
        let root = components.find(u);
        if components.find(v) != root {
            continue;
        }
        let group = groups.iter().find(|(r, _, _)| *r == root).unwrap();
        let other_lines = groups.len() > 1;
        if !other_lines && would_satisfy_all(p, s, e) {
            continue;
        }
        found.push(raw(vec![(e, CROSS)], vec![vec![other_lines as i32], ints(&group.1)]));
    }
    found
}

fn would_satisfy_all(p: &Slither, s: &[u8], extra: usize) -> bool {
    (0..p.grid.cell_count).all(|c| p.clues[c] < 0 || p.grid.cell_edges[c].iter().filter(|&&e| s[e] == LINE || e == extra).count() as i32 == p.clues[c])
}

/// `sideWay`: the shortest way from a cell to another across decided edges, the cell numbered
/// as many as the cells being the outside of the board; its cells from the start, its edges from
/// the end.
fn side_way(p: &Slither, s: &[u8], from: usize, to: usize) -> Option<(Vec<usize>, Vec<usize>)> {
    let g = &p.grid;
    let outside = g.cell_count;
    let across = |cell: usize| -> Vec<(usize, usize)> {
        if cell == outside {
            (0..g.edge_count).filter(|&e| g.edge_cells[e].len() == 1 && s[e] != UNKNOWN).map(|e| (e, g.edge_cells[e][0])).collect()
        } else {
            g.cell_edges[cell].iter().copied().filter(|&e| s[e] != UNKNOWN).map(|e| (e, g.edge_cells[e].iter().copied().find(|&c| c != cell).unwrap_or(outside))).collect()
        }
    };
    let mut previous: Vec<Option<Option<(usize, usize)>>> = vec![None; outside + 1];
    previous[from] = Some(None);
    let mut queue = vec![from];
    let mut head = 0;
    while head < queue.len() && previous[to].is_none() {
        let at = queue[head];
        head += 1;
        for (e, next) in across(at) {
            if previous[next].is_some() {
                continue;
            }
            previous[next] = Some(Some((at, e)));
            queue.push(next);
        }
    }
    previous[to]?;
    let mut cells = Vec::new();
    let mut edges = Vec::new();
    let mut at = to;
    loop {
        cells.push(at);
        match previous[at].unwrap() {
            None => break,
            Some((back, e)) => {
                edges.push(e);
                at = back;
            }
        }
    }
    cells.reverse();
    Some((cells, edges))
}

/// Facts: whether the way crosses an odd number of lines, whether it goes outside; its cells
/// inside the board; its edges.
fn inside_outside(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let g = &p.grid;
    let outside = g.cell_count;
    let mut found = Vec::new();
    for e in 0..g.edge_count {
        if s[e] != UNKNOWN {
            continue;
        }
        let a = g.edge_cells[e][0];
        let b = g.edge_cells[e].get(1).copied().unwrap_or(outside);
        let Some((cells, edges)) = side_way(p, s, a, b) else { continue };
        let flipped = edges.iter().filter(|&&x| s[x] == LINE).count() % 2 == 1;
        let via = cells.contains(&outside);
        let inside: Vec<usize> = cells.into_iter().filter(|&c| c != outside).collect();
        found.push(raw(vec![(e, if flipped { LINE } else { CROSS })], vec![vec![flipped as i32, via as i32], ints(&inside), ints(&edges)]));
    }
    found
}

/// Facts: the points of the part, then the ends of lines in it.
fn pocket(p: &Slither, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let g = &p.grid;
    let mut components = Components::new(g, s);
    let ends_only: Vec<usize> = (0..g.vertex_count).filter(|&v| components.degree[v] == 1).collect();
    let mut ends = Vec::new();
    for (i, &a) in ends_only.iter().enumerate() {
        for &b in &ends_only[i + 1..] {
            if components.find(a) == components.find(b) {
                ends.push((a, b));
            }
        }
    }
    let beyond = |v: usize, e: usize| g.edge_vertices[e].into_iter().find(|&w| w != v).unwrap();
    let graph: Vec<Vec<(usize, usize)>> = (0..g.vertex_count).map(|v| g.vertex_edges[v].iter().map(|&e| (e, beyond(v, e))).collect()).collect();
    pockets(&graph, s, &ends, |v| components.degree[v] < 2, |_| false)
        .into_iter()
        .map(|pocket| raw(set_all(&pocket.links, pocket.value), vec![ints(&pocket.room), ints(&pocket.ends)]))
        .collect()
}

/// In the order of `slitherTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 24] = [
    "slither.zero",
    "slither.shape-03",
    "slither.shape-diagonal-03",
    "slither.cell-satisfied",
    "slither.cell-needs-all",
    "slither.shape-edge-02",
    "slither.shape-corner-30",
    "slither.shape-corner-10",
    "slither.vertex-full",
    "slither.dead-end",
    "slither.extend",
    "slither.shape-edge-11",
    "slither.corner-1",
    "slither.corner-3",
    "slither.corner-entry-1",
    "slither.corner-entry-3",
    "slither.last-line-corner",
    "slither.two-corners",
    "slither.adjacent-33",
    "slither.diagonal-33",
    "slither.diagonal-corners",
    "slither.avoid-small-loop",
    "slither.pocket",
    "slither.inside-outside",
];

const TECHNIQUES: [Technique<Slither>; 24] = [
    Technique { difficulty: 1, merges: false, find: zero },
    Technique { difficulty: 2, merges: false, find: shape_03 },
    Technique { difficulty: 2, merges: false, find: shape_diagonal_03 },
    Technique { difficulty: 2, merges: false, find: cell_satisfied },
    Technique { difficulty: 2, merges: false, find: cell_needs_all },
    Technique { difficulty: 3, merges: false, find: shape_edge_02 },
    Technique { difficulty: 3, merges: false, find: shape_corner_30 },
    Technique { difficulty: 3, merges: false, find: shape_corner_10 },
    Technique { difficulty: 3, merges: false, find: vertex_full },
    Technique { difficulty: 3, merges: false, find: dead_end },
    Technique { difficulty: 3, merges: false, find: extend },
    Technique { difficulty: 4, merges: false, find: shape_edge_11 },
    Technique { difficulty: 4, merges: false, find: corner_1 },
    Technique { difficulty: 4, merges: false, find: corner_3 },
    Technique { difficulty: 4, merges: false, find: corner_entry_1 },
    Technique { difficulty: 4, merges: false, find: corner_entry_3 },
    Technique { difficulty: 4, merges: false, find: last_line_corner },
    Technique { difficulty: 5, merges: false, find: two_corners },
    Technique { difficulty: 5, merges: false, find: adjacent_threes },
    Technique { difficulty: 5, merges: false, find: diagonal_threes },
    Technique { difficulty: 6, merges: false, find: diagonal_corners },
    Technique { difficulty: 6, merges: false, find: avoid_small_loop },
    Technique { difficulty: 6, merges: false, find: pocket },
    Technique { difficulty: 7, merges: false, find: inside_outside },
];

impl Puzzle for Slither {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.edges).is_some()
    }

    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let components = Components::new(&self.grid, &s.edges);
        let keyed: Vec<(usize, Vec<f64>)> = (0..self.grid.edge_count).filter(|&e| s.edges[e] == UNKNOWN).map(|e| (e, self.candidate_info(&s.edges, &components, e).0)).collect();
        sort_by_key(keyed).into_iter().map(|e| Candidate { layer: EDGES, index: e, values: vec![LINE, CROSS] }).collect()
    }
}
