//! The hint engine's search and the techniques' findings, for the TypeScript side to call: see
//! `src/core/native.ts`. Each puzzle is a class taking its problem, whose methods take the board.

mod center_lines;
mod engine;
mod grid;
mod hashi;
mod heyawake;
mod lightup;
mod masyu;
mod numberlink;
mod nurikabe;
mod pockets;
mod shikaku;
mod slither;
mod sudoku;
mod yajilin;

use engine::{Candidate, Puzzle, State};
use wasm_bindgen::prelude::*;

fn to_js<T: serde::Serialize>(value: &T) -> JsValue {
    serde_wasm_bindgen::to_value(value).unwrap()
}

fn state(cells: &[u8], edges: &[u8]) -> State {
    State { cells: cells.to_vec(), edges: edges.to_vec() }
}

/// The methods every puzzle offers, over its `Puzzle`.
macro_rules! puzzle_engine {
    ($name:ident, $ids:expr) => {
        #[wasm_bindgen]
        impl $name {
            /// The ids of the techniques, in the order `find` takes them by.
            #[wasm_bindgen(js_name = techniqueIds)]
            pub fn technique_ids() -> Vec<String> {
                $ids.iter().map(|s| s.to_string()).collect()
            }

            /// What the technique finds on the board: `Raw` deductions.
            pub fn find(&self, technique: usize, cells: &[u8], edges: &[u8]) -> JsValue {
                let s = state(cells, edges);
                to_js(&(self.0.techniques()[technique].find)(&self.0, &s))
            }

            /// The elements worth assuming, in the order to try them, as layer and index pairs.
            pub fn candidates(&self, cells: &[u8], edges: &[u8]) -> Vec<u32> {
                engine::ordered_candidates(&self.0, &state(cells, edges)).into_iter().flat_map(|c| [c.layer as u32, c.index as u32]).collect()
            }

            /// `assessAssumption`, telling only what choosing among assumptions needs.
            #[wasm_bindgen(js_name = tryAssumption)]
            #[allow(clippy::too_many_arguments)]
            pub fn try_assumption(&self, cells: &[u8], edges: &[u8], layer: u8, index: usize, values: &[u8], max_steps: f64, nested: bool, max_difficulty: f64) -> JsValue {
                let candidate = Candidate { layer, index, values: values.to_vec() };
                let max_difficulty = if max_difficulty.is_finite() { max_difficulty as u32 } else { u32::MAX };
                let max_steps = if max_steps.is_finite() { max_steps as i64 } else { i64::MAX };
                to_js(&engine::assess(&self.0, &state(cells, edges), &candidate, max_steps, nested, max_difficulty))
            }

            /// The assumption inside another whose conclusion `propagateNested` takes, if any.
            #[wasm_bindgen(js_name = nestedStep)]
            pub fn nested_step(&self, cells: &[u8], edges: &[u8]) -> JsValue {
                to_js(&engine::nested_step(&self.0, &state(cells, edges)))
            }
        }
    };
}

#[wasm_bindgen]
pub struct LightUpEngine(lightup::LightUp);

#[wasm_bindgen]
impl LightUpEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>) -> LightUpEngine {
        LightUpEngine(lightup::LightUp::new(cols, rows, clues))
    }

    /// The rule the board breaks and the cells where, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, cells: &[u8]) -> Vec<i32> {
        match self.0.broken_by(cells) {
            Some((rule, at)) => std::iter::once(rule).chain(at.into_iter().map(|c| c as i32)).collect(),
            None => vec![],
        }
    }

    /// Why the cell is worth assuming: the kind of reason, then its numbers.
    #[wasm_bindgen(js_name = candidateInfo)]
    pub fn candidate_info(&self, cells: &[u8], cell: usize) -> Vec<i32> {
        self.0.candidate_info(cells, cell).1
    }
}

puzzle_engine!(LightUpEngine, lightup::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct ShikakuEngine(shikaku::Shikaku);

#[wasm_bindgen]
impl ShikakuEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>) -> ShikakuEngine {
        ShikakuEngine(shikaku::Shikaku::new(cols, rows, clues))
    }

    /// The rule the board breaks and the cell where, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, cells: &[u8], edges: &[u8]) -> Vec<i32> {
        match self.0.broken_by(&state(cells, edges)) {
            Some((rule, at)) => vec![rule, at as i32],
            None => vec![],
        }
    }

    /// Why the edge is worth assuming: whether a clue reaches it, then the clue and its ways.
    #[wasm_bindgen(js_name = candidateInfo)]
    pub fn candidate_info(&self, cells: &[u8], edges: &[u8], edge: usize) -> Vec<i32> {
        self.0.info_of(&state(cells, edges), edge)
    }
}

puzzle_engine!(ShikakuEngine, shikaku::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct NurikabeEngine(nurikabe::Nurikabe);

#[wasm_bindgen]
impl NurikabeEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>) -> NurikabeEngine {
        NurikabeEngine(nurikabe::Nurikabe::new(cols, rows, clues))
    }

    /// The rule the board breaks and the cells where, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, cells: &[u8]) -> Vec<i32> {
        match self.0.broken_by(cells) {
            Some((rule, at)) => std::iter::once(rule).chain(at.into_iter().map(|c| c as i32)).collect(),
            None => vec![],
        }
    }

    /// Why the cell is worth assuming, laid out as `Nurikabe::candidate_info` tells.
    #[wasm_bindgen(js_name = candidateInfo)]
    pub fn candidate_info(&self, cells: &[u8], cell: usize) -> Vec<i32> {
        self.0.info_of(cells, cell)
    }
}

puzzle_engine!(NurikabeEngine, nurikabe::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct SudokuEngine(sudoku::Sudoku);

#[wasm_bindgen]
impl SudokuEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(size: usize, box_width: usize, box_height: usize) -> SudokuEngine {
        SudokuEngine(sudoku::Sudoku::new(size, box_width, box_height))
    }

    /// The rule the board breaks, laid out as `Sudoku::broken_by` tells, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, cells: &[u8]) -> Vec<i32> {
        self.0.broken_by(cells).unwrap_or_default()
    }
}

puzzle_engine!(SudokuEngine, sudoku::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct SlitherEngine(slither::Slither);

#[wasm_bindgen]
impl SlitherEngine {
    /// `shapes` gives the patterns of clue arrangements, laid out as `Slither::new` reads them.
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, clues: Vec<i32>, shapes: Vec<i32>) -> SlitherEngine {
        SlitherEngine(slither::Slither::new(cols, rows, clues, &shapes))
    }

    /// The ids of the patterns, in the order `new` takes them in.
    #[wasm_bindgen(js_name = shapeIds)]
    pub fn shape_ids() -> Vec<String> {
        slither::SHAPE_IDS.iter().map(|s| s.to_string()).collect()
    }

    /// The rule the board breaks, laid out as `Slither::broken_by` tells, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, edges: &[u8]) -> Vec<i32> {
        self.0.broken_by(edges).unwrap_or_default()
    }

    /// Why the edge is worth assuming, laid out as `Slither::candidate_info` tells.
    #[wasm_bindgen(js_name = candidateInfo)]
    pub fn candidate_info(&self, edges: &[u8], edge: usize) -> Vec<i32> {
        self.0.info_of(edges, edge)
    }
}

puzzle_engine!(SlitherEngine, slither::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct HeyawakeEngine(heyawake::Heyawake);

#[wasm_bindgen]
impl HeyawakeEngine {
    /// `rooms` gives the room of each cell, `clues` the clue of each room and `borders` the edges
    /// on room borders.
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, rooms: Vec<i32>, clues: Vec<i32>, borders: Vec<i32>) -> HeyawakeEngine {
        HeyawakeEngine(heyawake::Heyawake::new(cols, rows, rooms, clues, borders))
    }

    /// The rule the board breaks, laid out as `Heyawake::broken_by` tells, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, cells: &[u8]) -> JsValue {
        to_js(&self.0.broken_by(cells))
    }

    /// Why the cell is worth assuming, laid out as `Heyawake::candidate_info` tells.
    #[wasm_bindgen(js_name = candidateInfo)]
    pub fn candidate_info(&self, cells: &[u8], cell: usize) -> Vec<i32> {
        self.0.info_of(cells, cell)
    }
}

puzzle_engine!(HeyawakeEngine, heyawake::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct HashiEngine(hashi::Hashi);

#[wasm_bindgen]
impl HashiEngine {
    /// `clues` gives the number of each island, `links` the islands of each link and `crossings`
    /// the pairs of links crossing each other.
    #[wasm_bindgen(constructor)]
    pub fn new(clues: Vec<i32>, links: Vec<i32>, crossings: Vec<i32>) -> HashiEngine {
        HashiEngine(hashi::Hashi::new(clues, links, crossings))
    }

    /// The rule the board breaks and the links or islands where, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, edges: &[u8]) -> Vec<i32> {
        match self.0.broken_by(edges) {
            Some((rule, at)) => std::iter::once(rule).chain(at.into_iter().map(|x| x as i32)).collect(),
            None => vec![],
        }
    }
}

puzzle_engine!(HashiEngine, hashi::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct MasyuEngine(masyu::Masyu);

#[wasm_bindgen]
impl MasyuEngine {
    /// `pearls` gives per cell 0 for none, 1 for a white pearl and 2 for a black one.
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, pearls: Vec<i32>) -> MasyuEngine {
        MasyuEngine(masyu::Masyu::new(cols, rows, pearls))
    }

    /// The rule the board breaks and the cells or links where, laid out as `Masyu::broken_by`
    /// tells, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, edges: &[u8]) -> Vec<i32> {
        match self.0.broken_by(edges) {
            Some((rule, at)) => std::iter::once(rule).chain(at.into_iter().map(|x| x as i32)).collect(),
            None => vec![],
        }
    }
}

puzzle_engine!(MasyuEngine, masyu::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct YajilinEngine(yajilin::Yajilin);

#[wasm_bindgen]
impl YajilinEngine {
    /// `directions` gives per cell -2 for no clue, -1 for a clue without an arrow, otherwise the
    /// side its arrow points to, and `counts` the number of each clue.
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, directions: Vec<i32>, counts: Vec<i32>) -> YajilinEngine {
        YajilinEngine(yajilin::Yajilin::new(cols, rows, directions, counts))
    }

    /// The rule the board breaks and the cells or links where, laid out as `Yajilin::broken_by`
    /// tells, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, cells: &[u8], edges: &[u8]) -> Vec<i32> {
        match self.0.broken_by(&state(cells, edges)) {
            Some((rule, at)) => std::iter::once(rule).chain(at.into_iter().map(|x| x as i32)).collect(),
            None => vec![],
        }
    }
}

puzzle_engine!(YajilinEngine, yajilin::TECHNIQUE_IDS);

#[wasm_bindgen]
pub struct NumberlinkEngine(numberlink::Numberlink);

#[wasm_bindgen]
impl NumberlinkEngine {
    /// `numbers` gives per cell its number, -2 for "?", or -1 for none.
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, numbers: Vec<i32>) -> NumberlinkEngine {
        NumberlinkEngine(numberlink::Numberlink::new(cols, rows, numbers))
    }

    /// The rule the board breaks and the cells or links where, laid out as
    /// `Numberlink::broken_by` tells, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, edges: &[u8]) -> Vec<i32> {
        match self.0.broken_by(edges) {
            Some((rule, at)) => std::iter::once(rule).chain(at.into_iter().map(|x| x as i32)).collect(),
            None => vec![],
        }
    }
}

puzzle_engine!(NumberlinkEngine, numberlink::TECHNIQUE_IDS);

mod evolmino;

#[wasm_bindgen]
pub struct EvolminoEngine(evolmino::Evolmino);

#[wasm_bindgen]
impl EvolminoEngine {
    /// `cells` tells per cell 1 for shaded, 2 for a square given, 0 otherwise; `arrows` gives each
    /// arrow as the number of its cells, then its cells from its start.
    #[wasm_bindgen(constructor)]
    pub fn new(cols: usize, rows: usize, cells: Vec<i32>, arrows: Vec<i32>) -> EvolminoEngine {
        EvolminoEngine(evolmino::Evolmino::new(cols, rows, cells, arrows))
    }

    /// The rule the board breaks and the cells where, or nothing.
    #[wasm_bindgen(js_name = brokenBy)]
    pub fn broken_by(&self, cells: &[u8], edges: &[u8]) -> Vec<i32> {
        match self.0.broken_by(&state(cells, edges)) {
            Some((rule, at)) => std::iter::once(rule).chain(at.into_iter().map(|c| c as i32)).collect(),
            None => vec![],
        }
    }

    /// The places an assumption may be about, laid out as `Evolmino::places` tells.
    pub fn places(&self, cells: &[u8], edges: &[u8]) -> JsValue {
        to_js(&self.0.places(&state(cells, edges)))
    }

    /// Why two blocks on an arrow break the rule of their sizes or shapes, laid out as
    /// `Evolmino::broken_why` tells.
    #[wasm_bindgen(js_name = brokenWhy)]
    pub fn broken_why(&self, cells: &[u8], edges: &[u8]) -> Vec<i32> {
        self.0.broken_why(&state(cells, edges))
    }

    /// Why the arrow the board breaks by cannot hold its blocks, laid out as
    /// `Evolmino::arrow_why` tells.
    #[wasm_bindgen(js_name = arrowWhy)]
    pub fn arrow_why(&self, cells: &[u8], edges: &[u8]) -> JsValue {
        to_js(&self.0.arrow_why(&state(cells, edges)))
    }

    /// Why the block on an arrow holding `anchor` cannot be a block of its arrow once it takes
    /// the cells `taken`, laid out as `Evolmino::joined_why` tells.
    #[wasm_bindgen(js_name = joinedWhy)]
    pub fn joined_why(&self, cells: &[u8], edges: &[u8], anchor: usize, taken: Vec<usize>) -> JsValue {
        to_js(&self.0.joined_why(&state(cells, edges), anchor, &taken))
    }

    /// The shapes lying nowhere in the room of a later block that tell why the block on an arrow
    /// holding `anchor` cannot be a block of its arrow once it takes the cells `taken`, laid out
    /// as `Evolmino::joined_slides` tells.
    #[wasm_bindgen(js_name = joinedSlides)]
    pub fn joined_slides(&self, cells: &[u8], edges: &[u8], anchor: usize, taken: Vec<usize>) -> JsValue {
        to_js(&self.0.joined_slides(&state(cells, edges), anchor, &taken))
    }

    /// Why no arrow cell takes the block off the arrows that holds the cell, laid out as
    /// `Evolmino::no_fit_why` tells.
    #[wasm_bindgen(js_name = noFitWhy)]
    pub fn no_fit_why(&self, cells: &[u8], edges: &[u8], cell: usize) -> JsValue {
        to_js(&self.0.no_fit_why(&state(cells, edges), cell))
    }

    /// The cells the smallest block joining the block on an arrow holding `anchor` and the cells
    /// `taken` has beyond them, laid out as `Evolmino::joined_way` tells.
    #[wasm_bindgen(js_name = joinedWay)]
    pub fn joined_way(&self, cells: &[u8], edges: &[u8], anchor: usize, taken: Vec<usize>) -> Vec<i32> {
        self.0.joined_way(&state(cells, edges), anchor, &taken)
    }

    /// Why the block on an arrow holding `anchor` cannot take the cells `taken`, leaving out
    /// `avoid` when not negative, laid out as `Evolmino::refusal_told` tells.
    #[wasm_bindgen(js_name = refusalTold)]
    pub fn refusal_told(&self, cells: &[u8], edges: &[u8], anchor: usize, taken: Vec<usize>, avoid: i32) -> Vec<i32> {
        self.0.refusal_told(&state(cells, edges), anchor, &taken, usize::try_from(avoid).ok())
    }
}

puzzle_engine!(EvolminoEngine, evolmino::TECHNIQUE_IDS);
