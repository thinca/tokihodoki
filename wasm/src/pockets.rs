//! The parts of a board drawing one loop that few undecided links lead out of. A line entering a
//! part leaves it again unless it goes on from an end there, so the links out are passed an odd
//! number of times just when the ends in it are odd in number; and a part holding something of the
//! loop, with something of it outside, cannot be left alone.

use std::collections::HashMap;
use std::ops::Range;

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
    let mut line_at = vec![None; graph.len()];
    for (line, &(a, b)) in ends.iter().enumerate() {
        (line_at[a], line_at[b]) = (Some(line), Some(line));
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
    let search = Search::over(graph, &on);
    let mut met = vec![Tally::default()];
    for &c in &search.order {
        let holding = usize::from(open[c] && (line_at[c].is_some() || needed(c)));
        met.push(met[met.len() - 1].with(Tally { places: 1, holding, cut: line_at[c].map_or(0, mark) }));
    }
    let tally = |run: &Range<usize>| met[run.end].without(met[run.start]);
    let held = met[graph.len()].holding;
    let alone = |part: Tally| part.holding > 0 && part.holding < held && part.cut == 0;
    let mut found = Vec::new();
    let mut tell = |links: &[usize]| {
        let (a, b) = places[links[0]];
        // Of two links on the same rings, one was entered on the way to the other or closes a ring.
        let outer = links.iter().map(|&e| &search.beyond[e]).max_by_key(|run| run.len()).unwrap();
        let inner = links.iter().map(|&e| &search.beyond[e]).find(|&run| run != outer).cloned().unwrap_or(0..0);
        let between = tally(outer).without(tally(&inner));
        let rest = tally(search.joined_with(a)).without(between);
        let sides = if outer.contains(&search.number[a]) && !inner.contains(&search.number[a]) { [(a, between), (b, rest)] } else { [(a, rest), (b, between)] };
        let Some((from, side)) = sides.into_iter().filter(|&(_, side)| links.len() == 1 || alone(side)).min_by_key(|(_, side)| side.places) else { return };
        if side.places == 1 {
            return;
        }
        let room = part_of(graph, &on, links, from);
        let ends: Vec<usize> = room.iter().copied().filter(|&c| line_at[c].is_some()).collect();
        let value = if links.len() == 2 || ends.len() % 2 == 1 { LINE } else { CROSS };
        found.push(Pocket { links: links.to_vec(), value, room, ends });
    };
    for &e in &search.bridges {
        tell(&[e]);
    }
    let mut on_rings: HashMap<u64, Vec<usize>> = HashMap::new();
    for e in (0..edges.len()).filter(|&e| search.rings[e] != 0) {
        on_rings.entry(search.rings[e]).or_default().push(e);
    }
    for e in (0..edges.len()).filter(|&e| search.rings[e] != 0) {
        for &f in on_rings[&search.rings[e]].iter().filter(|&&f| f > e) {
            tell(&[e, f]);
        }
    }
    found.sort_by_key(|pocket| pocket.room.len());
    found
}

/// What a part has: its places, those of them holding something of the loop, and the lines with one
/// end only in it, by their marks.
#[derive(Clone, Copy, Default)]
struct Tally {
    places: usize,
    holding: usize,
    cut: u64,
}

impl Tally {
    fn with(self, other: Tally) -> Tally {
        Tally { places: self.places + other.places, holding: self.holding + other.holding, cut: self.cut ^ other.cut }
    }

    fn without(self, part: Tally) -> Tally {
        Tally { places: self.places - part.places, holding: self.holding - part.holding, cut: self.cut ^ part.cut }
    }
}

/// A number telling a set by those of its items put together by exclusive or, by which an item put in
/// twice is out again: two sets told alike are the same, but for one chance in 2^64.
fn mark(item: usize) -> u64 {
    let mut x = (item as u64 + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}

/// A depth-first search over the links `on`. A link leading to a place met before closes a ring with
/// the links gone by since, and every ring is made up of these. So a link on none of them alone joins
/// what lies beyond it to the rest, and two links on the same ones do so together.
struct Search {
    /// The places in the order met, and the number of each in it.
    order: Vec<usize>,
    number: Vec<usize>,
    /// The runs of `order` joined with each other.
    joined: Vec<Range<usize>>,
    /// Per link, the run of the places met beyond it: none for one closing a ring.
    beyond: Vec<Range<usize>>,
    /// Per link, the rings it is on, by their marks.
    rings: Vec<u64>,
    /// The links on no ring, in the order gone back over.
    bridges: Vec<usize>,
}

impl Search {
    fn over(graph: &Graph, on: &[bool]) -> Search {
        let mut search =
            Search { order: Vec::new(), number: vec![usize::MAX; graph.len()], joined: Vec::new(), beyond: vec![0..0; on.len()], rings: vec![0; on.len()], bridges: Vec::new() };
        // Per place, the rings passing the link it was entered by, once gone back over.
        let mut passing = vec![0; graph.len()];
        let mut way: Vec<(usize, Option<usize>, usize)> = Vec::new();
        for first in 0..graph.len() {
            if search.number[first] != usize::MAX {
                continue;
            }
            let start = search.order.len();
            search.meet(first);
            way.push((first, None, 0));
            while let Some(&mut (c, entered, ref mut tried)) = way.last_mut() {
                let Some(&(e, next)) = graph[c].get(*tried) else {
                    way.pop();
                    if let (Some(e), Some(&(before, _, _))) = (entered, way.last()) {
                        search.beyond[e] = search.number[c]..search.order.len();
                        search.rings[e] = passing[c];
                        passing[before] ^= passing[c];
                        if passing[c] == 0 {
                            search.bridges.push(e);
                        }
                    }
                    continue;
                };
                *tried += 1;
                if !on[e] || Some(e) == entered {
                    continue;
                }
                if search.number[next] == usize::MAX {
                    search.meet(next);
                    way.push((next, Some(e), 0));
                } else if search.number[next] < search.number[c] {
                    search.rings[e] = mark(e);
                    passing[c] ^= mark(e);
                    passing[next] ^= mark(e);
                }
            }
            search.joined.push(start..search.order.len());
        }
        search
    }

    fn meet(&mut self, place: usize) {
        self.number[place] = self.order.len();
        self.order.push(place);
    }

    fn joined_with(&self, place: usize) -> &Range<usize> {
        &self.joined[self.joined.partition_point(|run| run.end <= self.number[place])]
    }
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
