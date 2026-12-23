//! Numberlink (ナンバーリンク): the techniques of `src/puzzles/numberlink/techniques.ts`, finding
//! what they decide and the numbers their explanations tell, and the rules the board breaks.

use crate::center_lines::{ints, CenterLines, CROSS, LINE, SIDES, UNKNOWN};
use crate::engine::{cell, edge, Candidate, Change, Puzzle, Raw, State, Technique, EDGES};

pub struct Numberlink {
    lines: CenterLines,
    /// Per cell: its number, -2 for "?", or -1 for none.
    numbers: Vec<i32>,
}

/// The lines drawn, with a number alone counted as a strand of one cell: each grows from its open
/// ends, which are the ends of its lines but numbered cells, already ended there.
struct Strand {
    cells: Vec<usize>,
    links: Vec<usize>,
    ends: Vec<usize>,
    /// The numbered cells on it.
    numbered: Vec<usize>,
    closed: bool,
}

/// The strands of `strandsOf`, with the strand of each cell and the lines through it.
struct Strands {
    strands: Vec<Strand>,
    strand_of: Vec<Option<usize>>,
    degree: Vec<usize>,
}

/// What a strand joins, as `numberOf`: a number told, not "?".
#[derive(PartialEq, Clone, Copy)]
enum Joins {
    Nothing,
    Number(i32),
    Different,
}

/// The rules a board may break at once, numbered as `findContradiction` tells them.
const BRANCH: i32 = 0;
const NUMBER_BRANCH: i32 = 1;
/// Where, the links of the loop rather than cells.
const LOOP: i32 = 2;
const DIFFERENT: i32 = 3;
const DEAD_END: i32 = 4;
const UNREACHABLE: i32 = 5;

impl Numberlink {
    pub fn new(cols: usize, rows: usize, numbers: Vec<i32>) -> Numberlink {
        Numberlink { lines: CenterLines::new(cols, rows), numbers }
    }

    fn numbered(&self, c: usize) -> bool {
        self.numbers[c] != -1
    }

    fn strands(&self, edges: &[u8]) -> Strands {
        let paths = self.lines.paths(edges);
        let mut strands: Vec<Strand> = paths
            .paths
            .into_iter()
            .map(|p| Strand {
                numbered: p.cells.iter().copied().filter(|&c| self.numbered(c)).collect(),
                ends: p.ends.iter().copied().filter(|&c| !self.numbered(c)).collect(),
                closed: p.ends.is_empty(),
                cells: p.cells,
                links: p.links,
            })
            .collect();
        let mut strand_of = paths.path_of;
        for c in 0..self.lines.cell_count() {
            if !self.numbered(c) || paths.degree[c] > 0 {
                continue;
            }
            strand_of[c] = Some(strands.len());
            strands.push(Strand { cells: vec![c], links: vec![], ends: vec![c], numbered: vec![c], closed: false });
        }
        Strands { strands, strand_of, degree: paths.degree }
    }

    fn joins(&self, strand: &Strand) -> Joins {
        let mut values: Vec<i32> = Vec::new();
        for &c in &strand.numbered {
            let v = self.numbers[c];
            if v != -2 && !values.contains(&v) {
                values.push(v);
            }
        }
        match values.as_slice() {
            [] => Joins::Nothing,
            [v] => Joins::Number(*v),
            _ => Joins::Different,
        }
    }

    /// Whether the line may still go from the cell through the side: the link is open, and beyond
    /// it a cell with no line yet, or an open end of another strand.
    fn open_side(&self, edges: &[u8], data: &Strands, c: usize, side: usize) -> bool {
        let Some(e) = self.lines.link_at(c, side) else { return false };
        if edges[e] != UNKNOWN {
            return false;
        }
        let next = self.lines.step_from(c, side).unwrap();
        if self.numbered(next) {
            return data.degree[next] == 0;
        }
        data.degree[next] == 0 || (data.degree[next] == 1 && data.strand_of[next] != data.strand_of[c])
    }

    fn open_sides(&self, edges: &[u8], data: &Strands, c: usize) -> Vec<usize> {
        SIDES.into_iter().filter(|&side| self.open_side(edges, data, c, side)).collect()
    }

    /// The other strands the strand may end at, those holding its number or only a "?", and the
    /// cells it may go through from its open ends, the ends among them, up to where it meets one
    /// of the others: those with no line yet, and those of lines with no number, which it may join.
    fn reach(&self, edges: &[u8], data: &Strands, strand: &Strand) -> (Vec<usize>, Vec<usize>) {
        let own = data.strand_of[strand.cells[0]];
        let number = self.joins(strand);
        let others: Vec<usize> = (0..data.strands.len())
            .filter(|&i| {
                let other = &data.strands[i];
                Some(i) != own && other.numbered.len() == 1 && (self.joins(other) == number || self.joins(other) == Joins::Nothing)
            })
            .collect();
        let mut seen = vec![false; self.lines.cell_count()];
        for &c in &strand.ends {
            seen[c] = true;
        }
        let mut room = strand.ends.clone();
        let mut at = 0;
        while at < room.len() {
            let c = room[at];
            at += 1;
            if data.degree[c] == 2 {
                continue;
            }
            for side in SIDES {
                let Some(e) = self.lines.link_at(c, side) else { continue };
                if edges[e] != UNKNOWN {
                    continue;
                }
                let next = self.lines.step_from(c, side).unwrap();
                if seen[next] {
                    continue;
                }
                let entered: &[usize] = match data.strand_of[next] {
                    None => &[next],
                    Some(i) if !data.strands[i].ends.contains(&next) => continue,
                    Some(i) if others.contains(&i) => &[next],
                    Some(i) if data.strands[i].numbered.is_empty() => &data.strands[i].cells,
                    Some(_) => continue,
                };
                for &x in entered {
                    seen[x] = true;
                    room.push(x);
                }
            }
        }
        (others, room)
    }

    /// Whether an open end of the strand may still reach the other strand holding its number.
    fn reaches_partner(&self, edges: &[u8], data: &Strands, strand: &Strand) -> bool {
        if !matches!(self.joins(strand), Joins::Number(_)) {
            return true;
        }
        let (others, room) = self.reach(edges, data, strand);
        let targets: Vec<usize> = others.iter().flat_map(|&i| data.strands[i].ends.iter().copied()).collect();
        targets.is_empty() || room.iter().any(|c| targets.contains(c))
    }

    /// The rule the board breaks at once and where, as `brokenBy`: the rule, then the cells, or
    /// the links of a loop.
    pub fn broken_by(&self, edges: &[u8]) -> Option<(i32, Vec<usize>)> {
        let data = self.strands(edges);
        for c in 0..self.lines.cell_count() {
            if data.degree[c] > 2 {
                return Some((BRANCH, vec![c]));
            }
            if self.numbered(c) && data.degree[c] > 1 {
                return Some((NUMBER_BRANCH, vec![c]));
            }
        }
        for strand in &data.strands {
            if strand.closed {
                return Some((LOOP, strand.links.clone()));
            }
            if self.joins(strand) == Joins::Different {
                return Some((DIFFERENT, strand.numbered.clone()));
            }
            let joined = strand.numbered.len() == 2;
            if !joined {
                if let Some(&end) = strand.ends.iter().find(|&&end| self.open_sides(edges, &data, end).is_empty()) {
                    return Some((DEAD_END, vec![end]));
                }
            }
            if !joined && !strand.numbered.is_empty() && !self.reaches_partner(edges, &data, strand) {
                return Some((UNREACHABLE, strand.numbered.clone()));
            }
        }
        None
    }
}

fn crosses(links: Vec<usize>) -> Vec<Change> {
    links.into_iter().map(|e| edge(e, CROSS)).collect()
}

/// Facts: the cell.
fn full_cell(p: &Numberlink, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let data = p.strands(s);
    (0..p.lines.cell_count())
        .filter(|&c| data.degree[c] == if p.numbered(c) { 1 } else { 2 })
        .filter_map(|c| {
            let rest = p.lines.undecided(s, c, &SIDES);
            (!rest.is_empty()).then(|| Raw { changes: crosses(rest), reasons: vec![cell(c, 0)], facts: vec![vec![c as i32]] })
        })
        .collect()
}

/// Facts: the end of the line, or the number it has yet to leave.
fn one_way(p: &Numberlink, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let data = p.strands(s);
    let mut found = Vec::new();
    for strand in data.strands.iter().filter(|strand| strand.numbered.len() != 2) {
        for &end in &strand.ends {
            let [side] = p.open_sides(s, &data, end)[..] else { continue };
            let e = p.lines.link_at(end, side).unwrap();
            found.push(Raw { changes: vec![edge(e, LINE)], reasons: vec![cell(end, 0)], facts: vec![vec![end as i32]] });
        }
    }
    found
}

/// Facts: the cell.
fn unused(p: &Numberlink, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let data = p.strands(s);
    let mut found = Vec::new();
    for c in 0..p.lines.cell_count() {
        if p.numbered(c) || data.degree[c] != 0 {
            continue;
        }
        let rest = p.lines.undecided(s, c, &SIDES);
        if rest.is_empty() || p.open_sides(s, &data, c).len() >= 2 {
            continue;
        }
        found.push(Raw { changes: crosses(rest), reasons: vec![cell(c, 0)], facts: vec![vec![c as i32]] });
    }
    found
}

/// Facts: the two ends side by side; the numbers on the line of the first, then those on the
/// line of the second.
fn different_numbers(p: &Numberlink, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let data = p.strands(s);
    let mut done: Vec<usize> = Vec::new();
    let mut found = Vec::new();
    for strand in &data.strands {
        let Joins::Number(value) = p.joins(strand) else { continue };
        if strand.numbered.len() == 2 {
            continue;
        }
        for &end in &strand.ends {
            for side in SIDES {
                let Some(e) = p.lines.link_at(end, side) else { continue };
                if s[e] != UNKNOWN || done.contains(&e) {
                    continue;
                }
                let next = p.lines.step_from(end, side).unwrap();
                let Some(other) = data.strand_of[next].map(|i| &data.strands[i]) else { continue };
                if !other.ends.contains(&next) {
                    continue;
                }
                let Joins::Number(other_value) = p.joins(other) else { continue };
                if other_value == value {
                    continue;
                }
                done.push(e);
                let reasons = strand.numbered.iter().chain(&other.numbered).map(|&c| cell(c, 0)).collect();
                found.push(Raw { changes: vec![edge(e, CROSS)], reasons, facts: vec![vec![end as i32, next as i32], ints(&strand.numbered), ints(&other.numbered)] });
            }
        }
    }
    found
}

/// Facts: the cells of the line, then its links.
fn no_loop(p: &Numberlink, s: &State) -> Vec<Raw> {
    let s = &s.edges;
    let data = p.strands(s);
    let mut found = Vec::new();
    for strand in data.strands.iter().filter(|strand| strand.numbered.is_empty()) {
        let Some(e) = p.lines.closing_link(s, &strand.ends) else { continue };
        found.push(Raw {
            changes: vec![edge(e, CROSS)],
            reasons: strand.links.iter().map(|&l| edge(l, 0)).collect(),
            facts: vec![ints(&strand.cells), ints(&strand.links)],
        });
    }
    found
}

/// Facts: the numbers on the line with the less room of the two cut off from each other, those on
/// the other, and the cells the former may still go through once the other value is on the board.
fn keep_way(p: &Numberlink, s: &State) -> Vec<Raw> {
    let mut found = Vec::new();
    let mut edges = s.edges.clone();
    if p.broken_by(&edges).is_some() {
        return found;
    }
    for e in (0..p.lines.grid.edge_count).filter(|&e| p.lines.is_link(e) && s.edges[e] == UNKNOWN) {
        for (tried, left) in [(CROSS, LINE), (LINE, CROSS)] {
            edges[e] = tried;
            if let Some((UNREACHABLE, numbered)) = p.broken_by(&edges) {
                let data = p.strands(&edges);
                let strand = &data.strands[data.strand_of[numbered[0]].unwrap()];
                let (others, room) = p.reach(&edges, &data, strand);
                let [partner] = others[..] else { break };
                let partner = &data.strands[partner];
                let sides = [(strand, partner, room), (partner, strand, p.reach(&edges, &data, partner).1)];
                let (own, other, room) = sides.into_iter().min_by_key(|(_, _, room)| room.len()).unwrap();
                let reasons = own.numbered.iter().chain(&other.numbered).map(|&c| cell(c, 0)).collect();
                found.push(Raw { changes: vec![edge(e, left)], reasons, facts: vec![ints(&own.numbered), ints(&other.numbered), ints(&room)] });
                break;
            }
        }
        edges[e] = UNKNOWN;
    }
    found
}

/// In the order of `numberlinkTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 6] = ["numberlink.full-cell", "numberlink.one-way", "numberlink.unused", "numberlink.different-numbers", "numberlink.no-loop", "numberlink.keep-way"];

const TECHNIQUES: [Technique<Numberlink>; 6] = [
    Technique { difficulty: 1, merges: true, find: full_cell },
    Technique { difficulty: 1, merges: false, find: one_way },
    Technique { difficulty: 1, merges: false, find: unused },
    Technique { difficulty: 2, merges: false, find: different_numbers },
    Technique { difficulty: 2, merges: false, find: no_loop },
    Technique { difficulty: 3, merges: false, find: keep_way },
];

impl Puzzle for Numberlink {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.edges).is_some()
    }

    /// The links at the ends of lines and at numbers without a line first, as they have few ways
    /// on.
    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let grid = &self.lines.grid;
        let degree = self.lines.paths(&s.edges).degree;
        let rank = |e: usize| if grid.edge_cells[e].iter().any(|&c| if self.numbered(c) { degree[c] == 0 } else { degree[c] == 1 }) { 0 } else { 1 };
        let mut links: Vec<usize> = (0..grid.edge_count).filter(|&e| self.lines.is_link(e) && s.edges[e] == UNKNOWN).collect();
        links.sort_by_key(|&e| rank(e));
        links.into_iter().map(|e| Candidate { layer: EDGES, index: e, values: vec![LINE, CROSS] }).collect()
    }
}
