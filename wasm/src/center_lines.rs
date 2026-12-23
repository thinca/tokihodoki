//! Lines through the centers of cells, as `src/puzzles/center-lines.ts`: each joins two cells side
//! by side across the side between them, so the sides of the cells hold the lines (`links`), and
//! those on the border of the board hold none.

use crate::engine::{cell, edge, Raw};
use crate::grid::Grid;
use crate::pockets::pockets;

pub const UNKNOWN: u8 = 0;
pub const LINE: u8 = 1;
pub const CROSS: u8 = 2;

/// The four sides of a cell, in the order of `Grid::cell_edges`.
pub const UP: usize = 0;
pub const DOWN: usize = 1;
pub const LEFT: usize = 2;
pub const RIGHT: usize = 3;
pub const SIDES: [usize; 4] = [UP, DOWN, LEFT, RIGHT];
pub const OPPOSITE: [usize; 4] = [DOWN, UP, RIGHT, LEFT];

/// The two sides across the axis of the side.
pub fn across(side: usize) -> [usize; 2] {
    if side == UP || side == DOWN { [LEFT, RIGHT] } else { [UP, DOWN] }
}

pub struct CenterLines {
    pub grid: Grid,
    /// Per cell and side, the link through it, none on the border.
    links: Vec<[Option<usize>; 4]>,
    /// Per cell and side, the cell beyond it.
    steps: Vec<[Option<usize>; 4]>,
}

/// A path or loop of the lines drawn: its cells, its two ends (none for a loop) and its links.
pub struct Path {
    pub cells: Vec<usize>,
    pub ends: Vec<usize>,
    pub links: Vec<usize>,
}

/// The lines drawn, as `pathsOf` tells them.
pub struct Paths {
    /// Per cell, the lines through its sides.
    pub degree: Vec<usize>,
    /// Per cell with lines, the path it is on.
    pub path_of: Vec<Option<usize>>,
    pub paths: Vec<Path>,
}

impl CenterLines {
    pub fn new(cols: usize, rows: usize) -> CenterLines {
        let grid = Grid::new(cols, rows);
        let links = (0..grid.cell_count).map(|c| grid.cell_edges[c].map(|e| (grid.edge_cells[e].len() == 2).then_some(e))).collect();
        let steps = (0..grid.cell_count)
            .map(|cell| {
                let (r, c) = grid.position(cell);
                let (r, c) = (r as i64, c as i64);
                [grid.cell_at(r - 1, c), grid.cell_at(r + 1, c), grid.cell_at(r, c - 1), grid.cell_at(r, c + 1)]
            })
            .collect();
        CenterLines { grid, links, steps }
    }

    pub fn cell_count(&self) -> usize {
        self.grid.cell_count
    }

    pub fn is_link(&self, edge: usize) -> bool {
        self.grid.edge_cells[edge].len() == 2
    }

    pub fn link_at(&self, cell: usize, side: usize) -> Option<usize> {
        self.links[cell][side]
    }

    pub fn step_from(&self, cell: usize, side: usize) -> Option<usize> {
        self.steps[cell][side]
    }

    /// The undecided links of the sides given, in their order.
    pub fn undecided(&self, edges: &[u8], cell: usize, sides: &[usize]) -> Vec<usize> {
        sides.iter().filter_map(|&s| self.link_at(cell, s)).filter(|&e| edges[e] == UNKNOWN).collect()
    }

    /// The lines drawn as paths and loops, each listing its cells from where it is first met.
    pub fn paths(&self, edges: &[u8]) -> Paths {
        let grid = &self.grid;
        let drawn = |e: usize| edges[e] == LINE && self.is_link(e);
        let mut degree = vec![0; grid.cell_count];
        for e in (0..grid.edge_count).filter(|&e| drawn(e)) {
            for &c in &grid.edge_cells[e] {
                degree[c] += 1;
            }
        }
        let mut path_of: Vec<Option<usize>> = vec![None; grid.cell_count];
        let mut paths = Vec::new();
        for s in 0..grid.cell_count {
            if degree[s] == 0 || path_of[s].is_some() {
                continue;
            }
            let id = paths.len();
            let mut cells = vec![s];
            let mut links: Vec<usize> = Vec::new();
            path_of[s] = Some(id);
            let mut k = 0;
            while k < cells.len() {
                for &e in &grid.cell_edges[cells[k]] {
                    if !drawn(e) {
                        continue;
                    }
                    if !links.contains(&e) {
                        links.push(e);
                    }
                    for &m in &grid.edge_cells[e] {
                        if path_of[m].is_none() {
                            path_of[m] = Some(id);
                            cells.push(m);
                        }
                    }
                }
                k += 1;
            }
            let ends = cells.iter().copied().filter(|&c| degree[c] == 1).collect();
            paths.push(Path { cells, ends, links });
        }
        Paths { degree, path_of, paths }
    }

    /// The parts of the board few links lead out of (`pockets`), where the loop never goes through
    /// the cells `blocked` and passes those `needed`. Facts: the cells of the part, then the ends of
    /// lines in it.
    pub fn pockets(&self, edges: &[u8], blocked: impl Fn(usize) -> bool, needed: impl Fn(usize) -> bool) -> Vec<Raw> {
        let paths = self.paths(edges);
        let links = |c: usize| SIDES.iter().filter_map(|&side| Some((self.link_at(c, side)?, self.step_from(c, side)?))).collect();
        let graph: Vec<Vec<(usize, usize)>> = (0..self.cell_count()).map(links).collect();
        let ends: Vec<(usize, usize)> = paths.paths.iter().filter_map(|path| if let [a, b] = path.ends[..] { Some((a, b)) } else { None }).collect();
        pockets(&graph, edges, &ends, |c| !blocked(c) && paths.degree[c] < 2, needed)
            .into_iter()
            .map(|pocket| Raw {
                changes: pocket.links.iter().map(|&e| edge(e, pocket.value)).collect(),
                reasons: pocket.ends.iter().map(|&c| cell(c, 0)).collect(),
                facts: vec![ints(&pocket.room), ints(&pocket.ends)],
            })
            .collect()
    }

    /// The link joining the two ends of a line, while undecided: drawing it would close the line.
    pub fn closing_link(&self, edges: &[u8], ends: &[usize]) -> Option<usize> {
        let [a, b] = ends else { return None };
        self.grid.edge_between(*a, *b).filter(|&e| edges[e] == UNKNOWN)
    }
}

/// The items without repeats, each where it first comes.
pub fn unique(items: impl IntoIterator<Item = usize>) -> Vec<usize> {
    let mut result: Vec<usize> = Vec::new();
    for x in items {
        if !result.contains(&x) {
            result.push(x);
        }
    }
    result
}

pub fn ints(items: &[usize]) -> Vec<i32> {
    items.iter().map(|&x| x as i32).collect()
}
