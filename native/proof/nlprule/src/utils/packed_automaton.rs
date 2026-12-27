//! A compact form of an [Automaton] for files, less than half as large as its bytes after a general compression.
//!
//! The automaton is visited from the root, each node at the first edge which leads to it. The next label, whether it is
//! the last one of the node, and whether the edge leads to a new node or which known one, are written with an adaptive
//! arithmetic coder. The probabilities depend on the previous labels and are learned from what was already
//! written, so the reader learns the same ones. This only uses integers, so it is the same on all platforms.
//!
//! Nodes are finished in the same order as in the original automaton, so reading creates exactly the same bytes.

use super::automaton::{write_node, Automaton, Node, END};
use serde::{Deserialize, Serialize};

/// The probability of a one is a number of this many bits.
const PRECISION: u32 = 16;

/// `65536 / (1 + exp(-x))` for x from -8 to 8 in steps of 0.5
#[rustfmt::skip]
const LOGISTIC: [i32; 33] = [
    22, 36, 60, 98, 162, 267, 439, 720, 1179, 1921, 3108, 4971, 7812, 11955, 17625, 24743, 32768, 40793, 47911, 53581,
    57724, 60565, 62428, 63615, 64357, 64816, 65097, 65269, 65374, 65438, 65476, 65500, 65514,
];

/// The largest value of [logit], for the probability 1. One is 256.
const MAX_LOGIT: i32 = 2047;

fn logistic(value: i32) -> i32 {
    let value = value.max(-MAX_LOGIT).min(MAX_LOGIT) + 2048;
    let (index, rest) = ((value >> 7) as usize, value & 127);
    (LOGISTIC[index] * (128 - rest) + LOGISTIC[index + 1] * rest + 64) >> 7
}

/// The inverse of [logistic], for probabilities of 12 bits
fn logits() -> Vec<i16> {
    let mut value = -MAX_LOGIT;
    (0..1 << 12)
        .map(|probability| {
            while value < MAX_LOGIT && logistic(value) < probability << (PRECISION - 12) {
                value += 1;
            }
            value as i16
        })
        .collect()
}

/// Reads or writes bits which have a known probability.
enum Coder<'a> {
    Reader { bytes: &'a [u8], low: u32, high: u32, value: u32 },
    Writer { bytes: Vec<u8>, low: u32, high: u32 },
}

impl<'a> Coder<'a> {
    fn reader(bytes: &'a [u8]) -> Self {
        let mut coder = Coder::Reader { bytes, low: 0, high: u32::MAX, value: 0 };
        if let Coder::Reader { bytes, value, .. } = &mut coder {
            for _ in 0..4 {
                *value = *value << 8 | next_byte(bytes);
            }
        }
        coder
    }

    /// Writes the bit, or reads it and ignores the argument.
    #[inline]
    fn code(&mut self, bit: bool, probability: u32) -> bool {
        let middle = |low: u32, high: u32| low + ((high - low) as u64 * probability as u64 >> PRECISION) as u32;
        match self {
            Coder::Reader { bytes, low, high, value } => {
                let middle = middle(*low, *high);
                let bit = *value <= middle;
                if bit {
                    *high = middle;
                } else {
                    *low = middle + 1;
                }
                while (*low ^ *high) >> 24 == 0 {
                    *low <<= 8;
                    *high = *high << 8 | 0xff;
                    *value = *value << 8 | next_byte(bytes);
                }
                bit
            }
            Coder::Writer { bytes, low, high } => {
                let middle = middle(*low, *high);
                if bit {
                    *high = middle;
                } else {
                    *low = middle + 1;
                }
                while (*low ^ *high) >> 24 == 0 {
                    bytes.push((*high >> 24) as u8);
                    *low <<= 8;
                    *high = *high << 8 | 0xff;
                }
                bit
            }
        }
    }
}

/// Zeros follow after the end.
fn next_byte(bytes: &mut &[u8]) -> u32 {
    match bytes.split_first() {
        Some((byte, rest)) => {
            *bytes = rest;
            *byte as u32
        }
        None => 0,
    }
}

/// Predicts bits from several contexts, and learns how much each of them can be trusted.
struct Predictor<const CONTEXTS: usize> {
    /// For each context, probabilities of 22 bits and how often they were used in the lower 10 bits
    slots: Vec<u32>,
    mask: usize,
    weights: Vec<[i32; CONTEXTS]>,
}

/// Probabilities adapt to at least 1 / `MAX_USES` of the last bits.
const MAX_USES: u32 = 60;

impl<const CONTEXTS: usize> Predictor<CONTEXTS> {
    /// `size` is the number of slots for each context (a power of two), `sets` the number of sets of weights.
    fn new(size: usize, sets: usize) -> Self {
        Predictor {
            slots: vec![1 << 31; size * CONTEXTS],
            mask: size - 1,
            weights: vec![[(1 << 16) * 2 / (CONTEXTS as i32 + 1); CONTEXTS]; sets],
        }
    }

    /// Codes one bit, `offset` is added to each context.
    #[inline]
    fn code(&mut self, coder: &mut Coder, tables: &Tables, contexts: &[u32; CONTEXTS], offset: usize, set: usize, bit: bool) -> bool {
        let mut inputs = [0; CONTEXTS];
        let mut indices = [0; CONTEXTS];
        let mut sum = 0i64;
        let weights = &mut self.weights[set];
        for i in 0..CONTEXTS {
            indices[i] = i * (self.mask + 1) + ((contexts[i] as usize + offset) & self.mask);
            let slot = self.slots[indices[i]];
            // nothing is known in a new context
            if slot & 1023 != 0 {
                inputs[i] = tables.logits[(slot >> 20) as usize] as i32;
                sum += inputs[i] as i64 * weights[i] as i64;
            }
        }
        let probability = logistic((sum >> 16) as i32);
        let bit = coder.code(bit, probability as u32);

        let error = ((bit as i32) << PRECISION) - probability;
        for i in 0..CONTEXTS {
            weights[i] += (inputs[i] * (error >> 2) + (1 << 13)) >> 14;
            let slot = &mut self.slots[indices[i]];
            let (current, uses) = ((*slot >> 10) as i32, *slot & 1023);
            let target = if bit { (1 << 22) - 1 } else { 0 };
            let updated = current + ((target - current) as i64 * tables.rates[uses as usize] as i64 >> 16) as i32;
            *slot = (updated as u32) << 10 | (uses + 1).min(MAX_USES);
        }
        bit
    }
}

struct Tables {
    logits: Vec<i16>,
    /// How fast a probability adapts, for each number of uses
    rates: Vec<u32>,
}

/// How often each known node was the target of an edge, as a tree of sums. Each known node also counts once.
struct Targets {
    uses: Vec<u32>,
    /// The number of known nodes
    known: usize,
    /// The number of levels of the tree
    levels: u32,
    /// The weight of all known nodes
    total: u32,
}

/// The weight of one use, compared to a node which was not used again
const USE_WEIGHT: u32 = 24;

impl Targets {
    fn new(nodes: usize) -> Self {
        let leaves = nodes.next_power_of_two();
        Targets { uses: vec![0; leaves], known: 0, levels: leaves.trailing_zeros(), total: 0 }
    }

    /// Adds the next node.
    fn add(&mut self) {
        self.known += 1;
        self.total += 1;
    }

    /// Codes the number of a known node.
    fn code(&mut self, coder: &mut Coder, node: usize) -> usize {
        // the tree has the uses of the right half of each part, so one step only needs one of them
        let mut index = 1;
        let mut start = 0;
        let mut total = self.total;
        for level in (0..self.levels).rev() {
            let half = 1 << level;
            let middle = start + half;
            let known = self.known.saturating_sub(middle).min(half) as u32;
            let right = known + self.uses[index];
            let is_right = if right == 0 {
                false
            } else if right == total {
                true
            } else {
                let probability = ((right as u64) << PRECISION) / total as u64;
                coder.code(node & half != 0, (probability as u32).max(1).min((1 << PRECISION) - 1))
            };
            if is_right {
                self.uses[index] += USE_WEIGHT;
                start = middle;
                total = right;
            } else {
                total -= right;
            }
            index = 2 * index + is_right as usize;
        }
        self.total += USE_WEIGHT;
        start
    }
}

/// The labels before an edge, the last one in the lowest byte
type Path = u64;

/// Hash of the last labels
fn hash(path: Path, length: u32) -> u32 {
    let labels = path & (u64::MAX >> (64 - 8 * length));
    ((labels + length as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 32) as u32
}

/// Numbers of labels which decide what a likely known target is
const TARGET_CONTEXTS: [u32; 4] = [6, 4, 3, 2];

/// Number of sets of weights for the labels
const LABEL_SETS: usize = 256;

/// The code of a label by its rank, after a one. Frequent labels have short codes, so there are fewer bits to predict:
/// "0" and three bits, "10" and three bits, "110" and four bits, or "111" and eight bits.
fn code(rank: usize) -> u32 {
    let rank = rank as u32;
    match rank {
        0..=7 => 0b1_0 << 3 | rank,
        8..=15 => 0b1_10 << 3 | (rank - 8),
        16..=31 => 0b1_110 << 4 | (rank - 16),
        _ => 0b1_111 << 8 | rank,
    }
}

/// The rank for a complete code
fn rank(code: u32) -> Option<usize> {
    let rank = match code {
        0b1_0_000..=0b1_0_111 => code & 7,
        0b1_10_000..=0b1_10_111 => 8 + (code & 7),
        0b1_110_0000..=0b1_110_1111 => 16 + (code & 15),
        0b1_111_0000_0000..=0b1_111_1111_1111 => code & 255,
        _ => return None,
    };
    Some(rank as usize)
}

struct Packer<'a> {
    /// The labels, frequent ones first
    label_order: &'a [u8],
    /// The code of each label
    codes: [u32; 256],
    coder: Coder<'a>,
    tables: Tables,
    labels: Predictor<6>,
    last_edges: Predictor<4>,
    known_nodes: Predictor<4>,
    guesses: Predictor<3>,
    /// The last target after the same labels, for each of [TARGET_CONTEXTS]
    last_targets: Vec<u32>,
    targets: Targets,
    /// The position of each finished node
    positions: Vec<u32>,
    /// The automaton in its usual form
    bytes: Vec<u8>,
    /// The edges of the nodes which are not finished yet
    edges: Vec<(u8, u32)>,
}

impl<'a> Packer<'a> {
    fn new(coder: Coder<'a>, label_order: &'a [u8], nodes: usize) -> Self {
        // small automata do not need large tables, and larger ones would hardly be better, but slower
        let size = (nodes * 4).next_power_of_two().max(1 << 10).min(1 << 18);
        let mut targets = Targets::new(nodes + 1);
        targets.add();
        let mut codes = [0; 256];
        for (rank, label) in label_order.iter().enumerate() {
            codes[*label as usize] = code(rank);
        }
        Packer {
            label_order,
            codes,
            coder,
            tables: Tables {
                logits: logits(),
                rates: (0..=MAX_USES).map(|uses| (1 << 17) / (2 * uses + 3)).collect(),
            },
            labels: Predictor::new(size, LABEL_SETS),
            last_edges: Predictor::new(size / 4, 4),
            known_nodes: Predictor::new(size / 4, 2),
            guesses: Predictor::new(size / 4, TARGET_CONTEXTS.len()),
            last_targets: vec![END; TARGET_CONTEXTS.len() * size / 4],
            targets,
            positions: Vec::with_capacity(nodes),
            bytes: Vec::new(),
            edges: Vec::new(),
        }
    }

    /// Writes the node and the ones after it, or reads them if there is none. Returns the position.
    fn node(&mut self, mut source: Option<Node>, path: Path) -> u32 {
        let first = self.edges.len();
        let mut previous = 0;
        loop {
            let edge = source.as_mut().and_then(|node| node.next_edge());
            let (label, target, is_last) = edge.unwrap_or((0, END, false));
            let label = self.label(label, path, previous, self.edges.len() - first);
            let path = path << 8 | label as u64;
            let is_last = self.is_last(is_last, path, self.edges.len() - first);
            let target = self.target(source, target, path, is_last);
            self.edges.push((label, target));
            previous = label;
            if is_last {
                break;
            }
        }
        let position = self.bytes.len() as u32;
        write_node(&mut self.bytes, &self.edges[first..]);
        self.edges.truncate(first);
        self.positions.push(position);
        self.targets.add();
        position
    }

    fn label(&mut self, label: u8, path: Path, previous: u8, index: usize) -> u8 {
        let later = (index > 0) as u32;
        let before = previous as u32 | later << 8;
        let mut contexts = [
            before,
            hash(path, 1) ^ before,
            hash(path, 2) ^ before,
            hash(path, 3) ^ before,
            hash(path, 3) ^ later << 9,
            hash(path, 5) ^ before,
        ];
        let code = self.codes[label as usize];
        // the bits which are known, after a one
        let mut known = 1;
        for i in 0.. {
            // the slots for four bits are next to each other, so they are loaded at once
            if i % 4 == 0 {
                for context in &mut contexts {
                    *context = context.wrapping_add(known).wrapping_mul(0x9E37_79B1).rotate_left(16) & !15;
                }
            }
            let offset = known & ((1 << (i % 4)) - 1) | 1 << (i % 4);
            let set = known as usize % LABEL_SETS;
            // the code is after a one, too
            let bit = code >> (30 - code.leading_zeros()).saturating_sub(i) & 1 == 1;
            let bit = self.labels.code(&mut self.coder, &self.tables, &contexts, offset as usize, set, bit);
            known = known << 1 | bit as u32;
            if let Some(rank) = rank(known) {
                return self.label_order[rank];
            }
        }
        unreachable!()
    }

    fn is_last(&mut self, is_last: bool, path: Path, index: usize) -> bool {
        let count = index.min(15) as u32;
        let salt = count.wrapping_mul(0x85EB_CA6B);
        let contexts = [
            count << 8 | path as u32 & 0xff,
            hash(path, 2) ^ salt,
            hash(path, 3) ^ salt,
            hash(path, 5) ^ salt,
        ];
        self.last_edges.code(&mut self.coder, &self.tables, &contexts, 0, index.min(3), is_last)
    }

    /// The end of an entry only depends on the label: the automata have no information about it, so it is coded like a
    /// known node.
    fn target(&mut self, source: Option<Node>, target: u32, path: Path, is_last: bool) -> u32 {
        let salt = (is_last as u32).wrapping_mul(0x85EB_CA6B);
        let contexts = [hash(path, 1) ^ salt, hash(path, 2) ^ salt, hash(path, 3) ^ salt, hash(path, 5) ^ salt];
        let is_known = target == END || (target as usize) < self.bytes.len();
        let is_known = self.known_nodes.code(&mut self.coder, &self.tables, &contexts, 0, is_last as usize, is_known);
        let size = self.last_targets.len() / TARGET_CONTEXTS.len();
        let mut slots = [0; TARGET_CONTEXTS.len()];
        for (i, length) in TARGET_CONTEXTS.iter().enumerate() {
            slots[i] = i * size + ((hash(path, *length) ^ salt) as usize & (size - 1));
        }
        let target = if is_known {
            self.known_target(target, path, &slots)
        } else {
            self.node(source.map(|node| node.at(target)), path)
        };
        for slot in &slots {
            self.last_targets[*slot] = target;
        }
        target
    }

    fn known_target(&mut self, target: u32, path: Path, slots: &[usize; TARGET_CONTEXTS.len()]) -> u32 {
        let mut tried = [None; TARGET_CONTEXTS.len()];
        for (i, slot) in slots.iter().enumerate() {
            let guess = self.last_targets[*slot];
            if tried[..i].contains(&Some(guess)) {
                continue;
            }
            tried[i] = Some(guess);
            let contexts = [*slot as u32, guess.wrapping_mul(0x9E37_79B1) >> 8, hash(path, 1) ^ i as u32];
            if self.guesses.code(&mut self.coder, &self.tables, &contexts, 0, i, guess == target) {
                return guess;
            }
        }
        // the end of an entry, or the number of a finished node
        let node = match target {
            END => 0,
            _ => self.positions.binary_search(&target).map_or(0, |node| node + 1),
        };
        let node = self.targets.code(&mut self.coder, node);
        match node {
            0 => END,
            _ => self.positions[node - 1],
        }
    }
}

/// An automaton in the compact form
#[derive(Serialize, Deserialize)]
pub(super) struct PackedAutomaton {
    nodes: u32,
    /// All labels, frequent ones first
    #[serde(with = "serde_bytes")]
    label_order: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub(super) bytes: Vec<u8>,
}

impl From<Automaton> for PackedAutomaton {
    fn from(automaton: Automaton) -> Self {
        let mut nodes = 0;
        let mut counts = [0; 256];
        automaton.for_each_edge(|label, is_last| {
            counts[label as usize] += 1;
            nodes += is_last as u32;
        });
        let mut label_order: Vec<u8> = (0..=255).filter(|label| counts[*label as usize] > 0).collect();
        label_order.sort_by_key(|label| std::cmp::Reverse(counts[*label as usize]));

        let mut bytes = Vec::new();
        if let Some(root) = automaton.root() {
            let coder = Coder::Writer { bytes: Vec::new(), low: 0, high: u32::MAX };
            let mut packer = Packer::new(coder, &label_order, nodes as usize);
            packer.node(Some(root), 0);
            if let Coder::Writer { bytes: written, high, .. } = packer.coder {
                bytes = written;
                bytes.extend(&high.to_be_bytes());
            }
        }
        PackedAutomaton { nodes, label_order, bytes }
    }
}

impl From<PackedAutomaton> for Automaton {
    fn from(packed: PackedAutomaton) -> Self {
        if packed.nodes == 0 {
            return Automaton::default();
        }
        let mut packer = Packer::new(Coder::reader(&packed.bytes), &packed.label_order, packed.nodes as usize);
        let root = packer.node(None, 0);
        packer.bytes.shrink_to_fit();
        Automaton { bytes: packer.bytes, root }
    }
}
