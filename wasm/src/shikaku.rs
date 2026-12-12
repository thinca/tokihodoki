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
}

#[derive(Clone)]
struct Rect {
    cells: Vec<usize>,
}

impl Rect {
    fn has(&self, cell: usize) -> bool {
        self.cells.contains(&cell)
    }
}

/// The rectangles of each clue, in the order of the clues.
type Rects = Vec<(usize, Vec<Rect>)>;

fn push_once(list: &mut Vec<usize>, value: usize) {
    if !list.contains(&value) {
        list.push(value);
    }
}

impl Shikaku {
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>) -> Shikaku {
        Shikaku { grid: Grid::new(cols, rows), clues }
    }

    fn inner(&self, e: usize) -> bool {
        self.grid.edge_cells[e].len() == 2
    }

    fn clue_cells(&self) -> Vec<usize> {
        (0..self.grid.cell_count).filter(|&c| self.clues[c] != -1).collect()
    }

    /// `edgesOf`: the edges between two cells of the rectangle, and those around it.
    fn edges_of(&self, rect: &Rect) -> (Vec<usize>, Vec<usize>) {
        let mut inside = Vec::new();
        let mut boundary = Vec::new();
        for &c in &rect.cells {
            for &e in &self.grid.cell_edges[c] {
                if !self.inner(e) {
                    continue;
                }
                if self.grid.edge_cells[e].iter().all(|x| rect.has(*x)) {
                    push_once(&mut inside, e);
                } else {
                    push_once(&mut boundary, e);
                }
            }
        }
        (inside, boundary)
    }

    /// `rectsOf`.
    fn rects_of(&self, s: &State, cell: usize) -> Vec<Rect> {
        let g = &self.grid;
        let (r, c) = g.position(cell);
        let size = self.clues[cell];
        let mut rects = Vec::new();
        for h in 1..=g.rows {
            for w in 1..=g.cols {
                if size >= 0 && (h * w) as i32 != size {
                    continue;
                }
                let mut top = (r + 1).saturating_sub(h);
                while top <= r && top + h <= g.rows {
                    let mut left = (c + 1).saturating_sub(w);
                    while left <= c && left + w <= g.cols {
                        let cells: Vec<usize> = (top..top + h).flat_map(|y| (left..left + w).map(move |x| y * g.cols + x)).collect();
                        let rect = Rect { cells };
                        let clean = !rect.cells.iter().any(|&x| x != cell && self.clues[x] != -1);
                        if clean {
                            let (inside, boundary) = self.edges_of(&rect);
                            if !inside.iter().any(|&e| s.edges[e] == BORDER) && !boundary.iter().any(|&e| s.edges[e] == OPEN) {
                                rects.push(rect);
                            }
                        }
                        left += 1;
                    }
                    top += 1;
                }
            }
        }
        rects
    }

    fn basic_rects(&self, s: &State) -> Rects {
        self.clue_cells().into_iter().map(|k| (k, self.rects_of(s, k))).collect()
    }

    /// `coverers`: per cell, the clues some rectangle of which covers it.
    fn coverers(&self, rects: &Rects) -> Vec<Vec<usize>> {
        let mut owners = vec![Vec::new(); self.grid.cell_count];
        for (k, list) in rects {
            let mut seen = Vec::new();
            for rect in list {
                for &x in &rect.cells {
                    push_once(&mut seen, x);
                }
            }
            for x in seen {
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
                for x in common(list) {
                    sure[x] = Some(*k);
                }
            }
            let owners = self.coverers(&rects);
            for (k, list) in rects.iter_mut() {
                let mine: Vec<usize> = (0..self.grid.cell_count).filter(|&x| owners[x].len() == 1 && owners[x][0] == *k).collect();
                let kept: Vec<Rect> = list
                    .iter()
                    .filter(|rect| rect.cells.iter().all(|&x| sure[x].unwrap_or(*k) == *k) && mine.iter().all(|&x| rect.has(x)))
                    .cloned()
                    .collect();
                if kept.len() != list.len() {
                    *list = kept;
                    changed = true;
                }
            }
        }
        rects
    }

    /// `consequences`: the edges the rectangles of a clue decide.
    fn consequences(&self, s: &State, rects: &[Rect]) -> Vec<(usize, u8)> {
        let sure = common(rects);
        let mut reach = vec![false; self.grid.cell_count];
        for rect in rects {
            for &x in &rect.cells {
                reach[x] = true;
            }
        }
        let mut changes = Vec::new();
        for e in 0..self.grid.edge_count {
            let cells = &self.grid.edge_cells[e];
            if cells.len() != 2 || s.edges[e] != UNKNOWN {
                continue;
            }
            let (a, b) = (cells[0], cells[1]);
            let (sa, sb) = (sure.contains(&a), sure.contains(&b));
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

/// `common`: the cells every one of the rectangles covers.
fn common(rects: &[Rect]) -> Vec<usize> {
    match rects.first() {
        None => vec![],
        Some(first) => first.cells.iter().copied().filter(|&x| rects.iter().all(|r| r.has(x))).collect(),
    }
}

fn ints(cells: &[usize]) -> Vec<i32> {
    cells.iter().map(|&c| c as i32).collect()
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
    for k in p.clue_cells() {
        let rects = p.rects_of(s, k);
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
    for k in p.clue_cells() {
        let rects = p.rects_of(s, k);
        if rects.len() < 2 {
            continue;
        }
        let changes = p.consequences(s, &rects);
        if !changes.is_empty() {
            found.push(raw(changes, &[k], vec![vec![k as i32, rects.len() as i32], ints(&common(&rects))]));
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
        let covering: Vec<(usize, &Rect)> = rects.iter().flat_map(|(k, list)| list.iter().filter(|r| r.has(x)).map(move |r| (*k, r))).collect();
        if covering.is_empty() {
            continue;
        }
        let sides: Vec<(Vec<usize>, Vec<usize>)> = covering.iter().map(|(_, r)| p.edges_of(r)).collect();
        let pending = |e: &usize| s.edges[*e] == UNKNOWN;
        let open: Vec<usize> = sides[0].0.iter().copied().filter(|e| pending(e) && sides.iter().all(|side| side.0.contains(e))).collect();
        let border: Vec<usize> = sides[0].1.iter().copied().filter(|e| pending(e) && sides.iter().all(|side| side.1.contains(e))).collect();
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
    for (k, rects) in &narrowed {
        let all = p.rects_of(s, *k);
        if rects.is_empty() || rects.len() == all.len() {
            continue;
        }
        let changes = p.consequences(s, rects);
        if changes.is_empty() {
            continue;
        }
        let shared = if rects.len() == 1 { vec![] } else { ints(&common(rects)) };
        found.push(raw(changes, &[*k], vec![vec![*k as i32, all.len() as i32, rects.len() as i32], shared]));
    }
    found
}

/// Facts: the clues of the cells on either side.
fn owners_apart(p: &Shikaku, s: &State) -> Vec<Raw> {
    let mut owner = vec![None; p.grid.cell_count];
    for (k, rects) in &p.all_rects(s) {
        for x in common(rects) {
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
