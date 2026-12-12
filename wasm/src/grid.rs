//! The geometry of `src/core/grid.ts`, numbering cells and edges the same way.

pub struct Grid {
    pub cols: usize,
    pub rows: usize,
    pub cell_count: usize,
    pub edge_count: usize,
    /// Up, down, left, right, as there.
    pub cell_neighbors: Vec<Vec<usize>>,
    /// Top, bottom, left, right.
    pub cell_edges: Vec<[usize; 4]>,
    /// The cells on each side: one for an edge of the frame.
    pub edge_cells: Vec<Vec<usize>>,
    pub h_edge_count: usize,
    pub vertex_count: usize,
    /// Top left, top right, bottom left, bottom right.
    pub cell_vertices: Vec<[usize; 4]>,
    pub edge_vertices: Vec<[usize; 2]>,
    /// In the order of the edges.
    pub vertex_edges: Vec<Vec<usize>>,
    /// Up left, up right, down left, down right, those inside the board.
    pub vertex_cells: Vec<Vec<usize>>,
}

impl Grid {
    pub fn new(cols: usize, rows: usize) -> Grid {
        let h_edge_count = (rows + 1) * cols;
        let edge_count = h_edge_count + rows * (cols + 1);
        let cell = |r: usize, c: usize| r * cols + c;
        let h_edge = |r: usize, c: usize| r * cols + c;
        let v_edge = |r: usize, c: usize| h_edge_count + r * (cols + 1) + c;
        let mut cell_neighbors = Vec::new();
        let mut cell_edges = Vec::new();
        for r in 0..rows {
            for c in 0..cols {
                let mut n = Vec::new();
                if r > 0 {
                    n.push(cell(r - 1, c));
                }
                if r + 1 < rows {
                    n.push(cell(r + 1, c));
                }
                if c > 0 {
                    n.push(cell(r, c - 1));
                }
                if c + 1 < cols {
                    n.push(cell(r, c + 1));
                }
                cell_neighbors.push(n);
                cell_edges.push([h_edge(r, c), h_edge(r + 1, c), v_edge(r, c), v_edge(r, c + 1)]);
            }
        }
        let mut edge_cells = Vec::new();
        for e in 0..edge_count {
            let mut cs = Vec::new();
            if e < h_edge_count {
                let (r, c) = (e / cols, e % cols);
                if r > 0 {
                    cs.push(cell(r - 1, c));
                }
                if r < rows {
                    cs.push(cell(r, c));
                }
            } else {
                let i = e - h_edge_count;
                let (r, c) = (i / (cols + 1), i % (cols + 1));
                if c > 0 {
                    cs.push(cell(r, c - 1));
                }
                if c < cols {
                    cs.push(cell(r, c));
                }
            }
            edge_cells.push(cs);
        }
        let vertex = |r: usize, c: usize| r * (cols + 1) + c;
        let vertex_count = (rows + 1) * (cols + 1);
        let cell_vertices = (0..rows * cols).map(|i| {
            let (r, c) = (i / cols, i % cols);
            [vertex(r, c), vertex(r, c + 1), vertex(r + 1, c), vertex(r + 1, c + 1)]
        }).collect();
        let mut edge_vertices = Vec::new();
        let mut vertex_edges = vec![Vec::new(); vertex_count];
        for e in 0..edge_count {
            let vs = if e < h_edge_count {
                let (r, c) = (e / cols, e % cols);
                [vertex(r, c), vertex(r, c + 1)]
            } else {
                let i = e - h_edge_count;
                let (r, c) = (i / (cols + 1), i % (cols + 1));
                [vertex(r, c), vertex(r + 1, c)]
            };
            vertex_edges[vs[0]].push(e);
            vertex_edges[vs[1]].push(e);
            edge_vertices.push(vs);
        }
        let mut vertex_cells = Vec::new();
        for r in 0..=rows {
            for c in 0..=cols {
                let mut cs = Vec::new();
                for (dr, dc) in [(-1i64, -1i64), (-1, 0), (0, -1), (0, 0)] {
                    let (y, x) = (r as i64 + dr, c as i64 + dc);
                    if y >= 0 && y < rows as i64 && x >= 0 && x < cols as i64 {
                        cs.push(cell(y as usize, x as usize));
                    }
                }
                vertex_cells.push(cs);
            }
        }
        Grid {
            cols,
            rows,
            cell_count: cols * rows,
            edge_count,
            cell_neighbors,
            cell_edges,
            edge_cells,
            h_edge_count,
            vertex_count,
            cell_vertices,
            edge_vertices,
            vertex_edges,
            vertex_cells,
        }
    }

    pub fn position(&self, cell: usize) -> (usize, usize) {
        (cell / self.cols, cell % self.cols)
    }

    /// The cell at the row and column, if inside the board.
    pub fn cell_at(&self, r: i64, c: i64) -> Option<usize> {
        (r >= 0 && r < self.rows as i64 && c >= 0 && c < self.cols as i64).then(|| r as usize * self.cols + c as usize)
    }

    pub fn horizontal(&self, edge: usize) -> bool {
        edge < self.h_edge_count
    }

    /// The edge between two cells side by side.
    pub fn edge_between(&self, a: usize, b: usize) -> Option<usize> {
        self.cell_edges[a].iter().copied().find(|e| self.cell_edges[b].contains(e))
    }
}
