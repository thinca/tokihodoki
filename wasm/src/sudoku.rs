//! Sudoku (数独): the techniques of `src/puzzles/sudoku/techniques.ts`, the rules the board breaks
//! and the candidates to assume. Houses are numbered as there: rows, columns, then boxes.

use crate::engine::{cell, Candidate, Puzzle, Raw, State, Technique, CELLS};

const EMPTY: u8 = 0;
const ROW: u8 = 0;
const COLUMN: u8 = 1;
const BOX: u8 = 2;

struct House {
    kind: u8,
    cells: Vec<usize>,
}

pub struct Sudoku {
    size: usize,
    houses: Vec<House>,
    /// The houses of each cell.
    houses_of: Vec<Vec<usize>>,
    peers: Vec<Vec<usize>>,
}

fn ints(cells: &[usize]) -> Vec<i32> {
    cells.iter().map(|&c| c as i32).collect()
}

/// A placement a removal of candidates makes possible, as `placementAfter`: the cell, the digit,
/// and the house it is the only place of the digit in, if it is not the only digit of the cell.
struct Placement {
    cell: usize,
    digit: u8,
    house: Option<usize>,
}

impl Placement {
    fn facts(&self) -> Vec<i32> {
        self.house.map_or(vec![0], |h| vec![1, h as i32])
    }
}

impl Sudoku {
    pub fn new(size: usize, box_width: usize, box_height: usize) -> Sudoku {
        let mut houses = Vec::new();
        for r in 0..size {
            houses.push(House { kind: ROW, cells: (0..size).map(|c| r * size + c).collect() });
        }
        for c in 0..size {
            houses.push(House { kind: COLUMN, cells: (0..size).map(|r| r * size + c).collect() });
        }
        for br in (0..size).step_by(box_height) {
            for bc in (0..size).step_by(box_width) {
                let mut cells = Vec::new();
                for r in br..br + box_height {
                    for c in bc..bc + box_width {
                        cells.push(r * size + c);
                    }
                }
                houses.push(House { kind: BOX, cells });
            }
        }
        let mut houses_of = vec![Vec::new(); size * size];
        for (i, house) in houses.iter().enumerate() {
            for &c in &house.cells {
                houses_of[c].push(i);
            }
        }
        let peers = (0..size * size)
            .map(|cell| {
                let mut list = Vec::new();
                for &h in &houses_of[cell] {
                    for &c in &houses[h].cells {
                        if c != cell && !list.contains(&c) {
                            list.push(c);
                        }
                    }
                }
                list
            })
            .collect();
        Sudoku { size, houses, houses_of, peers }
    }

    /// `candidates`.
    fn candidates(&self, s: &[u8], cell: usize) -> Vec<u8> {
        if s[cell] != EMPTY {
            return vec![];
        }
        let mut used = vec![false; self.size + 1];
        for &p in &self.peers[cell] {
            used[s[p] as usize] = true;
        }
        (1..=self.size as u8).filter(|&d| !used[d as usize]).collect()
    }

    fn all_candidates(&self, s: &[u8]) -> Vec<Vec<u8>> {
        (0..s.len()).map(|c| self.candidates(s, c)).collect()
    }

    /// `placementAfter`, with the removal as cells and the digits taken out of each, in order.
    fn placement_after(&self, s: &[u8], cands: &[Vec<u8>], removal: &[(usize, Vec<u8>)]) -> Option<Placement> {
        let removed = |c: usize| removal.iter().find(|(x, _)| *x == c).map(|(_, ds)| ds.as_slice()).unwrap_or(&[]);
        let rest = |c: usize| -> Vec<u8> { cands[c].iter().copied().filter(|d| !removed(c).contains(d)).collect() };
        for (c, _) in removal {
            let left = rest(*c);
            if left.len() == 1 && cands[*c].len() > 1 {
                return Some(Placement { cell: *c, digit: left[0], house: None });
            }
        }
        let mut houses: Vec<usize> = Vec::new();
        for (c, _) in removal {
            for &h in &self.houses_of[*c] {
                if !houses.contains(&h) {
                    houses.push(h);
                }
            }
        }
        for h in houses {
            let house = &self.houses[h];
            let mut digits: Vec<u8> = Vec::new();
            for &c in &house.cells {
                for &d in removed(c) {
                    if !digits.contains(&d) {
                        digits.push(d);
                    }
                }
            }
            for digit in digits {
                if house.cells.iter().any(|&c| s[c] == digit) {
                    continue;
                }
                let places: Vec<usize> = house.cells.iter().copied().filter(|&c| rest(c).contains(&digit)).collect();
                if places.len() == 1 {
                    return Some(Placement { cell: places[0], digit, house: Some(h) });
                }
            }
        }
        None
    }

    /// The rule the board breaks: a digit twice in a house (0, the house, the digit, the cells), a
    /// cell without a candidate (1, the cell), or a digit without a place in a house (2, the house,
    /// the digit), as `findContradiction`.
    pub fn broken_by(&self, s: &[u8]) -> Option<Vec<i32>> {
        for (h, house) in self.houses.iter().enumerate() {
            let mut digits: Vec<(u8, Vec<usize>)> = Vec::new();
            for &c in &house.cells {
                if s[c] == EMPTY {
                    continue;
                }
                match digits.iter_mut().find(|(d, _)| *d == s[c]) {
                    Some((_, cells)) => cells.push(c),
                    None => digits.push((s[c], vec![c])),
                }
            }
            if let Some((digit, cells)) = digits.into_iter().find(|(_, cells)| cells.len() > 1) {
                let mut v = vec![0, h as i32, digit as i32];
                v.extend(ints(&cells));
                return Some(v);
            }
        }
        for c in 0..s.len() {
            if s[c] == EMPTY && self.candidates(s, c).is_empty() {
                return Some(vec![1, c as i32]);
            }
        }
        for (h, house) in self.houses.iter().enumerate() {
            for digit in 1..=self.size as u8 {
                if house.cells.iter().any(|&c| s[c] == digit) {
                    continue;
                }
                if !house.cells.iter().any(|&c| self.candidates(s, c).contains(&digit)) {
                    return Some(vec![2, h as i32, digit as i32]);
                }
            }
        }
        None
    }
}

fn raw(placement: (usize, u8), facts: Vec<Vec<i32>>) -> Raw {
    Raw { changes: vec![cell(placement.0, placement.1)], reasons: vec![], facts }
}

/// Facts: the house, the digit.
fn full_house(p: &Sudoku, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (h, house) in p.houses.iter().enumerate() {
        let empties: Vec<usize> = house.cells.iter().copied().filter(|&c| s[c] == EMPTY).collect();
        if empties.len() != 1 {
            continue;
        }
        let digit = (1..=p.size as u8).find(|d| !house.cells.iter().any(|&c| s[c] == *d)).unwrap();
        found.push(raw((empties[0], digit), vec![vec![h as i32, digit as i32]]));
    }
    found
}

/// `hiddenSingle`. Facts: the house, the digit; the other empty cells of the house.
fn hidden_single(p: &Sudoku, s: &State, kinds: &[u8]) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for (h, house) in p.houses.iter().enumerate() {
        if !kinds.contains(&house.kind) {
            continue;
        }
        let empties: Vec<usize> = house.cells.iter().copied().filter(|&c| s[c] == EMPTY).collect();
        for digit in 1..=p.size as u8 {
            if house.cells.iter().any(|&c| s[c] == digit) {
                continue;
            }
            let places: Vec<usize> = empties.iter().copied().filter(|&c| p.candidates(s, c).contains(&digit)).collect();
            if places.len() != 1 {
                continue;
            }
            let others: Vec<usize> = empties.iter().copied().filter(|&c| c != places[0]).collect();
            found.push(raw((places[0], digit), vec![vec![h as i32, digit as i32], ints(&others)]));
        }
    }
    found
}

fn hidden_single_box(p: &Sudoku, s: &State) -> Vec<Raw> {
    hidden_single(p, s, &[BOX])
}

fn hidden_single_line(p: &Sudoku, s: &State) -> Vec<Raw> {
    hidden_single(p, s, &[ROW, COLUMN])
}

/// Facts: none.
fn naked_single(p: &Sudoku, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    (0..s.len())
        .filter_map(|c| {
            let cands = p.candidates(s, c);
            (s[c] == EMPTY && cands.len() == 1).then(|| raw((c, cands[0]), vec![]))
        })
        .collect()
}

/// Facts: the house the digit is narrowed in, the house it leaves, the digit; the places; the
/// cells it leaves; how the placement follows.
fn locked_candidates(p: &Sudoku, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let cands = p.all_candidates(s);
    let mut found = Vec::new();
    for (si, source) in p.houses.iter().enumerate() {
        for (ti, target) in p.houses.iter().enumerate() {
            if si == ti || (source.kind == BOX) == (target.kind == BOX) {
                continue;
            }
            let overlap: Vec<usize> = source.cells.iter().copied().filter(|c| target.cells.contains(c)).collect();
            if overlap.is_empty() {
                continue;
            }
            for digit in 1..=p.size as u8 {
                let places: Vec<usize> = source.cells.iter().copied().filter(|&c| cands[c].contains(&digit)).collect();
                if places.len() < 2 || !places.iter().all(|c| overlap.contains(c)) {
                    continue;
                }
                let removed: Vec<usize> = target.cells.iter().copied().filter(|&c| !overlap.contains(&c) && cands[c].contains(&digit)).collect();
                if removed.is_empty() {
                    continue;
                }
                let removal: Vec<(usize, Vec<u8>)> = removed.iter().map(|&c| (c, vec![digit])).collect();
                let Some(placement) = p.placement_after(s, &cands, &removal) else { continue };
                let facts = vec![vec![si as i32, ti as i32, digit as i32], ints(&places), ints(&removed), placement.facts()];
                found.push(raw((placement.cell, placement.digit), facts));
            }
        }
    }
    found
}

/// Facts: the house, the two digits; the two cells; how the placement follows.
fn hidden_pair(p: &Sudoku, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let cands = p.all_candidates(s);
    let mut found = Vec::new();
    for (h, house) in p.houses.iter().enumerate() {
        if house.cells.iter().filter(|&&c| s[c] == EMPTY).count() <= 2 {
            continue;
        }
        let places_of: Vec<(u8, Vec<usize>)> = (1..=p.size as u8)
            .filter_map(|digit| {
                let places: Vec<usize> = house.cells.iter().copied().filter(|&c| cands[c].contains(&digit)).collect();
                (places.len() == 2).then_some((digit, places))
            })
            .collect();
        for (i, (a, cells)) in places_of.iter().enumerate() {
            for (b, places) in &places_of[i + 1..] {
                if places != cells {
                    continue;
                }
                let removal: Vec<(usize, Vec<u8>)> = cells.iter().map(|&c| (c, cands[c].iter().copied().filter(|d| d != a && d != b).collect())).collect();
                if removal.iter().all(|(_, ds)| ds.is_empty()) {
                    continue;
                }
                let Some(placement) = p.placement_after(s, &cands, &removal) else { continue };
                let facts = vec![vec![h as i32, *a as i32, *b as i32], ints(cells), placement.facts()];
                found.push(raw((placement.cell, placement.digit), facts));
            }
        }
    }
    found
}

/// Facts: the lines (0 columns, 1 rows), the digit, the two lines; the corners; the cells it
/// leaves; how the placement follows.
fn x_wing(p: &Sudoku, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let cands = p.all_candidates(s);
    let mut found = Vec::new();
    for (k, (kind, cross)) in [(COLUMN, ROW), (ROW, COLUMN)].into_iter().enumerate() {
        let lines: Vec<&House> = p.houses.iter().filter(|h| h.kind == kind).collect();
        for digit in 1..=p.size as u8 {
            let pairs: Vec<Vec<usize>> = lines.iter().map(|line| line.cells.iter().copied().filter(|&c| cands[c].contains(&digit)).collect()).collect();
            for i in 0..lines.len() {
                for j in i + 1..lines.len() {
                    if pairs[i].len() != 2 || pairs[j].len() != 2 {
                        continue;
                    }
                    let cross_lines: Vec<&House> = pairs[i].iter().map(|c| p.houses.iter().find(|h| h.kind == cross && h.cells.contains(c)).unwrap()).collect();
                    if !pairs[j].iter().enumerate().all(|(n, c)| cross_lines[n].cells.contains(c)) {
                        continue;
                    }
                    let corners: Vec<usize> = pairs[i].iter().chain(pairs[j].iter()).copied().collect();
                    let removed: Vec<usize> = cross_lines.iter().flat_map(|h| h.cells.iter().copied()).filter(|&c| !corners.contains(&c) && cands[c].contains(&digit)).collect();
                    if removed.is_empty() {
                        continue;
                    }
                    let removal: Vec<(usize, Vec<u8>)> = removed.iter().map(|&c| (c, vec![digit])).collect();
                    let Some(placement) = p.placement_after(s, &cands, &removal) else { continue };
                    let facts = vec![vec![k as i32, digit as i32, i as i32, j as i32], ints(&corners), ints(&removed), placement.facts()];
                    found.push(raw((placement.cell, placement.digit), facts));
                }
            }
        }
    }
    found
}

/// Facts: the digit, the two houses with two places for it each, the house a place of one shares
/// with a place of the other; the places, those two in the middle; the cells it leaves; how the
/// placement follows. Placements in one of the four places come last, as they read less plainly.
fn linked_pairs(p: &Sudoku, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let cands = p.all_candidates(s);
    let mut found = Vec::new();
    for digit in 1..=p.size as u8 {
        let pairs: Vec<(usize, [usize; 2])> = p
            .houses
            .iter()
            .enumerate()
            .filter_map(|(h, house)| {
                let places: Vec<usize> = house.cells.iter().copied().filter(|&c| cands[c].contains(&digit)).collect();
                Some((h, places.try_into().ok()?))
            })
            .collect();
        for (i, &(ha, a)) in pairs.iter().enumerate() {
            for &(hb, b) in &pairs[i + 1..] {
                if a.iter().any(|c| b.contains(c)) {
                    continue;
                }
                for (far, near, next, end) in [(a[0], a[1], b[0], b[1]), (a[0], a[1], b[1], b[0]), (a[1], a[0], b[0], b[1]), (a[1], a[0], b[1], b[0])] {
                    let Some(&shared) = p.houses_of[near].iter().find(|h| p.houses_of[next].contains(h)) else { continue };
                    let removed: Vec<usize> =
                        p.peers[far].iter().copied().filter(|&c| c != near && c != next && p.peers[end].contains(&c) && cands[c].contains(&digit)).collect();
                    if removed.is_empty() {
                        continue;
                    }
                    let removal: Vec<(usize, Vec<u8>)> = removed.iter().map(|&c| (c, vec![digit])).collect();
                    let Some(placement) = p.placement_after(s, &cands, &removal) else { continue };
                    let facts = vec![vec![digit as i32, ha as i32, hb as i32, shared as i32], ints(&[far, near, next, end]), ints(&removed), placement.facts()];
                    found.push(raw((placement.cell, placement.digit), facts));
                }
            }
        }
    }
    found.sort_by_key(|d: &Raw| d.facts[1].contains(&(d.changes[0].index as i32)));
    found
}

/// In the order of `sudokuTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 8] = [
    "sudoku.full-house",
    "sudoku.hidden-single-box",
    "sudoku.hidden-single-line",
    "sudoku.naked-single",
    "sudoku.locked-candidates",
    "sudoku.hidden-pair",
    "sudoku.x-wing",
    "sudoku.linked-pairs",
];

const TECHNIQUES: [Technique<Sudoku>; 8] = [
    Technique { difficulty: 1, merges: false, find: full_house },
    Technique { difficulty: 1, merges: false, find: hidden_single_box },
    Technique { difficulty: 2, merges: false, find: hidden_single_line },
    Technique { difficulty: 3, merges: false, find: naked_single },
    Technique { difficulty: 4, merges: false, find: locked_candidates },
    Technique { difficulty: 5, merges: false, find: hidden_pair },
    Technique { difficulty: 6, merges: false, find: x_wing },
    Technique { difficulty: 7, merges: false, find: linked_pairs },
];

impl Puzzle for Sudoku {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.cells).is_some()
    }

    /// `assumptionCandidates`: cells with two candidates or more, the fewest first.
    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let mut result: Vec<Candidate> = (0..s.cells.len())
            .filter_map(|c| {
                let values = self.candidates(&s.cells, c);
                (values.len() >= 2).then_some(Candidate { layer: CELLS, index: c, values })
            })
            .collect();
        result.sort_by_key(|c| c.values.len());
        result
    }
}
