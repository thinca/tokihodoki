//! The search of the hint engine (`src/core/engine.ts`): applying the techniques in turn, and trying
//! out assumptions, one level deep or two. It has to choose exactly as the engine would, as the
//! hint is then made from the assumption chosen here by following it again there.

use serde::Serialize;

pub const CELLS: u8 = 0;
pub const EDGES: u8 = 1;

/// The board, as `BoardState` without notes.
#[derive(Clone)]
pub struct State {
    pub cells: Vec<u8>,
    pub edges: Vec<u8>,
}

impl State {
    pub fn get(&self, layer: u8, index: usize) -> u8 {
        if layer == CELLS { self.cells[index] } else { self.edges[index] }
    }

    pub fn set(&mut self, layer: u8, index: usize, value: u8) {
        if layer == CELLS { self.cells[index] = value } else { self.edges[index] = value }
    }
}

#[derive(Clone, Copy, PartialEq, Serialize)]
pub struct Change {
    pub layer: u8,
    pub index: u32,
    pub value: u8,
}

pub fn cell(index: usize, value: u8) -> Change {
    Change { layer: CELLS, index: index as u32, value }
}

pub fn edge(index: usize, value: u8) -> Change {
    Change { layer: EDGES, index: index as u32, value }
}

/// Sorts items by keys as `sortByKey`: element by element, a missing one counting as 0, keeping
/// the order of equal ones; a difference that is not a number, as of two infinities, counts as
/// equal, as JavaScript's sort takes it.
pub fn sort_by_key<T>(mut items: Vec<(T, Vec<f64>)>) -> Vec<T> {
    items.sort_by(|a, b| {
        for i in 0..a.1.len().max(b.1.len()) {
            let d = a.1.get(i).copied().unwrap_or(0.0) - b.1.get(i).copied().unwrap_or(0.0);
            if d < 0.0 {
                return std::cmp::Ordering::Less;
            }
            if d > 0.0 {
                return std::cmp::Ordering::Greater;
            }
        }
        std::cmp::Ordering::Equal
    });
    items.into_iter().map(|(t, _)| t).collect()
}

/// A deduction as a technique finds it: what it decides, the elements it follows from (as for
/// telling a deduction following a move), and the numbers the hint tells it with, laid out as the
/// technique's explanation on the TypeScript side reads them.
#[derive(Serialize)]
pub struct Raw {
    pub changes: Vec<Change>,
    pub reasons: Vec<Change>,
    pub facts: Vec<Vec<i32>>,
}

/// The board with what the deductions decide.
pub fn with_deductions(s: &State, found: Vec<Raw>) -> State {
    let mut board = s.clone();
    for ch in found.iter().flat_map(|d| &d.changes) {
        board.set(ch.layer, ch.index as usize, ch.value);
    }
    board
}

pub struct Compared {
    /// What the ways left all make the same.
    pub common: Vec<Change>,
    /// Per way breaking a rule: the rule, the number of places where, those places, then the marks
    /// of the way as pairs of an index and a value.
    pub broken: Vec<Vec<i32>>,
}

/// Puts each way on the board and drops those that break a rule; none where no way breaks one, or
/// where every way does.
pub fn compare_ways(s: &State, ways: &[Vec<Change>], broken_by: impl Fn(&State) -> Option<(i32, Vec<usize>)>) -> Option<Compared> {
    let mut kept: Vec<&Vec<Change>> = Vec::new();
    let mut broken = Vec::new();
    for way in ways {
        let mut board = s.clone();
        for ch in way {
            board.set(ch.layer, ch.index as usize, ch.value);
        }
        let Some((rule, at)) = broken_by(&board) else {
            kept.push(way);
            continue;
        };
        let mut case = vec![rule, at.len() as i32];
        case.extend(at.iter().map(|&x| x as i32));
        case.extend(way.iter().flat_map(|ch| [ch.index as i32, ch.value as i32]));
        broken.push(case);
    }
    if broken.is_empty() {
        return None;
    }
    let common = kept.first()?.iter().copied().filter(|ch| kept.iter().all(|way| way.contains(ch))).collect();
    Some(Compared { common, broken })
}

pub struct Technique<P> {
    pub difficulty: u32,
    /// Whether the deductions following a move make one, as `mergesAfterMove`.
    pub merges: bool,
    pub find: fn(&P, &State) -> Vec<Raw>,
}

pub struct Candidate {
    pub layer: u8,
    pub index: usize,
    pub values: Vec<u8>,
}

pub trait Puzzle {
    /// Sorted by difficulty, as `sortedTechniques`.
    fn techniques(&self) -> &[Technique<Self>]
    where
        Self: Sized;
    /// Whether the board breaks a rule at once, as `findContradiction`.
    fn broken(&self, s: &State) -> bool;
    /// The elements worth assuming, which `ordered_candidates` orders.
    fn candidates(&self, s: &State) -> Vec<Candidate>;
}

const NESTED_MAX_STEPS: i64 = 30;

pub struct Propagation {
    pub state: State,
    pub steps: Vec<Vec<Change>>,
    /// The least `max_steps` that reaches the contradiction it ends in, if it does: one more than
    /// its steps where a deduction goes against an element decided already, as that is met on the
    /// way to a further step.
    pub contradiction: Option<i64>,
}

fn after_step(found: Vec<Raw>, last: Option<&Vec<Change>>) -> Vec<Raw> {
    let Some(last) = last else { return found };
    let moved = |r: &Change| last.iter().any(|c| c.layer == r.layer && c.index == r.index);
    if found.iter().filter(|d| d.reasons.iter().any(moved)).count() < 2 {
        return found;
    }
    let (following, rest): (Vec<Raw>, Vec<Raw>) = found.into_iter().partition(|d| d.reasons.iter().any(moved));
    let mut changes: Vec<Change> = Vec::new();
    for d in &following {
        for c in &d.changes {
            match changes.iter_mut().find(|x| x.layer == c.layer && x.index == c.index) {
                Some(existing) => existing.value = c.value,
                None => changes.push(*c),
            }
        }
    }
    let mut merged = vec![Raw { changes, reasons: following.into_iter().flat_map(|d| d.reasons).collect(), facts: vec![] }];
    merged.extend(rest);
    merged
}

pub fn propagate<P: Puzzle>(p: &P, initial: &State, max_steps: i64, max_difficulty: u32) -> Propagation {
    let mut state = initial.clone();
    let mut steps: Vec<Vec<Change>> = Vec::new();
    if p.broken(&state) {
        return Propagation { state, steps, contradiction: Some(0) };
    }
    loop {
        if steps.len() as i64 >= max_steps {
            return Propagation { state, steps, contradiction: None };
        }
        let mut progressed = false;
        for technique in p.techniques() {
            if technique.difficulty > max_difficulty {
                continue;
            }
            let found = (technique.find)(p, &state);
            let found = if technique.merges { after_step(found, steps.last()) } else { found };
            for d in found {
                let effective: Vec<Change> = d.changes.iter().copied().filter(|c| state.get(c.layer, c.index as usize) != c.value).collect();
                if effective.is_empty() {
                    continue;
                }
                if effective.iter().any(|c| state.get(c.layer, c.index as usize) != 0) {
                    let within = steps.len() as i64 + 1;
                    return Propagation { state, steps, contradiction: Some(within) };
                }
                for c in &effective {
                    state.set(c.layer, c.index as usize, c.value);
                }
                steps.push(effective);
                progressed = true;
                if p.broken(&state) {
                    let within = steps.len() as i64;
                    return Propagation { state, steps, contradiction: Some(within) };
                }
                if steps.len() as i64 >= max_steps {
                    break;
                }
            }
            if progressed {
                break;
            }
        }
        if !progressed {
            return Propagation { state, steps, contradiction: None };
        }
    }
}

/// What trying out an assumption tells, enough to choose among them: the hint follows the value
/// that fails again to tell its steps. `within` is the least `max_steps` that every value but the
/// one left fails within. `gain` is how many elements the techniques decide once the conclusion is
/// on the board, counted by `assess` only.
#[derive(Clone, Serialize)]
pub struct Assessment {
    pub steps: i64,
    pub within: i64,
    pub failed: u8,
    pub conclusion: Change,
    pub gain: usize,
}

/// The most deductions followed from the conclusion of an assumption to tell how far it leads.
const GAIN_MAX_STEPS: i64 = 60;

/// `assessAssumption` of the engine: `try_assumption`, with how far its conclusion leads.
pub fn assess<P: Puzzle>(p: &P, s: &State, candidate: &Candidate, max_steps: i64, nested: bool, max_difficulty: u32) -> Option<Assessment> {
    let mut found = try_assumption(p, s, candidate, max_steps, nested, max_difficulty)?;
    let mut concluded = s.clone();
    concluded.set(found.conclusion.layer, found.conclusion.index as usize, found.conclusion.value);
    found.gain = propagate(p, &concluded, GAIN_MAX_STEPS, u32::MAX).steps.iter().map(|changes| changes.len()).sum();
    Some(found)
}

/// `tryAssumption` of the engine.
pub fn try_assumption<P: Puzzle>(p: &P, s: &State, candidate: &Candidate, max_steps: i64, nested: bool, max_difficulty: u32) -> Option<Assessment> {
    let mut failures: Vec<(u8, i64, i64)> = Vec::new();
    for &value in &candidate.values {
        let mut assumed = s.clone();
        assumed.set(candidate.layer, candidate.index, value);
        let result = if nested { propagate_nested(p, &assumed, max_steps) } else { propagate(p, &assumed, max_steps, max_difficulty) };
        if let Some(within) = result.contradiction {
            failures.push((value, result.steps.len() as i64, within));
        }
    }
    let survivors: Vec<u8> = candidate.values.iter().copied().filter(|v| !failures.iter().any(|f| f.0 == *v)).collect();
    if survivors.len() != 1 || failures.is_empty() {
        return None;
    }
    let shortest = failures.iter().fold(failures[0], |a, &b| if a.1 <= b.1 { a } else { b });
    Some(Assessment {
        steps: shortest.1,
        within: failures.iter().map(|f| f.2).max()?,
        failed: shortest.0,
        conclusion: Change { layer: candidate.layer, index: candidate.index as u32, value: survivors[0] },
        gain: 0,
    })
}

/// The hardest techniques followed in looking ahead from a candidate to order them.
const LOOK_AHEAD_MAX_DIFFICULTY: u32 = 2;
const LOOK_AHEAD_MAX_STEPS: i64 = 200;
/// How long to look ahead, so that a large board leaves time to try the candidates.
const LOOK_AHEAD_MAX_MS: f64 = 5000.0;

/// What an easy look-ahead from a value tells: whether it breaks, within how many steps, and how
/// many elements it decides.
struct LookAhead {
    broken: bool,
    steps: usize,
    decided: usize,
}

fn look_ahead<P: Puzzle>(p: &P, s: &State, candidate: &Candidate, value: u8) -> LookAhead {
    let mut assumed = s.clone();
    assumed.set(candidate.layer, candidate.index, value);
    let result = propagate(p, &assumed, LOOK_AHEAD_MAX_STEPS, LOOK_AHEAD_MAX_DIFFICULTY);
    LookAhead { broken: result.contradiction.is_some(), steps: result.steps.len(), decided: result.steps.iter().map(|c| c.len()).sum() }
}

/// The candidates in the order to try them, by an easy look-ahead from each value. First come
/// those where it breaks all values but one, the more the value left decides the earlier, as
/// what an assumption concludes should lead on: preferring the ones breaking the soonest instead
/// made the hints need more assumptions. Then come the others, the more their values decide the
/// earlier. The puzzle's own order is kept among equal ones, and those there was no time to look
/// ahead from come last.
pub fn ordered_candidates<P: Puzzle>(p: &P, s: &State) -> Vec<Candidate> {
    let deadline = js_sys::Date::now() + LOOK_AHEAD_MAX_MS;
    let keyed = p
        .candidates(s)
        .into_iter()
        .map(|candidate| {
            if js_sys::Date::now() > deadline {
                return (candidate, vec![2.0]);
            }
            let looks: Vec<LookAhead> = candidate.values.iter().map(|&v| look_ahead(p, s, &candidate, v)).collect();
            let alive: Vec<&LookAhead> = looks.iter().filter(|l| !l.broken).collect();
            let soonest_broken = looks.iter().filter(|l| l.broken).map(|l| l.steps).min();
            let key = match (soonest_broken, alive.as_slice()) {
                (Some(steps), [left]) => vec![0.0, -(left.decided as f64), steps as f64],
                _ => vec![1.0, -(looks.iter().map(|l| l.decided).min().unwrap_or(0) as f64)],
            };
            (candidate, key)
        })
        .collect();
    sort_by_key(keyed)
}

/// The easier half of the techniques, which assumptions inside another follow.
fn nested_max_difficulty<P: Puzzle>(p: &P) -> u32 {
    let mut difficulties: Vec<u32> = p.techniques().iter().map(|t| t.difficulty).collect();
    difficulties.sort();
    difficulties.dedup();
    difficulties[(difficulties.len() - 1) / 2]
}

/// `nestedStep` of the engine: the conclusion of the shortest assumption inside another, the
/// first of them in the order of the candidates.
pub fn nested_step<P: Puzzle>(p: &P, s: &State) -> Option<Assessment> {
    let max_difficulty = nested_max_difficulty(p);
    let mut best: Option<Assessment> = None;
    for candidate in p.candidates(s) {
        let max = best.as_ref().map_or(NESTED_MAX_STEPS, |b| b.steps - 1);
        if max < 0 {
            break;
        }
        if let Some(inner) = try_assumption(p, s, &candidate, max, false, max_difficulty) {
            best = Some(inner);
        }
    }
    best
}

pub fn propagate_nested<P: Puzzle>(p: &P, initial: &State, max_steps: i64) -> Propagation {
    let mut state = initial.clone();
    let mut steps: Vec<Vec<Change>> = Vec::new();
    loop {
        let before = steps.len() as i64;
        let result = propagate(p, &state, max_steps - before, u32::MAX);
        steps.extend(result.steps);
        state = result.state;
        if result.contradiction.is_some() || steps.len() as i64 >= max_steps {
            return Propagation { state, steps, contradiction: result.contradiction.map(|within| before + within) };
        }
        let Some(inner) = nested_step(p, &state) else {
            return Propagation { state, steps, contradiction: None };
        };
        let c = inner.conclusion;
        state.set(c.layer, c.index as usize, c.value);
        steps.push(vec![c]);
    }
}
