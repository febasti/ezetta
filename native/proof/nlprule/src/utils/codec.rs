//! The binary format of the tokenizer and rules files, with structural sharing.
//!
//! Many matchers of a language are identical (German has ~8.6k part-of-speech masks, of which ~950 are different).
//! A [Shared] value is written once per file, later occurrences are written as a reference to the first one. After
//! loading, all occurrences point to the same allocation, so this saves memory as well as disk space.

use bincode::Options;
use serde::{de::DeserializeOwned, Deserialize, Deserializer, Serialize, Serializer};
use std::{
    any::{Any, TypeId},
    cell::RefCell,
    collections::HashMap,
    fmt,
    io::{Read, Write},
    ops::Deref,
    sync::Arc,
};

use crate::Error;

/// The first bytes of each file, changed with every incompatible change of the format.
const MAGIC: &[u8; 8] = b"NLPRULE2";

#[derive(Default)]
struct WritePool {
    /// (type, serialized value) -> number of the value among the shared values of this type
    ids: HashMap<(TypeId, Vec<u8>), u32>,
    counts: HashMap<TypeId, u32>,
}

type ReadPool = HashMap<TypeId, Vec<Arc<dyn Any + Send + Sync>>>;

thread_local! {
    // set while a file is written or read; serde offers no way to pass this to the implementations of `Serialize`
    static WRITE_POOL: RefCell<Option<WritePool>> = RefCell::new(None);
    static READ_POOL: RefCell<Option<ReadPool>> = RefCell::new(None);
}

fn options() -> impl Options {
    // the default options use a variable length encoding for integers
    bincode::DefaultOptions::new()
}

/// Writes `value` as a file.
pub(crate) fn write<W: Write, T: Serialize>(mut writer: W, value: &T) -> Result<(), Error> {
    writer.write_all(MAGIC)?;
    let previous = WRITE_POOL.with(|pool| pool.replace(Some(WritePool::default())));
    let result = options().serialize_into(&mut writer, value);
    WRITE_POOL.with(|pool| pool.replace(previous));
    result?;
    Ok(writer.flush()?)
}

/// The bytes of a value on its own.
pub(crate) fn to_bytes<T: Serialize + ?Sized>(value: &T) -> Vec<u8> {
    options().serialize(value).unwrap_or_default()
}

/// Reads a value from a file written by [write].
pub(crate) fn read<R: Read, T: DeserializeOwned>(mut reader: R) -> Result<T, Error> {
    let mut magic = [0; MAGIC.len()];
    reader.read_exact(&mut magic)?;
    if &magic != MAGIC {
        return Err(Error::Format);
    }
    let previous = READ_POOL.with(|pool| pool.replace(Some(ReadPool::default())));
    let result = options().deserialize_from(reader);
    READ_POOL.with(|pool| pool.replace(previous));
    Ok(result?)
}

/// An immutable value which is stored only once per file and once in memory if it occurs multiple times.
pub struct Shared<T>(Arc<T>);

impl<T> Shared<T> {
    /// Creates a new shared value.
    pub fn new(value: T) -> Self {
        Shared(Arc::new(value))
    }

    /// Whether both are the same allocation.
    #[allow(dead_code)] // used in tests
    pub fn is_same(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl<T> Clone for Shared<T> {
    fn clone(&self) -> Self {
        Shared(self.0.clone())
    }
}

impl<T: fmt::Debug> fmt::Debug for Shared<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

impl<T> Deref for Shared<T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.0
    }
}

impl<T: Serialize + 'static> Serialize for Shared<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        // the key must not depend on what has been written before, so it is built without a pool
        let pool = WRITE_POOL.with(|pool| pool.replace(None));
        let mut pool = match pool {
            Some(pool) => pool,
            None => return (0u32, Some(&*self.0)).serialize(serializer),
        };
        let key = options()
            .serialize(&*self.0)
            .map_err(serde::ser::Error::custom);
        let key = (TypeId::of::<T>(), key?);

        if let Some(id) = pool.ids.get(&key) {
            let id = *id;
            WRITE_POOL.with(|cell| cell.replace(Some(pool)));
            return (id + 1, None::<&T>).serialize(serializer);
        }

        // values nested in this one are numbered first, as they are when reading. No value contains a value of
        // its own type.
        let count = pool.counts.entry(TypeId::of::<T>()).or_insert(0);
        pool.ids.insert(key, *count);
        *count += 1;
        WRITE_POOL.with(|cell| cell.replace(Some(pool)));
        (0u32, Some(&*self.0)).serialize(serializer)
    }
}

impl<'de, T: Deserialize<'de> + Send + Sync + 'static> Deserialize<'de> for Shared<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        use serde::de::Error;

        match <(u32, Option<T>)>::deserialize(deserializer)? {
            (0, Some(value)) => {
                let value = Arc::new(value);
                READ_POOL.with(|pool| {
                    if let Some(pool) = pool.borrow_mut().as_mut() {
                        pool.entry(TypeId::of::<T>())
                            .or_default()
                            .push(value.clone());
                    }
                });
                Ok(Shared(value))
            }
            (id, None) if id > 0 => READ_POOL.with(|pool| {
                pool.borrow()
                    .as_ref()
                    .and_then(|pool| pool.get(&TypeId::of::<T>())?.get(id as usize - 1).cloned())
                    .and_then(|value| value.downcast::<T>().ok())
                    .map(Shared)
                    .ok_or_else(|| D::Error::custom("reference to an unknown shared value"))
            }),
            _ => Err(D::Error::custom("invalid shared value")),
        }
    }
}

/// A set of booleans, one bit each.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BitMask {
    #[serde(with = "serde_bytes")]
    bytes: Vec<u8>,
}

#[allow(dead_code)] // used in the compile module
impl BitMask {
    /// Creates a mask from the value of each index.
    pub fn new(values: impl Iterator<Item = bool>) -> Self {
        let mut bytes = Vec::new();
        for (i, value) in values.enumerate() {
            if i % 8 == 0 {
                bytes.push(0);
            }
            if value {
                bytes[i / 8] |= 1 << (i % 8);
            }
        }
        // indices past the end are not set
        while bytes.last() == Some(&0) {
            bytes.pop();
        }
        BitMask { bytes }
    }

    /// Whether the value at the index is set.
    pub fn get(&self, index: usize) -> bool {
        self.bytes
            .get(index / 8)
            .map_or(false, |byte| byte & (1 << (index % 8)) != 0)
    }
}

/// A set of small integers: a sorted slice, written as differences.
#[derive(Debug, Clone, Default)]
pub struct IntSet(Box<[u32]>);

impl IntSet {
    /// Whether the set contains the value.
    pub fn contains(&self, value: u32) -> bool {
        self.0.binary_search(&value).is_ok()
    }

    /// The number of values.
    #[allow(dead_code)] // used in the compile module
    pub fn len(&self) -> usize {
        self.0.len()
    }
}

impl std::iter::FromIterator<u32> for IntSet {
    fn from_iter<I: IntoIterator<Item = u32>>(iter: I) -> Self {
        let mut values: Vec<u32> = iter.into_iter().collect();
        values.sort_unstable();
        values.dedup();
        IntSet(values.into())
    }
}

impl Serialize for IntSet {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut previous = 0;
        serializer.collect_seq(self.0.iter().map(|value| {
            let difference = value - previous;
            previous = *value;
            difference
        }))
    }
}

impl<'de> Deserialize<'de> for IntSet {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let mut values = Vec::<u32>::deserialize(deserializer)?;
        let mut previous = 0;
        for value in &mut values {
            *value += previous;
            previous = *value;
        }
        Ok(IntSet(values.into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Serialize, Deserialize, Debug, Clone)]
    struct Outer {
        name: String,
        mask: Shared<BitMask>,
    }

    #[test]
    fn shared_values_are_written_once() {
        let mask = |value: bool| Shared::new(BitMask::new(vec![true, false, value].into_iter()));
        let outer = |name: &str, value| {
            Shared::new(Outer {
                name: name.into(),
                mask: mask(value),
            })
        };
        let values = vec![outer("a", true), outer("b", true), outer("a", true), outer("a", false)];

        let mut bytes = Vec::new();
        write(&mut bytes, &values).unwrap();
        let read: Vec<Shared<Outer>> = read(&bytes[..]).unwrap();

        assert!(read[0].is_same(&read[2]));
        assert!(!read[0].is_same(&read[1]));
        assert!(!read[0].is_same(&read[3]));
        assert!(read[0].mask.is_same(&read[1].mask));
        assert!(!read[0].mask.is_same(&read[3].mask));
        assert_eq!(read[1].name, "b");
        assert!(read[1].mask.get(2) && !read[1].mask.get(1) && !read[3].mask.get(2));
        assert!(!read[3].mask.get(100));
    }

    #[test]
    fn other_files_are_rejected() {
        assert!(read::<_, u32>(&b"something else"[..]).is_err());
    }

    #[test]
    fn int_set_roundtrip() {
        let set: IntSet = vec![70_000, 3, 9, 3].into_iter().collect();
        let mut bytes = Vec::new();
        write(&mut bytes, &set).unwrap();
        let set: IntSet = read(&bytes[..]).unwrap();
        assert_eq!(set.len(), 3);
        assert!(set.contains(3) && set.contains(9) && set.contains(70_000) && !set.contains(4));
    }
}
