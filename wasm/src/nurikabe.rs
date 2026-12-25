//! Nurikabe (ぬりかべ): the techniques of `src/puzzles/nurikabe/techniques.ts`, the rules the board
//! breaks and the candidates to assume. Regions and distances are found in the same order as there.

use crate::engine::{cell, sort_by_key, Candidate, Puzzle, Raw, State, Technique, CELLS};
use crate::grid::Grid;

const UNKNOWN: u8 = 0;
const BLACK: u8 = 1;
const WHITE: u8 = 2;

pub struct Nurikabe {
    grid: Grid,
    /// -1 for no clue, -2 for "?", otherwise the size of the island.
    clues: Vec<i32>,
}

struct Region {
    cells: Vec<usize>,
    clues: Vec<usize>,
    /// Undecided cells next to the region, in the order first met.
    exits: Vec<usize>,
}

struct Regions {
    list: Vec<Region>,
    /// The region of each cell, if of the color.
    of: Vec<Option<usize>>,
}

fn push_once(list: &mut Vec<usize>, value: usize) {
    if !list.contains(&value) {
        list.push(value);
    }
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

impl Nurikabe {
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>) -> Nurikabe {
        Nurikabe { grid: Grid::new(cols, rows), clues }
    }

    fn neighbors(&self, c: usize) -> &[usize] {
        &self.grid.cell_neighbors[c]
    }

    /// `findRegions`: depth first from each cell in turn, as there.
    fn regions(&self, s: &[u8], color: u8) -> Regions {
        let n = self.grid.cell_count;
        let mut of = vec![None; n];
        let mut list = Vec::new();
        for start in 0..n {
            if s[start] != color || of[start].is_some() {
                continue;
            }
            let id = list.len();
            let mut region = Region { cells: vec![], clues: vec![], exits: vec![] };
            let mut stack = vec![start];
            of[start] = Some(id);
            while let Some(c) = stack.pop() {
                region.cells.push(c);
                if self.clues[c] != -1 {
                    region.clues.push(c);
                }
                for &m in self.neighbors(c) {
                    if s[m] == UNKNOWN {
                        push_once(&mut region.exits, m);
                    } else if s[m] == color && of[m].is_none() {
                        of[m] = Some(id);
                        stack.push(m);
                    }
                }
            }
            list.push(region);
        }
        Regions { list, of }
    }

    /// `requiredSize`.
    fn required_size(&self, region: &Region) -> Option<i64> {
        if region.clues.len() != 1 {
            return None;
        }
        let clue = self.clues[region.clues[0]];
        (clue >= 0).then_some(clue as i64)
    }

    /// `growth`: how many more cells the island may take, `i64::MAX` for "?".
    fn growth(&self, region: &Region) -> Option<i64> {
        if region.clues.len() != 1 {
            return None;
        }
        let clue = self.clues[region.clues[0]];
        Some(if clue >= 0 { clue as i64 - region.cells.len() as i64 } else { i64::MAX })
    }

    /// `islandDistances`, as cells with their distances in the order reached.
    fn distances(&self, s: &[u8], whites: &Regions, id: usize, avoid: bool, limit: i64) -> Vec<(usize, i64)> {
        let numbered = |c: usize| whites.of[c].is_some_and(|other| other != id && !whites.list[other].clues.is_empty());
        let mut dist: Vec<Option<i64>> = vec![None; self.grid.cell_count];
        let mut queue: Vec<usize> = whites.list[id].cells.clone();
        for &c in &queue {
            dist[c] = Some(0);
        }
        let mut head = 0;
        while head < queue.len() {
            let c = queue[head];
            head += 1;
            let d = dist[c].unwrap();
            if d >= limit {
                continue;
            }
            for &m in self.neighbors(c) {
                if dist[m].is_some() || s[m] == BLACK || numbered(m) {
                    continue;
                }
                if avoid && self.neighbors(m).iter().any(|&x| numbered(x)) {
                    continue;
                }
                dist[m] = Some(d + 1);
                queue.push(m);
            }
        }
        queue.into_iter().map(|c| (c, dist[c].unwrap())).collect()
    }

    /// `reachableCells`.
    fn reachable(&self, s: &[u8], whites: &Regions) -> Vec<bool> {
        let mut reachable = vec![false; self.grid.cell_count];
        for id in 0..whites.list.len() {
            let Some(budget) = self.growth(&whites.list[id]) else { continue };
            for (c, d) in self.distances(s, whites, id, true, budget) {
                if d <= budget {
                    reachable[c] = true;
                }
            }
        }
        reachable
    }

    /// `blocks2x2`.
    fn blocks(&self) -> Vec<[usize; 4]> {
        let g = &self.grid;
        let mut blocks = Vec::new();
        for r in 0..g.rows.saturating_sub(1) {
            for c in 0..g.cols.saturating_sub(1) {
                let at = |r: usize, c: usize| r * g.cols + c;
                blocks.push([at(r, c), at(r, c + 1), at(r + 1, c), at(r + 1, c + 1)]);
            }
        }
        blocks
    }

    /// `cellGroups`: breadth first from each cell in turn.
    fn groups(&self, member: impl Fn(usize) -> bool) -> Vec<Vec<usize>> {
        let mut seen = vec![false; self.grid.cell_count];
        let mut groups = Vec::new();
        for start in 0..self.grid.cell_count {
            if seen[start] || !member(start) {
                continue;
            }
            let mut cells = vec![start];
            seen[start] = true;
            let mut i = 0;
            while i < cells.len() {
                for &m in self.neighbors(cells[i]) {
                    if !seen[m] && member(m) {
                        seen[m] = true;
                        cells.push(m);
                    }
                }
                i += 1;
            }
            groups.push(cells);
        }
        groups
    }

    /// `room`: the cells the island can still take.
    fn room(&self, s: &[u8], whites: &Regions, id: usize) -> Vec<usize> {
        let budget = self.growth(&whites.list[id]).unwrap();
        self.distances(s, whites, id, true, budget).into_iter().filter(|&(_, d)| d > 0 && d <= budget).map(|(c, _)| c).collect()
    }

    /// The rule the board breaks and where, numbered as `findContradiction` checks them.
    pub fn broken_by(&self, s: &[u8]) -> Option<(i32, Vec<usize>)> {
        for block in self.blocks() {
            if block.iter().all(|&c| s[c] == BLACK) {
                return Some((0, block.to_vec()));
            }
        }
        let whites = self.regions(s, WHITE);
        for region in &whites.list {
            if region.clues.len() > 1 {
                return Some((1, region.cells.clone()));
            }
            let size = self.required_size(region);
            if size.is_some_and(|size| region.cells.len() as i64 > size) {
                return Some((2, region.cells.clone()));
            }
            if region.exits.is_empty() {
                if region.clues.is_empty() {
                    return Some((3, region.cells.clone()));
                }
                if size.is_some_and(|size| (region.cells.len() as i64) < size) {
                    return Some((4, region.cells.clone()));
                }
            }
        }
        let blacks = self.regions(s, BLACK);
        if blacks.list.len() > 1 {
            if let Some(isolated) = blacks.list.iter().find(|r| r.exits.is_empty()) {
                return Some((5, isolated.cells.clone()));
            }
        }
        let reachable = self.reachable(s, &whites);
        for region in &whites.list {
            if region.clues.is_empty() && !region.cells.iter().any(|&c| reachable[c]) {
                return Some((6, region.cells.clone()));
            }
        }
        None
    }

    /// `assumptionInfo`: the key, then the island the cell may grow with (its need, its exits and
    /// its cells, or nothing), the white cells without a number next to it, and the black cells.
    fn candidate_info(&self, s: &[u8], whites: &Regions, c: usize) -> (Vec<f64>, Vec<i32>) {
        let mut adjacent: Vec<usize> = Vec::new();
        for &m in self.neighbors(c) {
            if let Some(id) = whites.of[m] {
                push_once(&mut adjacent, id);
            }
        }
        let mut growing: Option<(usize, i64)> = None;
        for &id in &adjacent {
            let region = &whites.list[id];
            let need = self.required_size(region).unwrap_or(0) - region.cells.len() as i64;
            if need <= 0 {
                continue;
            }
            let better = match growing {
                None => true,
                Some((best, best_need)) => {
                    let (a, b) = (region.exits.len(), whites.list[best].exits.len());
                    a < b || (a == b && need < best_need)
                }
            };
            if better {
                growing = Some((id, need));
            }
        }
        let stray = adjacent.iter().copied().find(|&id| whites.list[id].clues.is_empty());
        let blacks = self.neighbors(c).iter().filter(|&&m| s[m] == BLACK).count();
        let key = match (growing, stray) {
            (Some((id, need)), _) => vec![0.0, whites.list[id].exits.len() as f64, need as f64],
            (None, Some(id)) => vec![1.0, whites.list[id].exits.len() as f64],
            (None, None) => vec![2.0, -(blacks as f64)],
        };
        let mut info = match growing {
            Some((id, need)) => {
                let region = &whites.list[id];
                let mut v = vec![need as i32, region.exits.len() as i32, region.cells.len() as i32];
                v.extend(ints(&region.cells));
                v
            }
            None => vec![0, 0, 0],
        };
        match stray {
            Some(id) => {
                info.push(whites.list[id].cells.len() as i32);
                info.extend(ints(&whites.list[id].cells));
            }
            None => info.push(0),
        }
        info.push(blacks as i32);
        (key, info)
    }

    pub fn info_of(&self, s: &[u8], c: usize) -> Vec<i32> {
        self.candidate_info(s, &self.regions(s, WHITE), c).1
    }
}

/// Facts: the 1.
fn one(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    (0..p.grid.cell_count)
        .filter(|&c| p.clues[c] == 1)
        .filter_map(|c| {
            let unknown: Vec<usize> = p.neighbors(c).iter().copied().filter(|&m| s[m] == UNKNOWN).collect();
            (!unknown.is_empty()).then(|| raw(set_all(&unknown, BLACK), vec![vec![c as i32]]))
        })
        .collect()
}

/// `cluePair`. Facts: the two clues.
fn clue_pair(p: &Nurikabe, s: &State, offsets: &[(i64, i64)]) -> Vec<Raw> {
    let s = &s.cells;
    let g = &p.grid;
    let mut found = Vec::new();
    for a in 0..g.cell_count {
        if p.clues[a] < 0 {
            continue;
        }
        let (r, c) = g.position(a);
        for &(dr, dc) in offsets {
            let (y, x) = (r as i64 + dr, c as i64 + dc);
            if y < 0 || y >= g.rows as i64 || x < 0 || x >= g.cols as i64 {
                continue;
            }
            let b = y as usize * g.cols + x as usize;
            if p.clues[b] < 0 {
                continue;
            }
            let unknown: Vec<usize> = p.neighbors(a).iter().copied().filter(|n| p.neighbors(b).contains(n) && s[*n] == UNKNOWN).collect();
            if !unknown.is_empty() {
                found.push(raw(set_all(&unknown, BLACK), vec![vec![a as i32, b as i32]]));
            }
        }
    }
    found
}

fn diagonal_clues(p: &Nurikabe, s: &State) -> Vec<Raw> {
    clue_pair(p, s, &[(1, 1), (1, -1)])
}

fn skipped_clues(p: &Nurikabe, s: &State) -> Vec<Raw> {
    clue_pair(p, s, &[(0, 2), (2, 0)])
}

/// Facts: one list of cells per island the cell touches.
fn separate(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let whites = p.regions(s, WHITE);
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        if s[c] != UNKNOWN {
            continue;
        }
        let mut islands: Vec<usize> = Vec::new();
        for &m in p.neighbors(c) {
            if let Some(id) = whites.of[m] {
                if !whites.list[id].clues.is_empty() {
                    push_once(&mut islands, id);
                }
            }
        }
        if islands.len() < 2 {
            continue;
        }
        found.push(raw(vec![(c, BLACK)], islands.iter().map(|&id| ints(&whites.list[id].cells)).collect()));
    }
    found
}

/// Facts: the size; the island.
fn island_complete(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let whites = p.regions(&s.cells, WHITE);
    let mut found = Vec::new();
    for region in &whites.list {
        let Some(size) = p.required_size(region) else { continue };
        if region.cells.len() as i64 != size || region.exits.is_empty() {
            continue;
        }
        found.push(raw(set_all(&region.exits, BLACK), vec![vec![size as i32], ints(&region.cells)]));
    }
    found
}

/// Facts: none; the island; the cells it may take last.
fn last_cell(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let whites = p.regions(s, WHITE);
    let mut found = Vec::new();
    for region in &whites.list {
        let Some(size) = p.required_size(region) else { continue };
        if region.cells.len() as i64 != size - 1 || region.exits.len() < 2 {
            continue;
        }
        let (first, rest) = (region.exits[0], &region.exits[1..]);
        let shared: Vec<usize> = p
            .neighbors(first)
            .iter()
            .copied()
            .filter(|&c| s[c] == UNKNOWN && !region.exits.contains(&c) && rest.iter().all(|&e| p.neighbors(e).contains(&c)))
            .collect();
        if shared.is_empty() {
            continue;
        }
        found.push(raw(set_all(&shared, BLACK), vec![vec![], ints(&region.cells), ints(&region.exits)]));
    }
    found
}

/// Facts: the black cells.
fn pool(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let mut found = Vec::new();
    for block in p.blocks() {
        let blacks: Vec<usize> = block.iter().copied().filter(|&c| s[c] == BLACK).collect();
        let unknown: Vec<usize> = block.iter().copied().filter(|&c| s[c] == UNKNOWN).collect();
        if blacks.len() == 3 && unknown.len() == 1 {
            found.push(raw(set_all(&unknown, WHITE), vec![ints(&blacks)]));
        }
    }
    found
}

/// Facts: whether it has no number, the cells it needs; the white cells.
fn island_exit(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let whites = p.regions(&s.cells, WHITE);
    let mut found = Vec::new();
    for region in &whites.list {
        if region.exits.len() != 1 {
            continue;
        }
        let orphan = region.clues.is_empty();
        let size = p.required_size(region);
        if !orphan && !size.is_some_and(|size| (region.cells.len() as i64) < size) {
            continue;
        }
        let need = size.map_or(0, |size| size - region.cells.len() as i64);
        found.push(raw(set_all(&region.exits, WHITE), vec![vec![orphan as i32, need as i32], ints(&region.cells)]));
    }
    found
}

/// Facts: none; the black cells.
fn wall_exit(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let blacks = p.regions(&s.cells, BLACK);
    if blacks.list.len() < 2 {
        return vec![];
    }
    blacks
        .list
        .iter()
        .filter(|r| r.exits.len() == 1)
        .map(|r| raw(set_all(&r.exits, BLACK), vec![vec![], ints(&r.cells)]))
        .collect()
}

/// Facts, after `unreachableReason`: 0 and the islands that reach the cell only touching another;
/// or 1, the growth and the distance of the nearest island, and it; or 2 when none comes near.
fn unreachable(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let whites = p.regions(s, WHITE);
    let reachable = p.reachable(s, &whites);
    let islands: Vec<(usize, i64, Vec<(usize, i64)>, Vec<(usize, i64)>)> = (0..whites.list.len())
        .filter_map(|id| {
            let budget = p.growth(&whites.list[id])?;
            Some((id, budget, p.distances(s, &whites, id, true, i64::MAX), p.distances(s, &whites, id, false, budget)))
        })
        .collect();
    let distance = |list: &[(usize, i64)], c: usize| list.iter().find(|(x, _)| *x == c).map(|(_, d)| *d);
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        if s[c] != UNKNOWN || reachable[c] {
            continue;
        }
        let blocked: Vec<usize> = islands.iter().filter(|i| distance(&i.3, c).is_some()).flat_map(|i| whites.list[i.0].cells.clone()).collect();
        let facts = if !blocked.is_empty() {
            vec![vec![0], ints(&blocked)]
        } else {
            let mut nearest: Option<(&(usize, i64, Vec<(usize, i64)>, Vec<(usize, i64)>), i64)> = None;
            for island in &islands {
                let Some(d) = distance(&island.2, c) else { continue };
                let shortfall = d - island.1;
                if nearest.is_none_or(|(_, best)| shortfall < best) {
                    nearest = Some((island, shortfall));
                }
            }
            match nearest {
                Some((island, _)) => vec![vec![1, island.1 as i32, distance(&island.2, c).unwrap() as i32], ints(&whites.list[island.0].cells)],
                None => vec![vec![2]],
            }
        };
        found.push(raw(vec![(c, BLACK)], facts));
    }
    found
}

fn blackened(s: &[u8], c: usize) -> Vec<u8> {
    let mut cells = s.to_vec();
    cells[c] = BLACK;
    cells
}

/// Facts: the growth; the island; the cells left for it.
fn room_to_grow(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let whites = p.regions(s, WHITE);
    let mut found = Vec::new();
    for id in 0..whites.list.len() {
        let region = &whites.list[id];
        let Some(budget) = p.growth(region) else { continue };
        if budget == i64::MAX || budget <= 0 {
            continue;
        }
        for c in p.room(s, &whites, id) {
            if s[c] != UNKNOWN {
                continue;
            }
            let blocked = blackened(s, c);
            let left = p.room(&blocked, &p.regions(&blocked, WHITE), id);
            if left.len() as i64 >= budget {
                continue;
            }
            found.push(raw(vec![(c, WHITE)], vec![vec![budget as i32], ints(&region.cells), ints(&left)]));
        }
    }
    found
}

/// `areas`: groups of cells that are not black, with their white cells and the sum of their
/// numbers, if none is "?".
fn areas(p: &Nurikabe, s: &[u8]) -> Vec<(Vec<usize>, usize, Option<i64>)> {
    p.groups(|c| s[c] != BLACK)
        .into_iter()
        .map(|cells| {
            let clues: Vec<i32> = cells.iter().filter(|&&c| p.clues[c] != -1).map(|&c| p.clues[c]).collect();
            let whites = cells.iter().filter(|&&c| s[c] == WHITE).count();
            let sum = if clues.iter().any(|&k| k < 0) { None } else { Some(clues.iter().map(|&k| k as i64).sum()) };
            (cells, whites, sum)
        })
        .collect()
}

/// Facts: none; the cells.
fn stranded_wall(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    if !s.contains(&BLACK) {
        return vec![];
    }
    p.groups(|c| s[c] != WHITE)
        .into_iter()
        .filter(|group| !group.iter().any(|&c| s[c] == BLACK))
        .map(|group| {
            let cells: Vec<usize> = group.into_iter().filter(|&c| s[c] == UNKNOWN).collect();
            raw(set_all(&cells, WHITE), vec![])
        })
        .collect()
}

/// Facts: none; the black cells of the smaller side the cells cut off from the rest. Cells that cut
/// off the same ones come in one.
fn wall_link(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let parted = |cut: Option<usize>| -> Vec<Vec<usize>> {
        let mut sides: Vec<Vec<usize>> = p
            .groups(|c| s[c] != WHITE && Some(c) != cut)
            .into_iter()
            .map(|group| group.into_iter().filter(|&c| s[c] == BLACK).collect::<Vec<usize>>())
            .filter(|blacks| !blacks.is_empty())
            .collect();
        sides.sort_by_key(Vec::len);
        sides
    };
    if parted(None).len() != 1 {
        return vec![];
    }
    let mut found: Vec<(Vec<usize>, Vec<usize>)> = Vec::new();
    for c in (0..p.grid.cell_count).filter(|&c| s[c] == UNKNOWN) {
        let sides = parted(Some(c));
        if sides.len() < 2 {
            continue;
        }
        let mut side = sides.into_iter().next().unwrap();
        side.sort_unstable();
        match found.iter_mut().find(|(known, _)| *known == side) {
            Some((_, cells)) => cells.push(c),
            None => found.push((side, vec![c])),
        }
    }
    found.into_iter().map(|(side, cells)| raw(set_all(&cells, BLACK), vec![vec![], ints(&side)])).collect()
}

/// Facts: whether the white cells are all there, the sum, the white cells; the area.
fn area_count(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    if !s.contains(&BLACK) {
        return vec![];
    }
    let mut found = Vec::new();
    for (cells, whites, sum) in areas(p, s) {
        let unknown: Vec<usize> = cells.iter().copied().filter(|&c| s[c] == UNKNOWN).collect();
        let Some(sum) = sum else { continue };
        if unknown.is_empty() {
            continue;
        }
        let full = whites as i64 == sum;
        if !full && (whites + unknown.len()) as i64 != sum {
            continue;
        }
        found.push(raw(set_all(&unknown, if full { BLACK } else { WHITE }), vec![vec![full as i32, sum as i32, whites as i32], ints(&cells)]));
    }
    found
}

/// Facts: none; the white cells no island would reach.
fn only_route(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    if !p.regions(s, WHITE).list.iter().any(|r| r.clues.is_empty()) {
        return vec![];
    }
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        if s[c] != UNKNOWN {
            continue;
        }
        let blocked = blackened(s, c);
        let whites = p.regions(&blocked, WHITE);
        let reachable = p.reachable(&blocked, &whites);
        if let Some(cut) = whites.list.iter().find(|r| r.clues.is_empty() && !r.cells.iter().any(|&x| reachable[x])) {
            found.push(raw(vec![(c, WHITE)], vec![vec![], ints(&cut.cells)]));
        }
    }
    found
}

/// Facts: the size of the area, the sum, the black cells it takes; the area.
fn area_depth(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    if !s.contains(&BLACK) {
        return vec![];
    }
    let mut found = Vec::new();
    for (cells, _, sum) in areas(p, s) {
        let Some(sum) = sum else { continue };
        let blacks = cells.len() as i64 - sum;
        let mut distance: Vec<Option<i64>> = vec![None; p.grid.cell_count];
        let mut queue = Vec::new();
        for &c in &cells {
            if s[c] == UNKNOWN && p.neighbors(c).iter().any(|&m| s[m] == BLACK) {
                distance[c] = Some(1);
                queue.push(c);
            }
        }
        let mut head = 0;
        while head < queue.len() {
            let c = queue[head];
            head += 1;
            for &m in p.neighbors(c) {
                if s[m] != UNKNOWN || distance[m].is_some() {
                    continue;
                }
                distance[m] = Some(distance[c].unwrap() + 1);
                queue.push(m);
            }
        }
        let far: Vec<usize> = cells.iter().copied().filter(|&c| s[c] == UNKNOWN && distance[c].is_none_or(|d| d > blacks)).collect();
        if far.is_empty() {
            continue;
        }
        found.push(raw(set_all(&far, WHITE), vec![vec![cells.len() as i32, sum as i32, blacks as i32], ints(&cells)]));
    }
    found
}

/// Facts: none; the 2x2.
fn pool_breaker(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let blocks: Vec<[usize; 4]> = p.blocks().into_iter().filter(|b| !b.iter().any(|&c| s[c] == WHITE)).collect();
    if blocks.is_empty() {
        return vec![];
    }
    let mut found = Vec::new();
    for c in 0..p.grid.cell_count {
        if s[c] != UNKNOWN {
            continue;
        }
        let blocked = blackened(s, c);
        let reachable = p.reachable(&blocked, &p.regions(&blocked, WHITE));
        let pool = blocks
            .iter()
            .find(|b| b.iter().all(|&x| blocked[x] == BLACK || !reachable[x]) && b.iter().any(|&x| s[x] == UNKNOWN && x != c));
        if let Some(pool) = pool {
            found.push(raw(vec![(c, WHITE)], vec![vec![], ints(pool)]));
        }
    }
    found
}

/// More shapes than a player would go through one by one, as `MAX_SHAPES`.
const MAX_SHAPES: usize = 4;

/// The cells an island is tried with one after another for its shapes, at most, as those of white
/// cells it takes along may miss its size in ever so many ways.
const MAX_SHAPE_STEPS: usize = 10_000;

/// An island growing to its size, taking along the white cells with no number it comes to.
struct Growing<'a> {
    p: &'a Nurikabe,
    whites: &'a Regions,
    id: usize,
    size: usize,
    /// The undecided cells it may still take.
    open: Vec<bool>,
    steps: usize,
    shapes: Vec<Vec<usize>>,
}

impl Growing<'_> {
    /// Finds the shapes made of the cells and open ones, first those with the next cell, then those
    /// without it, going on only where the size can still be reached. False when there are too many.
    fn grow(&mut self, cells: &[usize]) -> bool {
        if cells.len() == self.size {
            self.shapes.push(cells.to_vec());
            return self.shapes.len() <= MAX_SHAPES;
        }
        let mut tried = Vec::new();
        let mut few = true;
        while few && self.has_room(cells) {
            let Some(&next) = cells.iter().flat_map(|&c| self.p.neighbors(c)).find(|&&m| self.open[m]) else { break };
            self.open[next] = false;
            tried.push(next);
            self.steps += 1;
            let grown = self.taking(cells, next);
            few = self.steps <= MAX_SHAPE_STEPS && (grown.len() > self.size || self.grow(&grown));
        }
        for c in tried {
            self.open[c] = true;
        }
        few
    }

    fn taking(&self, cells: &[usize], cell: usize) -> Vec<usize> {
        let mut grown = cells.to_vec();
        grown.push(cell);
        for &m in self.p.neighbors(cell) {
            if let Some(stray) = self.whites.of[m].filter(|&o| o != self.id) {
                for &c in &self.whites.list[stray].cells {
                    push_once(&mut grown, c);
                }
            }
        }
        grown
    }

    /// Whether the cells and the open ones they lead on to are enough for the size.
    fn has_room(&self, cells: &[usize]) -> bool {
        let mut room = cells.to_vec();
        let mut seen = vec![false; self.open.len()];
        for &c in cells {
            seen[c] = true;
        }
        let mut at = 0;
        while at < room.len() && room.len() < self.size {
            for &m in self.p.neighbors(room[at]) {
                if !self.open[m] || seen[m] {
                    continue;
                }
                for c in self.taking(&[], m) {
                    if !seen[c] {
                        seen[c] = true;
                        room.push(c);
                    }
                }
            }
            at += 1;
        }
        room.len() >= self.size
    }
}

/// `islandShapes`: the ways the island can grow to its size, or none when there are too many.
fn island_shapes(p: &Nurikabe, s: &[u8], whites: &Regions, id: usize) -> Option<Vec<Vec<usize>>> {
    let size = p.required_size(&whites.list[id]).unwrap() as usize;
    let touches_other = |c: usize| p.neighbors(c).iter().any(|&m| whites.of[m].is_some_and(|o| o != id && !whites.list[o].clues.is_empty()));
    let open = (0..p.grid.cell_count).map(|c| s[c] == UNKNOWN && !touches_other(c)).collect();
    let mut growing = Growing { p, whites, id, size, open, steps: 0, shapes: vec![] };
    let few = growing.grow(&whites.list[id].cells);
    few.then_some(growing.shapes)
}

/// Facts: the cells the island needs, the shapes, those kept; the island; then per shape, the
/// size of the 2x2 it makes (0 or 4) and its cells, the size of the shape, its cells, and the cells
/// around it.
fn island_shapes_technique(p: &Nurikabe, s: &State) -> Vec<Raw> {
    let s = &s.cells;
    let whites = p.regions(s, WHITE);
    let blocks = p.blocks();
    let mut found = Vec::new();
    for id in 0..whites.list.len() {
        let region = &whites.list[id];
        let Some(size) = p.required_size(region) else { continue };
        if region.cells.len() as i64 >= size {
            continue;
        }
        let Some(shapes) = island_shapes(p, s, &whites, id) else { continue };
        if shapes.len() < 2 {
            continue;
        }
        let ways: Vec<(Vec<usize>, Vec<usize>, Option<[usize; 4]>)> = shapes
            .into_iter()
            .map(|cells| {
                let mut around = Vec::new();
                for &c in &cells {
                    for &m in p.neighbors(c) {
                        if !cells.contains(&m) && s[m] == UNKNOWN {
                            push_once(&mut around, m);
                        }
                    }
                }
                let pool = blocks.iter().copied().find(|b| b.iter().all(|&x| s[x] == BLACK || around.contains(&x)));
                (cells, around, pool)
            })
            .collect();
        let kept: Vec<&(Vec<usize>, Vec<usize>, Option<[usize; 4]>)> = ways.iter().filter(|w| w.2.is_none()).collect();
        if kept.is_empty() {
            continue;
        }
        let whites_decided: Vec<usize> = kept[0].0.iter().copied().filter(|&c| s[c] == UNKNOWN && kept.iter().all(|w| w.0.contains(&c))).collect();
        let blacks_decided: Vec<usize> = kept[0].1.iter().copied().filter(|&c| kept.iter().all(|w| w.1.contains(&c))).collect();
        if whites_decided.is_empty() && blacks_decided.is_empty() {
            continue;
        }
        let need = size - region.cells.len() as i64;
        let mut facts = vec![vec![need as i32, ways.len() as i32, kept.len() as i32], ints(&region.cells)];
        for (cells, around, pool) in &ways {
            let mut way = match pool {
                Some(b) => {
                    let mut v = vec![4];
                    v.extend(ints(b));
                    v
                }
                None => vec![0],
            };
            way.push(cells.len() as i32);
            way.extend(ints(cells));
            way.extend(ints(around));
            facts.push(way);
        }
        let changes = set_all(&whites_decided, WHITE).into_iter().chain(set_all(&blacks_decided, BLACK)).collect();
        found.push(raw(changes, facts));
    }
    found
}

/// In the order of `nurikabeTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 18] = [
    "nurikabe.one",
    "nurikabe.diagonal-clues",
    "nurikabe.skipped-clues",
    "nurikabe.separate",
    "nurikabe.island-complete",
    "nurikabe.last-cell",
    "nurikabe.pool",
    "nurikabe.island-exit",
    "nurikabe.wall-exit",
    "nurikabe.unreachable",
    "nurikabe.room-to-grow",
    "nurikabe.stranded-wall",
    "nurikabe.wall-link",
    "nurikabe.area-count",
    "nurikabe.only-route",
    "nurikabe.area-depth",
    "nurikabe.pool-breaker",
    "nurikabe.island-shapes",
];

const TECHNIQUES: [Technique<Nurikabe>; 18] = [
    Technique { difficulty: 1, merges: false, find: one },
    Technique { difficulty: 1, merges: false, find: diagonal_clues },
    Technique { difficulty: 1, merges: false, find: skipped_clues },
    Technique { difficulty: 2, merges: false, find: separate },
    Technique { difficulty: 2, merges: false, find: island_complete },
    Technique { difficulty: 3, merges: false, find: last_cell },
    Technique { difficulty: 3, merges: false, find: pool },
    Technique { difficulty: 4, merges: false, find: island_exit },
    Technique { difficulty: 4, merges: false, find: wall_exit },
    Technique { difficulty: 5, merges: false, find: unreachable },
    Technique { difficulty: 5, merges: false, find: room_to_grow },
    Technique { difficulty: 5, merges: false, find: stranded_wall },
    Technique { difficulty: 5, merges: false, find: wall_link },
    Technique { difficulty: 5, merges: false, find: area_count },
    Technique { difficulty: 6, merges: false, find: only_route },
    Technique { difficulty: 6, merges: false, find: area_depth },
    Technique { difficulty: 6, merges: false, find: pool_breaker },
    Technique { difficulty: 7, merges: false, find: island_shapes_technique },
];

impl Puzzle for Nurikabe {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.cells).is_some()
    }

    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let whites = self.regions(&s.cells, WHITE);
        let keyed: Vec<(usize, Vec<f64>)> = (0..self.grid.cell_count).filter(|&c| s.cells[c] == UNKNOWN).map(|c| (c, self.candidate_info(&s.cells, &whites, c).0)).collect();
        sort_by_key(keyed).into_iter().map(|c| Candidate { layer: CELLS, index: c, values: vec![BLACK, WHITE] }).collect()
    }
}
