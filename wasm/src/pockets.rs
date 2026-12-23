//! The parts of a board drawing one loop that few undecided links lead out of. A line entering a
//! part leaves it again unless it goes on from an end there, so the links out are passed an odd
//! number of times just when the ends in it are odd in number; and a part holding something of the
//! loop, with something of it outside, cannot be left alone.

use crate::center_lines::{CROSS, LINE, UNKNOWN};

/// Per place the line goes through, a cell or a point, the links there and the place beyond each.
type Graph = [Vec<(usize, usize)>];

/// A part with the links that alone lead out of it, and the value they all take.
pub struct Pocket {
    pub links: Vec<usize>,
    pub value: u8,
    pub room: Vec<usize>,
    /// The ends of lines in it.
    pub ends: Vec<usize>,
}

/// The parts one or two undecided links alone lead out of, where that decides them. `ends` are the
/// two ends of each line, `passable` the places a line may still enter or go on from, and `needed`
/// those the loop passes. The smaller side is told, the smallest part first, leaving out single
/// places, which plainer techniques tell.
pub fn pockets(graph: &Graph, edges: &[u8], ends: &[(usize, usize)], passable: impl Fn(usize) -> bool, needed: impl Fn(usize) -> bool) -> Vec<Pocket> {
    let mut other_end = vec![None; graph.len()];
    for &(a, b) in ends {
        (other_end[a], other_end[b]) = (Some(b), Some(a));
    }
    let open: Vec<bool> = (0..graph.len()).map(&passable).collect();
    let mut on = vec![false; edges.len()];
    let mut places = vec![(0, 0); edges.len()];
    for (c, links) in graph.iter().enumerate() {
        for &(e, next) in links {
            on[e] = edges[e] == UNKNOWN && open[c] && open[next];
            places[e] = (c, next);
        }
    }
    let holds = |c: usize| open[c] && (other_end[c].is_some() || needed(c));
    let held = (0..graph.len()).filter(|&c| holds(c)).count();
    let alone = |room: &[usize]| {
        let inside = room.iter().filter(|&&c| holds(c)).count();
        inside > 0 && inside < held && room.iter().filter_map(|&c| other_end[c]).all(|end| room.contains(&end))
    };
    let mut found = Vec::new();
    let mut tell = |links: Vec<usize>| {
        let (a, b) = places[links[0]];
        let sides = [part_of(graph, &on, &links, a), part_of(graph, &on, &links, b)];
        let Some(room) = sides.into_iter().filter(|room| links.len() == 1 || alone(room)).min_by_key(|room| room.len()) else { return };
        if room.len() == 1 {
            return;
        }
        let ends: Vec<usize> = room.iter().copied().filter(|&c| other_end[c].is_some()).collect();
        let value = if links.len() == 2 || ends.len() % 2 == 1 { LINE } else { CROSS };
        found.push(Pocket { links, value, room, ends });
    };
    let alone_out = bridges(graph, &on, None);
    for &e in &alone_out {
        tell(vec![e]);
    }
    for e in (0..edges.len()).filter(|&e| on[e] && !alone_out.contains(&e)) {
        for f in bridges(graph, &on, Some(e)) {
            if f > e && !alone_out.contains(&f) {
                tell(vec![e, f]);
            }
        }
    }
    found.sort_by_key(|pocket| pocket.room.len());
    found
}

/// The places reached from the place through the links `on` but those `without`.
fn part_of(graph: &Graph, on: &[bool], without: &[usize], from: usize) -> Vec<usize> {
    let mut seen = vec![false; graph.len()];
    seen[from] = true;
    let mut room = vec![from];
    let mut at = 0;
    while at < room.len() {
        for &(e, next) in &graph[room[at]] {
            if on[e] && !without.contains(&e) && !seen[next] {
                seen[next] = true;
                room.push(next);
            }
        }
        at += 1;
    }
    room
}

/// The links `on` but the one `without` whose ends no other way joins, by the depth-first search
/// of Tarjan.
fn bridges(graph: &Graph, on: &[bool], without: Option<usize>) -> Vec<usize> {
    let mut found = Vec::new();
    let mut order = vec![0; graph.len()];
    let mut low = vec![0; graph.len()];
    let mut met = 0;
    let mut way: Vec<(usize, Option<usize>, usize)> = Vec::new();
    for first in 0..graph.len() {
        if order[first] > 0 {
            continue;
        }
        met += 1;
        (order[first], low[first]) = (met, met);
        way.push((first, None, 0));
        while let Some(&mut (c, entered, ref mut tried)) = way.last_mut() {
            let Some(&(e, next)) = graph[c].get(*tried) else {
                way.pop();
                if let (Some(e), Some(&(before, _, _))) = (entered, way.last()) {
                    low[before] = low[before].min(low[c]);
                    if low[c] > order[before] {
                        found.push(e);
                    }
                }
                continue;
            };
            *tried += 1;
            if !on[e] || Some(e) == without || Some(e) == entered {
                continue;
            }
            if order[next] > 0 {
                low[c] = low[c].min(order[next]);
                continue;
            }
            met += 1;
            (order[next], low[next]) = (met, met);
            way.push((next, Some(e), 0));
        }
    }
    found
}
