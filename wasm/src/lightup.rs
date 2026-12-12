//! Light Up (美術館): the techniques of `src/puzzles/lightup/techniques.ts`, finding what they decide
//! and the numbers their explanations tell, and the rules the board breaks.

use crate::engine::{cell, Candidate, Puzzle, Raw, State, Technique};

const UNKNOWN: u8 = 0;
const LIGHT: u8 = 1;
const NONE: u8 = 2;

pub struct LightUp {
    /// -1 for a white cell, -2 for a black cell without a number, otherwise the number.
    clues: Vec<i32>,
    neighbors: Vec<Vec<usize>>,
    /// Per white cell, the white cells it sees along its row and column.
    sight: Vec<Vec<usize>>,
}

/// The rules a board may break at once, as `BrokenRule`, numbered in its order.
pub const LIT_EACH_OTHER: i32 = 0;
pub const TOO_MANY: i32 = 1;
pub const TOO_FEW: i32 = 2;
pub const DARK: i32 = 3;

impl LightUp {
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>) -> LightUp {
        let at = |r: usize, c: usize| r * cols + c;
        let mut neighbors = Vec::new();
        let mut sight = Vec::new();
        for r in 0..rows {
            for c in 0..cols {
                let mut n = Vec::new();
                if r > 0 {
                    n.push(at(r - 1, c));
                }
                if r + 1 < rows {
                    n.push(at(r + 1, c));
                }
                if c > 0 {
                    n.push(at(r, c - 1));
                }
                if c + 1 < cols {
                    n.push(at(r, c + 1));
                }
                neighbors.push(n);
                let mut seen = Vec::new();
                if clues[at(r, c)] == -1 {
                    for (dr, dc) in [(-1i64, 0i64), (1, 0), (0, -1), (0, 1)] {
                        let (mut y, mut x) = (r as i64 + dr, c as i64 + dc);
                        while y >= 0 && y < rows as i64 && x >= 0 && x < cols as i64 {
                            let other = at(y as usize, x as usize);
                            if clues[other] != -1 {
                                break;
                            }
                            seen.push(other);
                            y += dr;
                            x += dc;
                        }
                    }
                }
                sight.push(seen);
            }
        }
        LightUp { clues, neighbors, sight }
    }

    fn count(&self) -> usize {
        self.clues.len()
    }

    fn is_wall(&self, c: usize) -> bool {
        self.clues[c] != -1
    }

    fn is_lit(&self, s: &[u8], c: usize) -> bool {
        s[c] == LIGHT || self.sight[c].iter().any(|&x| s[x] == LIGHT)
    }

    fn around(&self, c: usize) -> impl Iterator<Item = usize> + '_ {
        self.neighbors[c].iter().copied().filter(move |&n| !self.is_wall(n))
    }

    fn open(&self, s: &[u8], c: usize) -> bool {
        !self.is_wall(c) && s[c] == UNKNOWN && !self.is_lit(s, c)
    }

    fn lighters(&self, s: &[u8], c: usize) -> Vec<usize> {
        std::iter::once(c).chain(self.sight[c].iter().copied()).filter(|&x| self.open(s, x)).collect()
    }

    fn lights_around(&self, s: &[u8], c: usize) -> i32 {
        self.around(c).filter(|&n| s[n] == LIGHT).count() as i32
    }

    fn lit(&self, s: &[u8]) -> Vec<bool> {
        let mut lit = vec![false; self.count()];
        for c in 0..self.count() {
            if s[c] == LIGHT {
                lit[c] = true;
                for &x in &self.sight[c] {
                    lit[x] = true;
                }
            }
        }
        lit
    }

    /// The rule the board breaks at once and where, as `brokenBy`.
    pub fn broken_by(&self, s: &[u8]) -> Option<(i32, Vec<usize>)> {
        let n = self.count();
        for c in 0..n {
            if s[c] == LIGHT {
                if let Some(&other) = self.sight[c].iter().find(|&&x| s[x] == LIGHT) {
                    return Some((LIT_EACH_OTHER, vec![c, other]));
                }
            }
        }
        let lit = self.lit(s);
        let free = |x: usize| !self.is_wall(x) && s[x] == UNKNOWN && !lit[x];
        for c in 0..n {
            let clue = self.clues[c];
            if clue < 0 {
                continue;
            }
            let lights = self.lights_around(s, c);
            if lights > clue {
                return Some((TOO_MANY, vec![c]));
            }
            if lights + (self.around(c).filter(|&x| free(x)).count() as i32) < clue {
                return Some((TOO_FEW, vec![c]));
            }
        }
        (0..n)
            .find(|&c| !self.is_wall(c) && !lit[c] && !free(c) && !self.sight[c].iter().any(|&x| free(x)))
            .map(|c| (DARK, vec![c]))
    }

    /// Why a cell is worth assuming, as `assumptionInfo`: its key, then the number next to it with
    /// its ways to place the lights, or the cell it lights with the places that can light it.
    pub fn candidate_info(&self, s: &[u8], cell: usize) -> (Vec<f64>, Vec<i32>) {
        let mut best: Option<(f64, usize)> = None;
        for &n in &self.neighbors[cell] {
            if self.clues[n] <= 0 {
                continue;
            }
            let need = self.clues[n] - self.lights_around(s, n);
            let places = self.around(n).filter(|&c| self.open(s, c)).count() as i64;
            if need <= 0 {
                continue;
            }
            let ways = choose(places, need as i64);
            if best.map_or(true, |(w, _)| ways < w) {
                best = Some((ways, n));
            }
        }
        if let Some((ways, n)) = best {
            return (vec![0.0, ways], vec![0, n as i32, ways as i32]);
        }
        let mut lit: Option<(usize, usize)> = None;
        for c in std::iter::once(cell).chain(self.sight[cell].iter().copied()) {
            if self.is_lit(s, c) {
                continue;
            }
            let lighters = self.lighters(s, c).len();
            if lit.map_or(true, |(_, l)| lighters < l) {
                lit = Some((c, lighters));
            }
        }
        match lit {
            Some((c, l)) => (vec![1.0, l as f64], vec![1, c as i32, l as i32]),
            None => (vec![2.0], vec![2]),
        }
    }
}

fn choose(n: i64, k: i64) -> f64 {
    let mut result = 1.0;
    for i in 1..=k {
        result = result * (n - k + i) as f64 / i as f64;
    }
    result
}

fn raw(changes: Vec<(usize, u8)>, reasons: &[usize], facts: Vec<Vec<i32>>) -> Raw {
    Raw {
        changes: changes.into_iter().map(|(c, v)| cell(c, v)).collect(),
        reasons: reasons.iter().map(|&c| cell(c, 0)).collect(),
        facts,
    }
}

fn ints(cells: &[usize]) -> Vec<i32> {
    cells.iter().map(|&c| c as i32).collect()
}

/// Facts: the 0.
fn zero(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    (0..p.count())
        .filter(|&c| p.clues[c] == 0)
        .filter_map(|c| {
            let cells: Vec<(usize, u8)> = p.around(c).filter(|&n| s[n] == UNKNOWN).map(|n| (n, NONE)).collect();
            (!cells.is_empty()).then(|| raw(cells, &[c], vec![vec![c as i32]]))
        })
        .collect()
}

/// Facts: the light.
fn seen(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    (0..p.count())
        .filter(|&c| s[c] == LIGHT)
        .filter_map(|c| {
            let cells: Vec<(usize, u8)> = p.sight[c].iter().copied().filter(|&x| s[x] == UNKNOWN).map(|x| (x, NONE)).collect();
            (!cells.is_empty()).then(|| raw(cells, &[c], vec![vec![c as i32]]))
        })
        .collect()
}

/// Facts: the number, the lights around it.
fn number_full(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for c in 0..p.count() {
        let clue = p.clues[c];
        if clue <= 0 {
            continue;
        }
        let lights = p.lights_around(s, c);
        let rest: Vec<(usize, u8)> = p.around(c).filter(|&n| s[n] == UNKNOWN).map(|n| (n, NONE)).collect();
        if lights == clue && !rest.is_empty() {
            found.push(raw(rest, &[c], vec![vec![c as i32, lights]]));
        }
    }
    found
}

/// Facts: the number, the lights it needs.
fn number_needs_all(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for c in 0..p.count() {
        let clue = p.clues[c];
        if clue <= 0 {
            continue;
        }
        let need = clue - p.lights_around(s, c);
        let places: Vec<usize> = p.around(c).filter(|&n| p.open(s, n)).collect();
        if need > 0 && places.len() as i32 == need {
            found.push(raw(places.into_iter().map(|n| (n, LIGHT)).collect(), &[c], vec![vec![c as i32, need]]));
        }
    }
    found
}

/// Facts: the cell to light.
fn only_lighter(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    let mut done = vec![false; p.count()];
    for c in 0..p.count() {
        if p.is_wall(c) || s[c] == LIGHT || p.sight[c].iter().any(|&x| s[x] == LIGHT) {
            continue;
        }
        let places = p.lighters(s, c);
        if places.len() != 1 || done[places[0]] {
            continue;
        }
        done[places[0]] = true;
        found.push(raw(vec![(places[0], LIGHT)], &[c], vec![vec![c as i32]]));
    }
    found
}

/// Facts: the number, the lights it needs; the places left for them.
fn number_diagonal(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for c in 0..p.count() {
        let clue = p.clues[c];
        if clue <= 0 {
            continue;
        }
        let cells: Vec<usize> = p.around(c).collect();
        let need = clue - p.lights_around(s, c);
        let places: Vec<usize> = cells.iter().copied().filter(|&n| p.open(s, n)).collect();
        if need <= 0 {
            continue;
        }
        let mut nearby: Vec<usize> = Vec::new();
        for &q in &places {
            for &d in &p.sight[q] {
                if !cells.contains(&d) && p.open(s, d) && !nearby.contains(&d) {
                    nearby.push(d);
                }
            }
        }
        for d in nearby {
            let left: Vec<usize> = places.iter().copied().filter(|q| !p.sight[d].contains(q)).collect();
            if left.len() as i32 >= need {
                continue;
            }
            found.push(raw(vec![(d, NONE)], &[c], vec![vec![c as i32, need], ints(&left)]));
        }
    }
    found
}

/// Facts: the cell left dark; the places that could light it.
fn leaves_dark(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    let dark: Vec<usize> = (0..p.count()).filter(|&c| !p.is_wall(c) && !p.is_lit(s, c)).collect();
    let mut shone = vec![false; p.count()];
    for d in 0..p.count() {
        if !p.open(s, d) {
            continue;
        }
        shone[d] = true;
        for &x in &p.sight[d] {
            shone[x] = true;
        }
        let left = dark.iter().copied().find(|&x| !shone[x] && p.lighters(s, x).iter().all(|&l| shone[l]));
        shone[d] = false;
        for &x in &p.sight[d] {
            shone[x] = false;
        }
        if let Some(x) = left {
            found.push(raw(vec![(d, NONE)], &[x], vec![vec![x as i32], ints(&p.lighters(s, x))]));
        }
    }
    found
}

fn combinations(cells: &[usize], k: usize) -> Vec<Vec<usize>> {
    if k == 0 {
        return vec![vec![]];
    }
    if cells.len() < k {
        return vec![];
    }
    let mut result: Vec<Vec<usize>> = combinations(&cells[1..], k - 1)
        .into_iter()
        .map(|mut c| {
            c.insert(0, cells[0]);
            c
        })
        .collect();
    result.extend(combinations(&cells[1..], k));
    result
}

/// Facts: the number, the ways, the ways kept; the places around it; then per way breaking a
/// rule, the rule, the number of cells where, those cells and the lights of the way.
fn number_placements(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for c in 0..p.count() {
        let clue = p.clues[c];
        if clue <= 0 {
            continue;
        }
        let need = clue - p.lights_around(s, c);
        let places: Vec<usize> = p.around(c).filter(|&n| p.open(s, n)).collect();
        if need <= 0 || places.len() as i32 <= need {
            continue;
        }
        let ways = combinations(&places, need as usize);
        let mut kept: Vec<&Vec<usize>> = Vec::new();
        let mut cases: Vec<Vec<i32>> = Vec::new();
        let mut board = s.to_vec();
        for lights in &ways {
            for &q in &places {
                board[q] = if lights.contains(&q) { LIGHT } else { NONE };
            }
            match p.broken_by(&board) {
                None => kept.push(lights),
                Some((rule, at)) => {
                    let mut case = vec![rule, at.len() as i32];
                    case.extend(ints(&at));
                    case.extend(ints(lights));
                    cases.push(case);
                }
            }
            for &q in &places {
                board[q] = s[q];
            }
        }
        if kept.is_empty() || kept.len() == ways.len() {
            continue;
        }
        let lights: Vec<usize> = places.iter().copied().filter(|q| kept.iter().all(|w| w.contains(q))).collect();
        let none: Vec<usize> = places.iter().copied().filter(|q| kept.iter().all(|w| !w.contains(q))).collect();
        if lights.is_empty() && none.is_empty() {
            continue;
        }
        let changes = lights.into_iter().map(|q| (q, LIGHT)).chain(none.into_iter().map(|q| (q, NONE))).collect();
        let mut facts = vec![vec![c as i32, ways.len() as i32, kept.len() as i32], ints(&places)];
        facts.extend(cases);
        found.push(raw(changes, &[c], facts));
    }
    found
}

/// In the order of `lightUpTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 8] = [
    "lightup.zero",
    "lightup.seen",
    "lightup.number-full",
    "lightup.number-needs-all",
    "lightup.only-lighter",
    "lightup.number-diagonal",
    "lightup.leaves-dark",
    "lightup.number-placements",
];

const TECHNIQUES: [Technique<LightUp>; 8] = [
    Technique { difficulty: 1, merges: false, find: zero },
    Technique { difficulty: 1, merges: true, find: seen },
    Technique { difficulty: 2, merges: false, find: number_full },
    Technique { difficulty: 2, merges: false, find: number_needs_all },
    Technique { difficulty: 3, merges: false, find: only_lighter },
    Technique { difficulty: 4, merges: false, find: number_diagonal },
    Technique { difficulty: 4, merges: false, find: leaves_dark },
    Technique { difficulty: 5, merges: false, find: number_placements },
];

impl Puzzle for LightUp {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.cells).is_some()
    }

    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let mut keyed: Vec<(usize, Vec<f64>)> = (0..self.count()).filter(|&c| self.open(&s.cells, c)).map(|c| (c, self.candidate_info(&s.cells, c).0)).collect();
        keyed.sort_by(|a, b| {
            for i in 0..a.1.len().max(b.1.len()) {
                let d = a.1.get(i).copied().unwrap_or(0.0) - b.1.get(i).copied().unwrap_or(0.0);
                if d != 0.0 {
                    return d.partial_cmp(&0.0).unwrap();
                }
            }
            std::cmp::Ordering::Equal
        });
        keyed.into_iter().map(|(c, _)| Candidate { layer: crate::engine::CELLS, index: c, values: vec![LIGHT, NONE] }).collect()
    }
}
