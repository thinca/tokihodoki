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
        let grid = crate::grid::Grid::new(cols, rows);
        let sight = (0..grid.cell_count)
            .map(|cell| {
                let mut seen = Vec::new();
                if clues[cell] != -1 {
                    return seen;
                }
                let (r, c) = grid.position(cell);
                for (dr, dc) in [(-1i64, 0i64), (1, 0), (0, -1), (0, 1)] {
                    let (mut y, mut x) = (r as i64 + dr, c as i64 + dc);
                    while y >= 0 && y < rows as i64 && x >= 0 && x < cols as i64 {
                        let other = y as usize * cols + x as usize;
                        if clues[other] != -1 {
                            break;
                        }
                        seen.push(other);
                        y += dr;
                        x += dc;
                    }
                }
                seen
            })
            .collect();
        LightUp { clues, neighbors: grid.cell_neighbors, sight }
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

/// As `FEW_WAYS` of `src/puzzles/common.ts`.
const MOST_WAYS: usize = 3;

/// What a way to place lights leads to: the number whose marks are taken with it, if any, those
/// marks, and the board with them.
struct Outcome {
    number: Option<usize>,
    marks: Vec<(usize, u8)>,
    board: Vec<u8>,
}

impl Outcome {
    /// What the board shows of the cell, which takes no light where one shines on it.
    fn value(&self, p: &LightUp, c: usize) -> u8 {
        if self.board[c] == UNKNOWN && p.is_lit(&self.board, c) { NONE } else { self.board[c] }
    }
}

/// The boards a way leads to: with its lights alone, and with the marks around one number that
/// they fill, or leave just the places it needs.
fn outcomes(p: &LightUp, s: &[u8], way: &[(usize, u8)]) -> Vec<Outcome> {
    let mut board = s.to_vec();
    for &(c, v) in way {
        board[c] = v;
    }
    let state = State { cells: board.clone(), edges: vec![] };
    let following = number_full(p, &state).into_iter().chain(number_needs_all(p, &state)).map(|d| {
        let marks: Vec<(usize, u8)> = d.changes.iter().map(|ch| (ch.index as usize, ch.value)).filter(|&(c, v)| v == LIGHT || p.open(&board, c)).collect();
        let mut after = board.clone();
        for &(c, v) in &marks {
            after[c] = v;
        }
        Outcome { number: Some(d.facts[0][0] as usize), marks, board: after }
    });
    let following: Vec<Outcome> = following.filter(|o| !o.marks.is_empty()).collect();
    std::iter::once(Outcome { number: None, marks: vec![], board }).chain(following).collect()
}

/// Compares the ways, each with what one number near its lights makes of it. The changes are what
/// a way of each left shares, and per way there follow: the rule it breaks or -1; where; the
/// number taken with it, if any; its lights; its other marks as pairs of a cell and a value, those
/// of that number.
fn followed_ways(p: &LightUp, s: &[u8], ways: &[Vec<(usize, u8)>]) -> Option<(Vec<(usize, u8)>, Vec<Vec<i32>>, usize)> {
    let all: Vec<Vec<Outcome>> = ways.iter().map(|way| outcomes(p, s, way)).collect();
    let broken: Vec<Option<(usize, i32, Vec<usize>)>> =
        all.iter().map(|list| list.iter().enumerate().find_map(|(i, o)| p.broken_by(&o.board).map(|(rule, at)| (i, rule, at)))).collect();
    let kept: Vec<&Vec<Outcome>> = all.iter().zip(&broken).filter(|(_, b)| b.is_none()).map(|(list, _)| list).collect();
    if kept.is_empty() {
        return None;
    }
    let reaching = |c: usize, v: u8| -> Option<Vec<usize>> { kept.iter().map(|list| list.iter().position(|o| o.value(p, c) == v)).collect() };
    let sharing = |taken: &[usize]| -> Vec<(usize, u8)> {
        let after: Vec<&Outcome> = kept.iter().zip(taken).map(|(list, &i)| &list[i]).collect();
        (0..p.count()).filter(|&c| p.open(s, c)).map(|c| (c, after[0].value(p, c))).filter(|&(c, v)| v != UNKNOWN && after.iter().all(|o| o.value(p, c) == v)).collect()
    };
    let mut choices: Vec<Vec<usize>> = Vec::new();
    for taken in (0..p.count()).filter(|&c| p.open(s, c)).flat_map(|c| [(c, LIGHT), (c, NONE)]).filter_map(|(c, v)| reaching(c, v)) {
        if !choices.contains(&taken) {
            choices.push(taken);
        }
    }
    let taken = choices.into_iter().min_by_key(|taken| (taken.iter().filter(|&&i| i > 0).count(), std::cmp::Reverse(sharing(taken).len())))?;
    let shared = sharing(&taken);
    let lights: Vec<usize> = shared.iter().filter(|&&(_, v)| v == LIGHT).map(|&(c, _)| c).collect();
    let changes = shared.into_iter().filter(|(c, _)| !lights.iter().any(|l| p.sight[*l].contains(c))).collect();
    let mut left = taken.into_iter();
    let told = ways
        .iter()
        .zip(&all)
        .zip(&broken)
        .flat_map(|((way, list), broken)| {
            let (i, rule, at) = broken.clone().unwrap_or_else(|| (left.next().unwrap(), -1, vec![]));
            let outcome = &list[i];
            let pairs = |marks: &[(usize, u8)]| marks.iter().flat_map(|&(c, v)| [c as i32, v as i32]).collect::<Vec<i32>>();
            [[vec![rule], ints(&at)].concat(), outcome.number.map_or(vec![], |n| vec![n as i32]), pairs(way), pairs(&outcome.marks)]
        })
        .collect();
    Some((changes, told, kept.len()))
}

/// Facts: the number, the ways, the ways kept; then those of `followed_ways`.
fn number_ways(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for c in 0..p.count() {
        let need = p.clues[c] - p.lights_around(s, c);
        let places: Vec<usize> = p.around(c).filter(|&n| p.open(s, n)).collect();
        if p.clues[c] <= 0 || need <= 0 || places.len() as i32 <= need {
            continue;
        }
        let ways: Vec<Vec<(usize, u8)>> =
            combinations(&places, need as usize).into_iter().map(|lights| places.iter().map(|&q| (q, if lights.contains(&q) { LIGHT } else { NONE })).collect()).collect();
        if ways.len() > MOST_WAYS {
            continue;
        }
        let Some((changes, told, kept)) = followed_ways(p, s, &ways) else { continue };
        let mut facts = vec![vec![c as i32, ways.len() as i32, kept as i32]];
        facts.extend(told);
        found.push(raw(changes, &[c], facts));
    }
    found
}

/// Facts: the cell to light, the ways, the ways kept; then those of `followed_ways`.
fn lighter_ways(p: &LightUp, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for c in 0..p.count() {
        if p.is_wall(c) || p.is_lit(s, c) {
            continue;
        }
        let ways: Vec<Vec<(usize, u8)>> = p.lighters(s, c).into_iter().map(|q| vec![(q, LIGHT)]).collect();
        if ways.len() < 2 || ways.len() > MOST_WAYS {
            continue;
        }
        let Some((changes, told, kept)) = followed_ways(p, s, &ways) else { continue };
        let mut facts = vec![vec![c as i32, ways.len() as i32, kept as i32]];
        facts.extend(told);
        found.push(raw(changes, &[c], facts));
    }
    found
}

/// In the order of `lightUpTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 10] = [
    "lightup.zero",
    "lightup.seen",
    "lightup.number-full",
    "lightup.number-needs-all",
    "lightup.only-lighter",
    "lightup.number-diagonal",
    "lightup.leaves-dark",
    "lightup.number-placements",
    "lightup.number-ways",
    "lightup.lighter-ways",
];

const TECHNIQUES: [Technique<LightUp>; 10] = [
    Technique { difficulty: 1, merges: false, find: zero },
    Technique { difficulty: 1, merges: true, find: seen },
    Technique { difficulty: 2, merges: false, find: number_full },
    Technique { difficulty: 2, merges: false, find: number_needs_all },
    Technique { difficulty: 3, merges: false, find: only_lighter },
    Technique { difficulty: 4, merges: false, find: number_diagonal },
    Technique { difficulty: 4, merges: false, find: leaves_dark },
    Technique { difficulty: 5, merges: false, find: number_placements },
    Technique { difficulty: 6, merges: false, find: number_ways },
    Technique { difficulty: 6, merges: false, find: lighter_ways },
];

impl Puzzle for LightUp {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.cells).is_some()
    }

    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let keyed: Vec<(usize, Vec<f64>)> = (0..self.count()).filter(|&c| self.open(&s.cells, c)).map(|c| (c, self.candidate_info(&s.cells, c).0)).collect();
        crate::engine::sort_by_key(keyed).into_iter().map(|c| Candidate { layer: crate::engine::CELLS, index: c, values: vec![LIGHT, NONE] }).collect()
    }
}
