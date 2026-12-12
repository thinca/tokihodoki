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
        Grid { cols, rows, cell_count: cols * rows, edge_count, cell_neighbors, cell_edges, edge_cells }
    }

    pub fn position(&self, cell: usize) -> (usize, usize) {
        (cell / self.cols, cell % self.cols)
    }
}
