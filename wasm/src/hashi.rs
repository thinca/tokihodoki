//! 橋をかけろ (Hashikake): the techniques of `src/puzzles/hashi/techniques.ts`, finding what they
//! decide and the numbers their explanations tell, and the rules the board breaks.
//!
//! Each link has two elements in the edge layer, its first bridge (`2 * link`) and its second one
//! (`2 * link + 1`); only the first takes a cross.

use crate::engine::{edge, Candidate, Change, Puzzle, Raw, State, Technique, EDGES};

const UNKNOWN: u8 = 0;
const BRIDGE: u8 = 1;
const NONE: u8 = 2;
const MAX_BRIDGES: i32 = 2;
/// What an island without a number still takes: more than any link can.
const FREE: i32 = 1 << 20;

struct Link {
    from: usize,
    to: usize,
}

pub struct Hashi {
    /// Per island, its number, or -1.
    clues: Vec<i32>,
    links: Vec<Link>,
    links_of: Vec<Vec<usize>>,
    crossings: Vec<(usize, usize)>,
    crossings_of: Vec<Vec<usize>>,
}

/// The rules a board may break at once, numbered as `findContradiction` tells them.
pub const CROSSING: i32 = 0;
pub const TOO_MANY: i32 = 1;
pub const TOO_FEW: i32 = 2;
pub const APART: i32 = 3;
pub const SHORT: i32 = 4;

fn first(link: usize) -> usize {
    2 * link
}

fn second(link: usize) -> usize {
    2 * link + 1
}

fn ints(items: &[usize]) -> Vec<i32> {
    items.iter().map(|&x| x as i32).collect()
}

impl Hashi {
    /// `links` and `crossings` come as pairs of islands and of links, as `HashiProblem` has them.
    pub fn new(clues: Vec<i32>, links: Vec<i32>, crossings: Vec<i32>) -> Hashi {
        let links: Vec<Link> = links.chunks(2).map(|p| Link { from: p[0] as usize, to: p[1] as usize }).collect();
        let mut links_of = vec![Vec::new(); clues.len()];
        for (l, link) in links.iter().enumerate() {
            links_of[link.from].push(l);
            links_of[link.to].push(l);
        }
        let crossings: Vec<(usize, usize)> = crossings.chunks(2).map(|p| (p[0] as usize, p[1] as usize)).collect();
        let mut crossings_of = vec![Vec::new(); links.len()];
        for &(a, b) in &crossings {
            crossings_of[a].push(b);
            crossings_of[b].push(a);
        }
        Hashi { clues, links, links_of, crossings, crossings_of }
    }

    fn drawn(&self, s: &[u8], link: usize) -> i32 {
        (s[first(link)] == BRIDGE) as i32 + (s[second(link)] == BRIDGE) as i32
    }

    fn drawn_at(&self, s: &[u8], island: usize) -> i32 {
        self.links_of[island].iter().map(|&l| self.drawn(s, l)).sum()
    }

    fn remaining(&self, s: &[u8], island: usize) -> i32 {
        if self.clues[island] < 0 { FREE } else { self.clues[island] - self.drawn_at(s, island) }
    }

    fn other_end(&self, link: usize, island: usize) -> usize {
        let Link { from, to } = self.links[link];
        if from == island { to } else { from }
    }

    fn crossed_by(&self, s: &[u8], link: usize) -> Option<usize> {
        self.crossings_of[link].iter().copied().find(|&o| s[first(o)] == BRIDGE)
    }

    /// Whether the link is left to decide: undecided, and not closed by a bridge across it nor by an
    /// island at its end with its number reached, which the board shows with no mark.
    fn open(&self, s: &[u8], link: usize) -> bool {
        let Link { from, to } = self.links[link];
        s[first(link)] == UNKNOWN && self.crossed_by(s, link).is_none() && self.remaining(s, from) > 0 && self.remaining(s, to) > 0
    }

    /// `mostOf`: the most bridges the link can have, from what the board shows.
    fn most(&self, s: &[u8], link: usize) -> i32 {
        let has = self.drawn(s, link);
        if s[first(link)] == NONE || (has == 0 && self.crossed_by(s, link).is_some()) {
            return 0;
        }
        let Link { from, to } = self.links[link];
        has.max(MAX_BRIDGES.min(has + self.remaining(s, from)).min(has + self.remaining(s, to)))
    }

    /// `groupsOf`: per island, its group of islands joined by the links `joined` takes.
    fn groups(&self, joined: impl Fn(usize) -> bool) -> Vec<usize> {
        let mut group = vec![usize::MAX; self.clues.len()];
        let mut count = 0;
        for start in 0..group.len() {
            if group[start] != usize::MAX {
                continue;
            }
            group[start] = count;
            let mut stack = vec![start];
            while let Some(island) = stack.pop() {
                for &l in &self.links_of[island] {
                    let other = self.other_end(l, island);
                    if group[other] == usize::MAX && joined(l) {
                        group[other] = count;
                        stack.push(other);
                    }
                }
            }
            count += 1;
        }
        group
    }

    fn drawn_groups(&self, s: &[u8]) -> Vec<usize> {
        self.groups(|l| self.drawn(s, l) > 0)
    }

    /// `closingBridges`: how many more bridges on the link would close off the islands it joins.
    fn closing(&self, s: &[u8], link: usize, group: &[usize]) -> i32 {
        let Link { from, to } = self.links[link];
        let add = self.remaining(s, from);
        if self.clues[from] < 0 || add <= 0 || add != self.remaining(s, to) || self.drawn(s, link) + add > MAX_BRIDGES {
            return 0;
        }
        let joined: Vec<usize> = (0..group.len()).filter(|&i| group[i] == group[from] || group[i] == group[to]).collect();
        if joined.len() == group.len() {
            return 0;
        }
        if joined.iter().all(|&i| i == from || i == to || self.remaining(s, i) == 0) { add } else { 0 }
    }

    /// The other links of the island that still take bridges and the islands they would close off
    /// with it, when the island has just as many bridges left as the islands at their other ends
    /// take together, so that giving each of them all it takes reaches every number there.
    fn closing_together(&self, s: &[u8], island: usize, link: usize, group: &[usize]) -> Option<(Vec<usize>, Vec<usize>)> {
        let room = |l: usize| self.most(s, l) - self.drawn(s, l);
        let others: Vec<usize> = self.links_of[island].iter().copied().filter(|&m| m != link && room(m) > 0).collect();
        if self.clues[island] < 0 || others.len() < 2 || room(link) <= 0 {
            return None;
        }
        let ends: Vec<usize> = others.iter().map(|&m| self.other_end(m, island)).collect();
        let filled = others.iter().zip(&ends).all(|(&m, &j)| self.clues[j] >= 0 && self.remaining(s, j) == room(m));
        if !filled || ends.iter().map(|&j| self.remaining(s, j)).sum::<i32>() != self.remaining(s, island) {
            return None;
        }
        let joined: Vec<usize> = (0..group.len()).filter(|&x| group[x] == group[island] || ends.iter().any(|&j| group[x] == group[j])).collect();
        if joined.len() == group.len() || joined.iter().any(|&x| x != island && !ends.contains(&x) && self.remaining(s, x) != 0) {
            return None;
        }
        Some((others, joined.into_iter().filter(|&x| x != island).collect()))
    }

    fn most_apart(&self, s: &[u8], link: usize, group: &[usize]) -> i32 {
        let most = self.most(s, link);
        let closing = self.closing(s, link, group);
        if closing > 0 { most.min(self.drawn(s, link) + closing - 1) } else { most }
    }

    /// For each link of the island, the bridges it needs when the others take as many as `most`
    /// allows, where that is more than it has: (link, need, others).
    fn needs(&self, s: &[u8], island: usize, most: impl Fn(usize) -> i32) -> Vec<(usize, i32, i32)> {
        let clue = self.clues[island];
        if clue < 0 || self.remaining(s, island) <= 0 {
            return vec![];
        }
        let links = &self.links_of[island];
        let total: i32 = links.iter().map(|&l| most(l)).sum();
        links
            .iter()
            .filter_map(|&l| {
                let others = total - most(l);
                let need = (clue - others).min(2);
                (need > self.drawn(s, l)).then_some((l, need, others))
            })
            .collect()
    }

    /// `cappedByNumbers`: the islands at the other ends of the links that their numbers keep from two bridges.
    fn capped_by_numbers(&self, s: &[u8], island: usize, except: usize) -> Vec<usize> {
        self.links_of[island]
            .iter()
            .copied()
            .filter(|&l| l != except && s[first(l)] != NONE && !(self.drawn(s, l) == 0 && self.crossed_by(s, l).is_some()))
            .map(|l| (l, self.other_end(l, island)))
            .filter(|&(l, other)| self.drawn(s, l) + self.remaining(s, other) < 2)
            .map(|(_, other)| other)
            .collect()
    }

    /// The decided elements of the links, which a deduction from them follows.
    fn decided(&self, s: &[u8], links: impl IntoIterator<Item = usize>) -> Vec<Change> {
        links.into_iter().flat_map(|l| [first(l), second(l)]).filter(|&e| s[e] != UNKNOWN).map(|e| edge(e, s[e])).collect()
    }

    fn links_among(&self, islands: &[usize]) -> Vec<usize> {
        (0..self.links.len()).filter(|&l| islands.contains(&self.links[l].from) || islands.contains(&self.links[l].to)).collect()
    }

    fn up_to(&self, s: &[u8], link: usize, count: i32) -> Vec<Change> {
        let mut changes = Vec::new();
        if count >= 1 && s[first(link)] != BRIDGE {
            changes.push(edge(first(link), BRIDGE));
        }
        if count >= 2 && s[second(link)] != BRIDGE {
            changes.push(edge(second(link), BRIDGE));
        }
        changes
    }

    /// The links of the island without bridges that a bridge across them closes.
    fn crossed_links(&self, s: &[u8], island: usize) -> Vec<usize> {
        self.links_of[island].iter().copied().filter(|&l| s[first(l)] != NONE && self.drawn(s, l) == 0 && self.crossed_by(s, l).is_some()).collect()
    }

    /// The rule the board breaks, as `findContradiction` finds it, with the links or islands where:
    /// for an island short of bridges, the island, how many islands follow, those whose numbers keep
    /// its links from two bridges and then its links closed by bridges across them; for islands apart, the
    /// group closed off; for bridges too few to join the groups of islands, the bridges left and the
    /// groups.
    pub fn broken_by(&self, s: &[u8]) -> Option<(i32, Vec<usize>)> {
        if let Some(&(a, b)) = self.crossings.iter().find(|&&(a, b)| self.drawn(s, a) > 0 && self.drawn(s, b) > 0) {
            return Some((CROSSING, vec![a, b]));
        }
        let islands = 0..self.clues.len();
        if let Some(i) = islands.clone().find(|&i| self.remaining(s, i) < 0) {
            return Some((TOO_MANY, vec![i]));
        }
        if let Some(i) = islands.clone().find(|&i| self.clues[i] >= 0 && self.links_of[i].iter().map(|&l| self.most(s, l)).sum::<i32>() < self.clues[i]) {
            let capped = self.capped_by_numbers(s, i, usize::MAX);
            let mut at = vec![i, capped.len()];
            at.extend(capped);
            at.extend(self.crossed_links(s, i));
            return Some((TOO_FEW, at));
        }
        let group = self.groups(|l| self.most(s, l) > 0);
        if let Some(apart) = self.closed_off(s, &group) {
            return Some((APART, apart));
        }
        let (left, group) = self.left_to_join(s)?;
        let count = group.iter().max().map_or(0, |&g| g + 1);
        (left + 1 < count as i32).then(|| (SHORT, vec![left.max(0) as usize, count]))
    }

    /// The bridges left to draw, as the numbers tell how many there are in all, and the groups of
    /// islands they have to join.
    fn left_to_join(&self, s: &[u8]) -> Option<(i32, Vec<usize>)> {
        if self.clues.iter().any(|&c| c < 0) {
            return None;
        }
        let drawn: i32 = (0..self.links.len()).map(|l| self.drawn(s, l)).sum();
        Some((self.clues.iter().sum::<i32>() / 2 - drawn, self.drawn_groups(s)))
    }

    /// The islands of the group a player sees closed off, or none when all are in one: the group
    /// with the fewest islands short of their numbers, as one with all of them reached shows at once
    /// that it is shut in, then the smallest, then the first.
    fn closed_off(&self, s: &[u8], group: &[usize]) -> Option<Vec<usize>> {
        let count = group.iter().max().map_or(0, |&g| g + 1);
        if count <= 1 {
            return None;
        }
        let key = |g: usize| {
            let islands = members(group, &[g]);
            (islands.iter().filter(|&&i| self.remaining(s, i) > 0).count(), islands.len())
        };
        let best = (0..count).min_by_key(|&g| key(g)).unwrap_or(0);
        Some(members(group, &[best]))
    }

    /// The spare room of each island: the bridges its links can still take beyond what it needs.
    fn spare(&self, s: &[u8], island: usize) -> f64 {
        if self.clues[island] < 0 {
            return f64::INFINITY;
        }
        let room: i32 = self.links_of[island].iter().map(|&l| self.most(s, l) - self.drawn(s, l)).sum();
        (room - self.remaining(s, island)) as f64
    }
}

fn members(group: &[usize], of: &[usize]) -> Vec<usize> {
    (0..group.len()).filter(|&i| of.contains(&group[i])).collect()
}

/// facts: [[island, link, need, others, links, whether they all need as many, whether none of them
/// takes more than it needs], then what keeps the other links from two bridges: islands with their
/// numbers reached, islands with one bridge left beside those they have, islands of 1 with none yet,
/// and the bridges crossing links without one, then the links that take no more than they need]; the links of an island that need bridges come in
/// one, as counting the island tells them at once. A count naming as a reason an island that its
/// own count gives bridges to from no other island waits for that count, as a player reading that
/// island sees its bridges at once. Islands that can take bridges along the counted links alone come
/// first, as a player sees their bridges at a glance, before those weighing the most other links take.
fn island_count(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let groups: Vec<Vec<(usize, i32, i32)>> = (0..p.clues.len()).map(|i| p.needs(e, i, |l| p.most(e, l))).collect();
    let capped_of = |i: usize| {
        let mut capped: Vec<usize> = Vec::new();
        for &(m, _, _) in &groups[i] {
            for c in p.capped_by_numbers(e, i, m) {
                if !capped.contains(&c) {
                    capped.push(c);
                }
            }
        }
        capped
    };
    let alone: Vec<bool> = (0..p.clues.len()).map(|i| !groups[i].is_empty() && capped_of(i).iter().all(|&c| p.remaining(e, c) == 0)).collect();
    let mut found = Vec::new();
    for i in 0..p.clues.len() {
        let group = &groups[i];
        if !group.is_empty() {
            let (l, need, others) = group[0];
            let counted: Vec<usize> = group.iter().map(|g| g.0).collect();
            let capped = capped_of(i);
            if capped.iter().any(|&c| alone[c]) {
                continue;
            }
            let (mut reached, mut rest, mut ones) = (Vec::new(), Vec::new(), Vec::new());
            for other in capped {
                if p.remaining(e, other) == 0 {
                    reached.push(other);
                } else if p.drawn_at(e, other) > 0 {
                    rest.push(other);
                } else {
                    ones.push(other);
                }
            }
            let crossing: Vec<usize> = p.links_of[i]
                .iter()
                .filter(|&&m| !counted.contains(&m) && e[first(m)] != NONE && p.drawn(e, m) == 0)
                .filter_map(|&m| p.crossed_by(e, m))
                .collect();
            let mut around = vec![i];
            around.extend(reached.iter().chain(&rest).chain(&ones));
            let mut links = p.links_among(&around);
            for &c in &crossing {
                if !links.contains(&c) {
                    links.push(c);
                }
            }
            let elsewhere = p.links_of[i].iter().any(|&m| !counted.contains(&m) && p.most(e, m) > 0);
            let only_crossed = group.len() == 1 && reached.is_empty() && rest.is_empty() && ones.is_empty() && !crossing.is_empty();
            found.push((elsewhere, only_crossed, Raw {
                changes: group.iter().flat_map(|&(m, need, _)| p.up_to(e, m, need)).collect(),
                reasons: p.decided(e, links),
                facts: vec![
                    vec![
                        i as i32,
                        l as i32,
                        need,
                        others,
                        group.len() as i32,
                        i32::from(group.iter().all(|g| g.1 == need && g.2 == others)),
                        i32::from(group.iter().all(|&(m, need, _)| p.most(e, m) == need)),
                    ],
                    ints(&reached),
                    ints(&rest),
                    ints(&ones),
                    ints(&crossing),
                    group.iter().filter(|&&(m, need, _)| p.most(e, m) == need).map(|g| g.0 as i32).collect(),
                    vec![],
                ],
            }));
        }
    }
    let mut a = 0;
    while a < found.len() {
        if let Some(b) = (a + 1..found.len()).find(|&b| found[a].1 && found[b].1 && p.closed_alike(e, &found[a].2.facts, &found[b].2.facts)) {
            let (elsewhere, _, other) = found.remove(b);
            let (_, _, raw) = &mut found[a];
            raw.changes.extend(other.changes);
            for reason in other.reasons {
                if !raw.reasons.contains(&reason) {
                    raw.reasons.push(reason);
                }
            }
            raw.facts[6] = vec![other.facts[0][0], other.facts[0][1]];
            found[a].0 |= elsewhere;
        }
        a += 1;
    }
    found.sort_by_key(|&(elsewhere, _, _)| elsewhere);
    found.into_iter().map(|(_, _, raw)| raw).collect()
}

impl Hashi {
    /// Whether two counts of `island_count`, each giving bridges to one link of its island for want
    /// of others than those the same bridges cross, count alike the islands at the two ends of a
    /// link those bridges cross, as a player who sees the bridges close it sees both ends at once.
    fn closed_alike(&self, s: &[u8], a: &[Vec<i32>], b: &[Vec<i32>]) -> bool {
        let sorted = |v: &Vec<i32>| {
            let mut v = v.clone();
            v.sort_unstable();
            v.dedup();
            v
        };
        let (i, j) = (a[0][0] as usize, b[0][0] as usize);
        a[0][2..] == b[0][2..]
            && self.clues[i] == self.clues[j]
            && sorted(&a[4]) == sorted(&b[4])
            && self.links_of[i].iter().any(|&m| self.other_end(m, i) == j && self.crossed_by(s, m).is_some())
    }
}

/// facts: [[link], the islands of the group, [1] when bridges do not join them all yet]; first the
/// groups joined by bridges, then the islands that only one link joins to the rest, the fewer of
/// its two sides.
fn only_exit(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let group = p.drawn_groups(e);
    if group.iter().all(|&g| g == 0) {
        return vec![];
    }
    let count = group.iter().max().map_or(0, |&g| g + 1);
    let most: Vec<i32> = (0..p.links.len()).map(|l| p.most(e, l)).collect();
    let mut found = Vec::new();
    for g in 0..count {
        let exits: Vec<usize> = (0..p.links.len()).filter(|&l| (group[p.links[l].from] == g) != (group[p.links[l].to] == g) && most[l] > 0).collect();
        if exits.len() != 1 || e[first(exits[0])] != UNKNOWN {
            continue;
        }
        let islands = members(&group, &[g]);
        found.push(Raw {
            changes: vec![edge(first(exits[0]), BRIDGE)],
            reasons: p.decided(e, p.links_among(&islands)),
            facts: vec![vec![exits[0] as i32], ints(&islands), vec![]],
        });
    }
    for l in 0..p.links.len() {
        if e[first(l)] != UNKNOWN || most[l] == 0 || found.iter().any(|d| d.facts[0][0] == l as i32) {
            continue;
        }
        let side = p.groups(|x| x != l && most[x] > 0);
        let Link { from, to } = p.links[l];
        if side[from] == side[to] {
            continue;
        }
        let (near, far) = (members(&side, &[side[from]]), members(&side, &[side[to]]));
        let islands = if far.len() < near.len() { far } else { near };
        found.push(Raw {
            changes: vec![edge(first(l), BRIDGE)],
            reasons: p.decided(e, p.links_among(&islands)),
            facts: vec![vec![l as i32], ints(&islands), vec![1]],
        });
    }
    found
}

/// facts: [[link], the islands of the smaller side it joins to the rest, the islands of 1 that the
/// other ways between the two sides all pass].
fn past_ones(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let one = |i: usize| p.clues[i] == 1;
    let ends = |l: usize| (p.links[l].from, p.links[l].to);
    let mut found = Vec::new();
    for l in (0..p.links.len()).filter(|&l| e[first(l)] == UNKNOWN && p.most(e, l) > 0) {
        let (from, to) = ends(l);
        if one(from) || one(to) {
            continue;
        }
        let kept = |x: usize| x != l && p.most(e, x) > 0;
        let side = p.groups(|x| kept(x) && !one(ends(x).0) && !one(ends(x).1));
        let whole = p.groups(kept);
        if side[from] == side[to] || whole[from] != whole[to] {
            continue;
        }
        let (near, far) = (members(&side, &[side[from]]), members(&side, &[side[to]]));
        let islands = if far.len() < near.len() { far } else { near };
        let ones = p.groups(|x| kept(x) && one(ends(x).0) && one(ends(x).1));
        let beside = |inside: bool| -> Vec<usize> {
            (0..p.links.len())
                .filter(|&x| kept(x))
                .flat_map(|x| [ends(x), (ends(x).1, ends(x).0)])
                .filter(|&(i, other)| one(i) && !one(other) && islands.contains(&other) == inside)
                .map(|(i, _)| ones[i])
                .collect()
        };
        let (inner, outer) = (beside(true), beside(false));
        let passed: Vec<usize> = (0..p.clues.len()).filter(|&i| one(i) && inner.contains(&ones[i]) && outer.contains(&ones[i])).collect();
        found.push(Raw {
            changes: vec![edge(first(l), BRIDGE)],
            reasons: p.decided(e, p.links_among(&islands)),
            facts: vec![vec![l as i32], ints(&islands), ints(&passed)],
        });
    }
    found
}

/// facts: [[links], the islands they would close off, the island they share or none]; the links
/// of an island alone that each close it off with an island alone at their other end come in one,
/// as a player looking at the island sees them alike on its sides.
fn isolating(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let group = p.drawn_groups(e);
    let closing: Vec<usize> = (0..p.links.len()).filter(|&l| e[first(l)] == UNKNOWN && p.most(e, l) > 0 && p.closing(e, l, &group) == 1).collect();
    let closed_by = |l: usize| members(&group, &[group[p.links[l].from], group[p.links[l].to]]);
    let mut shared: Vec<(usize, Vec<usize>)> = Vec::new();
    for i in 0..p.clues.len() {
        let around: Vec<usize> = p.links_of[i].iter().copied().filter(|&l| closing.contains(&l) && closed_by(l).len() == 2).collect();
        if around.len() > 1 {
            shared.push((i, around));
        }
    }
    let mut found: Vec<(usize, Raw)> = Vec::new();
    for &l in &closing {
        if shared.iter().any(|(_, around)| around.contains(&l)) {
            continue;
        }
        let islands = closed_by(l);
        found.push((l, Raw { changes: vec![edge(first(l), NONE)], reasons: p.decided(e, p.links_among(&islands)), facts: vec![vec![l as i32], ints(&islands), vec![]] }));
    }
    for (i, around) in shared {
        let mut islands = vec![i];
        islands.extend(around.iter().map(|&l| p.other_end(l, i)));
        islands.sort_unstable();
        found.push((around[0], Raw {
            changes: around.iter().map(|&l| edge(first(l), NONE)).collect(),
            reasons: p.decided(e, p.links_among(&islands)),
            facts: vec![ints(&around), ints(&islands), vec![i as i32]],
        }));
    }
    found.sort_by_key(|&(l, _)| l);
    found.into_iter().map(|(_, raw)| raw).collect()
}

/// facts: [[link], the islands a bridge on it would keep from the rest, the links to them that it
/// crosses, the islands at its ends whose numbers it reaches]; a bridge closes the links across it
/// and the other links of an island it gives its last bridge, which may leave some islands no link
/// to the rest: the fewest of those it parts are told. The links `isolating` tells are left to it.
fn blocking(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let group = p.drawn_groups(e);
    let most: Vec<i32> = (0..p.links.len()).map(|l| p.most(e, l)).collect();
    let mut found = Vec::new();
    for l in 0..p.links.len() {
        if e[first(l)] != UNKNOWN || most[l] == 0 || p.closing(e, l, &group) == 1 {
            continue;
        }
        let Link { from, to } = p.links[l];
        let reached: Vec<usize> = [from, to].into_iter().filter(|&i| p.remaining(e, i) == 1).collect();
        let crossed: Vec<usize> = p.crossings_of[l].iter().copied().filter(|&x| most[x] > 0).collect();
        if reached.is_empty() && crossed.is_empty() {
            continue;
        }
        let mut bridged = e.to_vec();
        bridged[first(l)] = BRIDGE;
        let after = p.groups(|x| p.most(&bridged, x) > 0);
        let Some(apart) = (1..=after.iter().max().copied().unwrap_or(0)).map(|g| members(&after, &[g])).chain([members(&after, &[0])]).min_by_key(|m| m.len()).filter(|m| m.len() < after.len())
        else {
            continue;
        };
        let exits: Vec<usize> = (0..p.links.len()).filter(|&x| x != l && most[x] > 0 && apart.contains(&p.links[x].from) != apart.contains(&p.links[x].to)).collect();
        let blocked: Vec<usize> = exits.iter().copied().filter(|x| crossed.contains(x)).collect();
        let full: Vec<usize> = reached.into_iter().filter(|&i| exits.iter().any(|&x| !crossed.contains(&x) && (p.links[x].from == i || p.links[x].to == i))).collect();
        let mut around = apart.clone();
        around.extend(full.iter().filter(|i| !apart.contains(i)));
        let mut links = p.links_among(&around);
        for &x in &blocked {
            if !links.contains(&x) {
                links.push(x);
            }
        }
        found.push(Raw {
            changes: vec![edge(first(l), NONE)],
            reasons: p.decided(e, links),
            facts: vec![vec![l as i32], ints(&apart), ints(&blocked), ints(&full)],
        });
    }
    found
}

/// facts: [[island, link, need, others, the most each capped link takes or -1 if they differ, whether
/// the link takes no more than it needs], the capped links, the islands besides the island that the
/// capped links would close off, the islands at the other ends of the capped links where counting
/// with the same caps gives bridges too, and for each link they need bridges on, the most the other
/// links of its island take, then whether the islands counted have all those bridges drawn already,
/// then the islands whose numbers are reached that close the other links of the islands counted]
fn count_apart(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let group = p.drawn_groups(e);
    let mut found = Vec::new();
    for i in 0..p.clues.len() {
        let plain = p.needs(e, i, |l| p.most(e, l));
        for (l, need, others) in p.needs(e, i, |l| p.most_apart(e, l, &group)) {
            if plain.iter().find(|n| n.0 == l).map_or(0, |n| n.1) >= need {
                continue;
            }
            let capped: Vec<usize> = p.links_of[i].iter().copied().filter(|&m| m != l && p.most_apart(e, m, &group) < p.most(e, m)).collect();
            let caps: Vec<i32> = capped.iter().map(|&m| p.most_apart(e, m, &group)).collect();
            // A link that any bridge would close off is crossed out by `isolating` first, and the count goes on without it.
            if caps.contains(&0) {
                continue;
            }
            let cap = if caps.iter().all(|&c| c == caps[0]) { caps[0] } else { -1 };
            let mut closed: Vec<usize> = Vec::new();
            for &m in &capped {
                let Link { from, to } = p.links[m];
                for c in members(&group, &[group[from], group[to]]) {
                    if c != i && !closed.contains(&c) {
                        closed.push(c);
                    }
                }
            }
            closed.sort_unstable();
            let mut around = vec![i];
            around.extend(&closed);
            let mut changes = p.up_to(e, l, need);
            let mut far: Vec<usize> = Vec::new();
            let mut far_others: Vec<i32> = Vec::new();
            let mut all_drawn = p.drawn_at(e, i) - p.drawn(e, l) == others;
            for &m in &capped {
                let j = p.other_end(m, i);
                let plain_j = p.needs(e, j, |k| p.most(e, k));
                for (k, need_j, others_j) in p.needs(e, j, |k| if capped.contains(&k) { p.most_apart(e, k, &group) } else { p.most(e, k) }) {
                    if capped.contains(&k) || plain_j.iter().find(|n| n.0 == k).map_or(0, |n| n.1) >= need_j {
                        continue;
                    }
                    for change in p.up_to(e, k, need_j) {
                        if !changes.contains(&change) {
                            changes.push(change);
                        }
                    }
                    if !far.contains(&j) {
                        far.push(j);
                    }
                    far_others.push(others_j);
                    all_drawn &= p.drawn_at(e, j) - p.drawn(e, k) == others_j;
                }
            }
            let needing: Vec<usize> = changes.iter().map(|ch| ch.index as usize / 2).collect();
            let mut reached: Vec<usize> = Vec::new();
            for &x in std::iter::once(&i).chain(&far) {
                for &m in &p.links_of[x] {
                    if needing.contains(&m) || capped.contains(&m) || e[first(m)] == NONE || p.drawn(e, m) > 0 || p.crossed_by(e, m).is_some() {
                        continue;
                    }
                    let other = p.other_end(m, x);
                    if p.remaining(e, other) == 0 && !around.contains(&other) && !far.contains(&other) && !reached.contains(&other) {
                        reached.push(other);
                    }
                }
            }
            around.extend(&reached);
            found.push(Raw {
                changes,
                reasons: p.decided(e, p.links_among(&around)),
                facts: vec![
                    vec![i as i32, l as i32, need, others, cap, i32::from(p.most(e, l) == need)],
                    ints(&capped),
                    ints(&closed),
                    ints(&far),
                    far_others,
                    vec![i32::from(all_drawn)],
                    ints(&reached),
                ],
            });
        }
    }
    // A player sees the pattern first where it closes off the fewest islands, as between two 2s;
    // the larger groups are left for after those.
    found.retain(|d| !d.changes.is_empty());
    if let Some(least) = found.iter().map(|d| d.facts[2].len()).min() {
        found.retain(|d| d.facts[2].len() == least);
    }
    found
}

/// facts: [[island, link], the other links of the island that still take bridges, the islands
/// they would close off with it, the islands whose numbers are reached that close the links it
/// has left]
fn used_up(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let group = p.drawn_groups(e);
    let mut found = Vec::new();
    for i in 0..p.clues.len() {
        for &l in &p.links_of[i] {
            let Some((filled, closed)) = p.closing_together(e, i, l, &group) else { continue };
            let reached: Vec<usize> = p.links_of[i]
                .iter()
                .filter(|&&m| m != l && !filled.contains(&m) && e[first(m)] != NONE && p.drawn(e, m) == 0 && p.crossed_by(e, m).is_none())
                .map(|&m| p.other_end(m, i))
                .filter(|&other| p.remaining(e, other) == 0)
                .collect();
            let mut around = vec![i];
            around.extend(&closed);
            around.extend(&reached);
            found.push(Raw {
                changes: vec![edge(first(l), BRIDGE)],
                reasons: p.decided(e, p.links_among(&around)),
                facts: vec![vec![i as i32, l as i32], ints(&filled), ints(&closed), ints(&reached)],
            });
        }
    }
    found
}

/// facts: [[island, island, the bridges they still need together], the islands beside both that
/// take fewer bridges than their links to the two could, [the bridges those take together], the
/// links of the two that cross, in pairs, [the most bridges the pairs take together], the links
/// that need bridges, for each of them (which of the two islands it is of, the bridges it needs,
/// the most it takes), [the most the links left take together], those of them that need none]; the
/// two islands are counted as one where an island beside both or links crossing each other keep
/// them from taking all that their links could, and the bridges missing then go to the links left,
/// where counting either island alone gives fewer.
fn pair_count(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let room = |l: usize| p.most(e, l) - p.drawn(e, l);
    let open = |i: usize| -> Vec<usize> { p.links_of[i].iter().copied().filter(|&l| room(l) > 0).collect() };
    let counted = |i: usize| p.clues[i] >= 0 && p.remaining(e, i) > 0;
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    for k in 0..p.clues.len() {
        let beside: Vec<usize> = open(k).into_iter().map(|l| p.other_end(l, k)).collect();
        for (x, &a) in beside.iter().enumerate() {
            for &b in &beside[x + 1..] {
                pairs.push((a.min(b), a.max(b)));
            }
        }
    }
    for &(h, v) in &p.crossings {
        if room(h) > 0 && room(v) > 0 {
            for a in [p.links[h].from, p.links[h].to] {
                for b in [p.links[v].from, p.links[v].to] {
                    pairs.push((a.min(b), a.max(b)));
                }
            }
        }
    }
    pairs.sort_unstable();
    pairs.dedup();
    let mut found = Vec::new();
    for (a, b) in pairs {
        if !counted(a) || !counted(b) {
            continue;
        }
        let (of_a, of_b) = (open(a), open(b));
        if of_a.iter().any(|l| of_b.contains(l)) {
            continue;
        }
        let mut single: Vec<(usize, usize)> = of_a.iter().map(|&l| (l, 0)).chain(of_b.iter().map(|&l| (l, 1))).collect();
        let mut shared: Vec<usize> = Vec::new();
        let mut crossing: Vec<usize> = Vec::new();
        let (mut shared_most, mut crossing_most) = (0, 0);
        for &l in &of_a {
            let k = p.other_end(l, a);
            for &m in &of_b {
                let limited = p.other_end(m, b) == k && p.clues[k] >= 0 && p.remaining(e, k) < room(l) + room(m);
                let crossed = p.crossings_of[l].contains(&m);
                if !limited && !crossed {
                    continue;
                }
                single.retain(|&(x, _)| x != l && x != m);
                if limited {
                    shared.push(k);
                    shared_most += p.remaining(e, k);
                } else {
                    crossing.extend([l, m]);
                    crossing_most += room(l).max(room(m));
                }
            }
        }
        if shared.is_empty() && crossing.is_empty() {
            continue;
        }
        let needed = p.remaining(e, a) + p.remaining(e, b);
        let rest: i32 = single.iter().map(|&(l, _)| room(l)).sum();
        let short = needed - shared_most - crossing_most - rest;
        let alone = |l: usize, of: usize| {
            let i = if of == 0 { a } else { b };
            p.needs(e, i, |m| p.most(e, m)).iter().find(|n| n.0 == l).map_or(0, |n| n.1 - p.drawn(e, l))
        };
        let needing: Vec<(usize, usize, i32)> =
            single.iter().map(|&(l, of)| (l, of, short + room(l))).filter(|&(l, of, need)| need > alone(l, of).max(0) && need <= room(l)).collect();
        if needing.is_empty() {
            continue;
        }
        let mut around = vec![a, b];
        around.extend(&shared);
        let mut links = p.links_among(&around);
        for &l in &crossing {
            if !links.contains(&l) {
                links.push(l);
            }
        }
        found.push(Raw {
            changes: needing.iter().flat_map(|&(l, _, need)| p.up_to(e, l, p.drawn(e, l) + need)).collect(),
            reasons: p.decided(e, links),
            facts: vec![
                vec![a as i32, b as i32, needed],
                ints(&shared),
                vec![shared_most],
                ints(&crossing),
                vec![crossing_most],
                needing.iter().map(|n| n.0 as i32).collect(),
                needing.iter().flat_map(|&(l, of, need)| [of as i32, need, room(l)]).collect(),
                vec![rest],
                single.iter().filter(|&&(l, _)| needing.iter().all(|n| n.0 != l)).map(|&(l, _)| l as i32).collect(),
            ],
        });
    }
    found
}

/// facts: [[0, the bridges left, the groups of islands], the islands of a group, its links without
/// a bridge] for the links inside a group, or [[1, the bridges left, the groups, island, the
/// bridges it needs, the groups it can reach], the links that need a bridge, its links to groups
/// more than one of them leads to] for an island that needs a bridge to each group it can reach,
/// unless counting the island gives them all; when the bridges left are one fewer than the groups,
/// each of them has to join two groups, so that none goes inside a group and no two go between
/// the same groups.
fn bridge_total(p: &Hashi, s: &State) -> Vec<Raw> {
    let e = &s.edges;
    let Some((left, group)) = p.left_to_join(e) else { return vec![] };
    let count = group.iter().max().map_or(0, |&g| g + 1);
    if left <= 0 || left + 1 != count as i32 {
        return vec![];
    }
    let head = |kind: i32| vec![kind, left, count as i32];
    let mut found = Vec::new();
    for g in 0..count {
        let inside: Vec<usize> = (0..p.links.len()).filter(|&l| group[p.links[l].from] == g && group[p.links[l].to] == g && p.open(e, l)).collect();
        if inside.is_empty() {
            continue;
        }
        let islands = members(&group, &[g]);
        found.push(Raw {
            changes: inside.iter().map(|&l| edge(first(l), NONE)).collect(),
            reasons: p.decided(e, p.links_among(&islands)),
            facts: vec![head(0), ints(&islands), ints(&inside)],
        });
    }
    for i in 0..p.clues.len() {
        let needed = p.remaining(e, i);
        if needed <= 0 {
            continue;
        }
        let reaching: Vec<(usize, usize)> = p.links_of[i].iter().copied().filter(|&l| p.most(e, l) > p.drawn(e, l)).map(|l| (l, group[p.other_end(l, i)])).filter(|&(_, g)| g != group[i]).collect();
        let mut reached: Vec<usize> = reaching.iter().map(|&(_, g)| g).collect();
        reached.sort_unstable();
        reached.dedup();
        if reached.len() as i32 != needed {
            continue;
        }
        let alone = |g: usize| reaching.iter().filter(|r| r.1 == g).count() == 1;
        let plain = p.needs(e, i, |l| p.most(e, l));
        let needing: Vec<usize> = reaching.iter().filter(|&&(_, g)| alone(g)).map(|r| r.0).collect();
        if needing.iter().all(|l| plain.iter().any(|n| n.0 == *l)) {
            continue;
        }
        let together: Vec<usize> = reaching.iter().filter(|&&(_, g)| !alone(g)).map(|r| r.0).collect();
        let mut facts = head(1);
        facts.extend([i as i32, needed, reached.len() as i32]);
        found.push(Raw {
            changes: needing.iter().map(|&l| edge(first(l), BRIDGE)).collect(),
            reasons: p.decided(e, p.links_among(&[i])),
            facts: vec![facts, ints(&needing), ints(&together)],
        });
    }
    found
}

/// In the order of `hashiTechniques` sorted by difficulty.
pub const TECHNIQUE_IDS: [&str; 9] = [
    "hashi.island-count",
    "hashi.only-exit",
    "hashi.isolating",
    "hashi.blocking",
    "hashi.count-apart",
    "hashi.used-up",
    "hashi.past-ones",
    "hashi.pair-count",
    "hashi.bridge-total",
];

const TECHNIQUES: [Technique<Hashi>; 9] = [
    Technique { difficulty: 2, merges: false, find: island_count },
    Technique { difficulty: 3, merges: false, find: only_exit },
    Technique { difficulty: 4, merges: false, find: isolating },
    Technique { difficulty: 5, merges: false, find: blocking },
    Technique { difficulty: 5, merges: false, find: count_apart },
    Technique { difficulty: 5, merges: false, find: used_up },
    Technique { difficulty: 5, merges: false, find: past_ones },
    Technique { difficulty: 6, merges: false, find: pair_count },
    Technique { difficulty: 7, merges: false, find: bridge_total },
];

impl Puzzle for Hashi {
    fn techniques(&self) -> &[Technique<Self>] {
        &TECHNIQUES
    }

    fn broken(&self, s: &State) -> bool {
        self.broken_by(&s.edges).is_some()
    }

    /// Links whose first bridge is undecided, those of islands with the least room to spare first.
    fn candidates(&self, s: &State) -> Vec<Candidate> {
        let e = &s.edges;
        let spare: Vec<f64> = (0..self.clues.len()).map(|i| self.spare(e, i)).collect();
        let keyed: Vec<(usize, Vec<f64>)> = (0..self.links.len())
            .filter(|&l| self.open(e, l))
            .map(|l| (l, vec![spare[self.links[l].from].min(spare[self.links[l].to]), l as f64]))
            .collect();
        crate::engine::sort_by_key(keyed).into_iter().map(|l| Candidate { layer: EDGES, index: first(l), values: vec![BRIDGE, NONE] }).collect()
    }
}
