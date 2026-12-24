//! Shikaku (四角に切れ): the techniques of `src/puzzles/shikaku/techniques.ts`, reasoning on the
//! rectangles each number can make, and the rules the board breaks.

use crate::engine::{edge, sort_by_key, Candidate, Puzzle, Raw, State, Technique, EDGES};
use crate::grid::Grid;

const UNKNOWN: u8 = 0;
const BORDER: u8 = 1;
const OPEN: u8 = 2;

pub struct Shikaku {
    grid: Grid,
    /// -1 for no clue, -2 for "?", otherwise the size of the rectangle.
    clues: Vec<i32>,
    clued: Counts,
}

/// A rectangle by its first and last rows and columns.
#[derive(Clone, Copy)]
struct Rect {
    top: usize,
    left: usize,
    bottom: usize,
    right: usize,
}

impl Rect {
    fn has(&self, (r, c): (usize, usize)) -> bool {
        self.top <= r && r <= self.bottom && self.left <= c && c <= self.right
    }

    fn holds(&self, other: &Rect) -> bool {
        self.has((other.top, other.left)) && self.has((other.bottom, other.right))
    }

    /// The smallest rectangle holding this one and a cell.
    fn with(&self, (r, c): (usize, usize)) -> Rect {
        Rect { top: self.top.min(r), left: self.left.min(c), bottom: self.bottom.max(r), right: self.right.max(c) }
    }

    fn cells(self, cols: usize) -> impl Iterator<Item = usize> {
        (self.top..=self.bottom).flat_map(move |r| (self.left..=self.right).map(move |c| r * cols + c))
    }
}

/// The rectangles of each clue, in the order of the clues.
type Rects = Vec<(usize, Vec<Rect>)>;

fn push_once(list: &mut Vec<usize>, value: usize) {
    if !list.contains(&value) {
        list.push(value);
    }
}

/// How many cells of a kind lie in any part of the board, told without going through them: a "?"
/// may make thousands of rectangles, each checked again at every step.
struct Counts {
    cols: usize,
    /// Per corner of the cells, those of the kind above it and to its left.
    before: Vec<usize>,
}

impl Counts {
    fn new(grid: &Grid, counts: impl Fn(usize) -> bool) -> Counts {
        let cols = grid.cols + 1;
        let mut before = vec![0; cols * (grid.rows + 1)];
        for cell in 0..grid.cell_count {
            let (r, c) = grid.position(cell);
            before[(r + 1) * cols + c + 1] = before[r * cols + c + 1] + before[(r + 1) * cols + c] - before[r * cols + c] + counts(cell) as usize;
        }
        Counts { cols, before }
    }

    fn within(&self, rows: std::ops::Range<usize>, cols: std::ops::Range<usize>) -> usize {
        let at = |r: usize, c: usize| self.before[r * self.cols + c];
        at(rows.end, cols.end) + at(rows.start, cols.start) - at(rows.start, cols.end) - at(rows.end, cols.start)
    }

    fn within_rect(&self, rect: &Rect) -> usize {
        self.within(rect.top..rect.bottom + 1, rect.left..rect.right + 1)
    }
}

/// The edges drawn on the board, counted by the cells below them and to the right of them.
struct Drawn {
    borders_above: Counts,
    borders_before: Counts,
    open_above: Counts,
    open_before: Counts,
}

impl Drawn {
    fn new(p: &Shikaku, s: &State) -> Drawn {
        let counted = |side: usize, value: u8| {
            Counts::new(&p.grid, |cell| {
                let e = p.grid.cell_edges[cell][side];
                p.inner(e) && s.edges[e] == value
            })
        };
        Drawn { borders_above: counted(0, BORDER), borders_before: counted(2, BORDER), open_above: counted(0, OPEN), open_before: counted(2, OPEN) }
    }

    /// Whether no border lies inside the rectangle and no edge without one around it.
    fn allows(&self, grid: &Grid, &Rect { top, left, bottom, right }: &Rect) -> bool {
        let (rows, cols) = (top..bottom + 1, left..right + 1);
        let (below, after) = ((bottom + 2).min(grid.rows), (right + 2).min(grid.cols));
        self.borders_above.within(top + 1..bottom + 1, cols.clone()) == 0
            && self.borders_before.within(rows.clone(), left + 1..right + 1) == 0
            && self.open_above.within(top..top + 1, cols.clone()) == 0
            && self.open_above.within(bottom + 1..below, cols) == 0
            && self.open_before.within(rows.clone(), left..left + 1) == 0
            && self.open_before.within(rows, right + 1..after) == 0
    }
}

impl Shikaku {
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>) -> Shikaku {
        let grid = Grid::new(cols, rows);
        let clued = Counts::new(&grid, |cell| clues[cell] != -1);
        Shikaku { grid, clues, clued }
    }

    fn inner(&self, e: usize) -> bool {
        self.grid.edge_cells[e].len() == 2
    }

    fn clue_cells(&self) -> Vec<usize> {
        (0..self.grid.cell_count).filter(|&c| self.clues[c] != -1).collect()
    }

    /// How many of the cells beside the edge lie in the rectangle: two where it is inside, one where it goes around.
    fn sides_in(&self, rect: &Rect, e: usize) -> usize {
        self.grid.edge_cells[e].iter().filter(|&&c| rect.has(self.grid.position(c))).count()
    }

    /// `edgesOf`: the edges between two cells of the rectangle, and those around it.
    fn edges_of(&self, rect: &Rect) -> (Vec<usize>, Vec<usize>) {
        let mut inside = Vec::new();
        let mut boundary = Vec::new();
        for c in rect.cells(self.grid.cols) {
            for &e in &self.grid.cell_edges[c] {
                if !self.inner(e) {
                    continue;
                }
                push_once(if self.sides_in(rect, e) == 2 { &mut inside } else { &mut boundary }, e);
            }
        }
        (inside, boundary)
    }

    /// `rectsOf`.
    fn rects_of(&self, drawn: &Drawn, cell: usize) -> Vec<Rect> {
        let g = &self.grid;
        let (r, c) = g.position(cell);
        let size = self.clues[cell];
        let mut rects = Vec::new();
        for h in 1..=g.rows {
            for w in 1..=g.cols {
                if size >= 0 && (h * w) as i32 != size {
                    continue;
                }
                for top in (r + 1).saturating_sub(h)..=r.min(g.rows - h) {
                    for left in (c + 1).saturating_sub(w)..=c.min(g.cols - w) {
                        let rect = Rect { top, left, bottom: top + h - 1, right: left + w - 1 };
                        if self.clued.within_rect(&rect) == 1 && drawn.allows(g, &rect) {
                            rects.push(rect);
                        }
                    }
                }
            }
        }
        rects
    }

    fn basic_rects(&self, s: &State) -> Rects {
        let drawn = Drawn::new(self, s);
        self.clue_cells().into_iter().map(|k| (k, self.rects_of(&drawn, k))).collect()
    }

    /// Per cell, whether any of the rectangles covers it.
    fn covered(&self, rects: &[Rect]) -> Vec<bool> {
        let mut covered = vec![false; self.grid.cell_count];
        for rect in rects {
            for x in rect.cells(self.grid.cols) {
                covered[x] = true;
            }
        }
        covered
    }

    /// `coverers`: per cell, the clues some rectangle of which covers it.
    fn coverers(&self, rects: &Rects) -> Vec<Vec<usize>> {
        let mut owners = vec![Vec::new(); self.grid.cell_count];
        for (k, list) in rects {
            for (x, _) in self.covered(list).into_iter().enumerate().filter(|&(_, covered)| covered) {
                owners[x].push(*k);
            }
        }
        owners
    }

    /// `allRects`.
    fn all_rects(&self, s: &State) -> Rects {
        let mut rects = self.basic_rects(s);
        let mut changed = true;
        while changed {
            changed = false;
            let mut sure = vec![None; self.grid.cell_count];
            for (k, list) in &rects {
                for x in common(list).into_iter().flat_map(|shared| shared.cells(self.grid.cols)) {
                    sure[x] = Some(*k);
                }
            }
            let taken = Counts::new(&self.grid, |x| sure[x].is_some());
            let mut mine: Vec<Option<Rect>> = vec![None; self.grid.cell_count];
            for (x, owners) in self.coverers(&rects).iter().enumerate() {
                if let [k] = owners[..] {
                    let (r, c) = self.grid.position(x);
                    mine[k] = Some(mine[k].unwrap_or(Rect { top: r, left: c, bottom: r, right: c }).with((r, c)));
                }
            }
            for (k, list) in rects.iter_mut() {
                // Every rectangle of the clue holds the cells sure to be its own.
                let own = sure.iter().filter(|&&owner| owner == Some(*k)).count();
                let before = list.len();
                list.retain(|rect| taken.within_rect(rect) == own && mine[*k].is_none_or(|alone| rect.holds(&alone)));
                changed |= list.len() != before;
            }
        }
        rects
    }

    /// `consequences`: the edges the rectangles of a clue decide.
    fn consequences(&self, s: &State, rects: &[Rect]) -> Vec<(usize, u8)> {
        let Some(shared) = common(rects) else { return Vec::new() };
        let reach = self.covered(rects);
        let mut changes = Vec::new();
        for e in 0..self.grid.edge_count {
            let cells = &self.grid.edge_cells[e];
            if cells.len() != 2 || s.edges[e] != UNKNOWN {
                continue;
            }
            let (a, b) = (cells[0], cells[1]);
            let (sa, sb) = (shared.has(self.grid.position(a)), shared.has(self.grid.position(b)));
            if sa && sb {
                changes.push((e, OPEN));
            } else if (sa && !reach[b]) || (sb && !reach[a]) {
                changes.push((e, BORDER));
            }
        }
        changes
    }

    /// The rule the board breaks: a clue without a rectangle (0), or a cell no rectangle covers (1).
    pub fn broken_by(&self, s: &State) -> Option<(i32, usize)> {
        let rects = self.basic_rects(s);
        if let Some((k, _)) = rects.iter().find(|(_, list)| list.is_empty()) {
            return Some((0, *k));
        }
        let owners = self.coverers(&rects);
        owners.iter().position(|o| o.is_empty()).map(|c| (1, c))
    }

    /// `assumptionInfo`: the key, then whether a clue reaches the edge, that clue and its ways.
    fn candidate_info(&self, rects: &Rects, owners: &[Vec<usize>], e: usize) -> (Vec<f64>, Vec<i32>) {
        let mut near: Vec<usize> = Vec::new();
        for &c in &self.grid.edge_cells[e] {
            for &k in &owners[c] {
                push_once(&mut near, k);
            }
        }
        let best = near
            .iter()
            .map(|&k| (k, rects.iter().find(|(x, _)| *x == k).unwrap().1.len()))
            .fold(None, |best: Option<(usize, usize)>, (k, ways)| match best {
                Some((_, w)) if w <= ways => best,
                _ => Some((k, ways)),
            });
        match best {
            Some((k, ways)) => (vec![ways as f64], vec![1, k as i32, ways as i32]),
            None => (vec![f64::INFINITY], vec![0]),
        }
    }

    pub fn info_of(&self, s: &State, e: usize) -> Vec<i32> {
        let rects = self.all_rects(s);
        let owners = self.coverers(&rects);
        self.candidate_info(&rects, &owners, e).1
    }
}

/// `common`: the cells every one of the rectangles of a clue covers, of which the clue is one.
fn common(rects: &[Rect]) -> Option<Rect> {
    rects.iter().copied().reduce(|a, b| Rect { top: a.top.max(b.top), left: a.left.max(b.left), bottom: a.bottom.min(b.bottom), right: a.right.min(b.right) })
}

fn ints(cells: &[usize]) -> Vec<i32> {
    cells.iter().map(|&c| c as i32).collect()
}

fn shared_ints(p: &Shikaku, rects: &[Rect]) -> Vec<i32> {
    common(rects).into_iter().flat_map(|shared| shared.cells(p.grid.cols)).map(|c| c as i32).collect()
}

fn raw(changes: Vec<(usize, u8)>, reasons: &[usize], facts: Vec<Vec<i32>>) -> Raw {
    Raw {
        changes: changes.into_iter().map(|(e, v)| edge(e, v)).collect(),
        reasons: reasons.iter().map(|&c| crate::engine::cell(c, 0)).collect(),
        facts,
    }
}

/// Facts: the clue.
fn single_rect(p: &Shikaku, s: &State) -> Vec<Raw> {
    let mut found = Vec::new();
    for (k, rects) in p.basic_rects(s) {
        if rects.len() != 1 {
            continue;
        }
        let changes = p.consequences(s, &rects);
        if !changes.is_empty() {
            found.push(raw(changes, &[k], vec![vec![k as i32]]));
        }
    }
    found
}

/// Facts: the clue, its rectangles; the cells they all cover.
fn shared_cells(p: &Shikaku, s: &State) -> Vec<Raw> {
    let mut found = Vec::new();
    for (k, rects) in p.basic_rects(s) {
        if rects.len() < 2 {
            continue;
        }
        let changes = p.consequences(s, &rects);
        if !changes.is_empty() {
            found.push(raw(changes, &[k], vec![vec![k as i32, rects.len() as i32], shared_ints(p, &rects)]));
        }
    }
    found
}

/// Facts: the cell, the rectangles covering it; the clues they belong to.
fn covering_rects(p: &Shikaku, s: &State) -> Vec<Raw> {
    let rects = p.basic_rects(s);
    let mut found = Vec::new();
    for x in 0..p.grid.cell_count {
        if p.clues[x] != -1 {
            continue;
        }
        let at = p.grid.position(x);
        let covering: Vec<(usize, Rect)> = rects.iter().flat_map(|(k, list)| list.iter().filter(|r| r.has(at)).map(move |r| (*k, *r))).collect();
        let Some((_, first)) = covering.first() else { continue };
        let (inside, around) = p.edges_of(first);
        let alike = |edges: Vec<usize>, sides: usize| -> Vec<usize> {
            edges.into_iter().filter(|&e| s.edges[e] == UNKNOWN && covering.iter().all(|(_, r)| p.sides_in(r, e) == sides)).collect()
        };
        let (open, border) = (alike(inside, 2), alike(around, 1));
        if open.is_empty() && border.is_empty() {
            continue;
        }
        let mut clues = Vec::new();
        for (k, _) in &covering {
            push_once(&mut clues, *k);
        }
        let changes = open.into_iter().map(|e| (e, OPEN)).chain(border.into_iter().map(|e| (e, BORDER))).collect();
        found.push(raw(changes, &[x], vec![vec![x as i32, covering.len() as i32], ints(&clues)]));
    }
    found
}

/// Facts: the clue, its rectangles, those left; the cells all those left cover, if more than one.
fn claimed_cells(p: &Shikaku, s: &State) -> Vec<Raw> {
    let narrowed = p.all_rects(s);
    let mut found = Vec::new();
    for ((k, rects), (_, all)) in narrowed.iter().zip(p.basic_rects(s)) {
        if rects.is_empty() || rects.len() == all.len() {
            continue;
        }
        let changes = p.consequences(s, rects);
        if changes.is_empty() {
            continue;
        }
        let shared = if rects.len() == 1 { vec![] } else { shared_ints(p, rects) };
        found.push(raw(changes, &[*k], vec![vec![*k as i32, all.len() as i32, rects.len() as i32], shared]));
    }
    found
}

/// Facts: the clues of the cells on either side.
fn owners_apart(p: &Shikaku, s: &State) -> Vec<Raw> {
    let mut owner = vec![None; p.grid.cell_count];
    for (k, rects) in &p.all_rects(s) {
        for x in common(rects).into_iter().flat_map(|shared| shared.cells(p.grid.cols)) {
            owner[x] = Some(*k);
        }
    }
    let mut found = Vec::new();
    for e in 0..p.grid.edge_count {
        let cells = &p.grid.edge_cells[e];
        if cells.len() != 2 || s.edges[e] != UNKNOWN {
            continue;
        }
        let (Some(a), Some(b)) = (owner[cells[0]], owner[cells[1]]) else { continue };
        if a == b {
            continue;
        }
        found.push(raw(vec![(e, BORDER)], cells, vec![vec![a as i32, b as i32]]));
    }
    found
}

/// In the order of `shikakuTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 5] = ["shikaku.single-rect", "shikaku.shared-cells", "shikaku.covering-rects", "shikaku.claimed-cells", "shikaku.owners-apart"];

const TECHNIQUES: [Technique<Shikaku>; 5] = [
    Technique { difficulty: 1, merges: false, find: single_rect },
    Technique { difficulty: 2, merges: false, find: shared_cells },
    Technique { difficulty: 3, merges: false, find: covering_rects },
    Technique { difficulty: 3, merges: false, find: claimed_cells },
    Technique { difficulty: 3, merges: false, find: owners_apart },
];

impl Puzzle for Shikaku {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(s).is_some()
    }

    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let rects = self.all_rects(s);
        let owners = self.coverers(&rects);
        let keyed: Vec<(usize, Vec<f64>)> = (0..self.grid.edge_count)
            .filter(|&e| self.inner(e) && s.edges[e] == UNKNOWN)
            .map(|e| (e, self.candidate_info(&rects, &owners, e).0))
            .collect();
        sort_by_key(keyed).into_iter().map(|e| Candidate { layer: EDGES, index: e, values: vec![BORDER, OPEN] }).collect()
    }
}
