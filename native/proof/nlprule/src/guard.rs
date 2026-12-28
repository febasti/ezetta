//! Keeps an error in one rule from ending the check: the rule loses its matches in this sentence, and its name is
//! written down for the caller.

use std::cell::RefCell;
use std::panic::{catch_unwind, AssertUnwindSafe};

thread_local! {
    static FAILED: RefCell<Vec<String>> = RefCell::new(Vec::new());
}

/// Runs a rule. If it panics, the result is empty and the rule is on the list of [take_failed].
pub(crate) fn run<T: Default>(name: &str, rule: impl FnOnce() -> T) -> T {
    run_named(|| name.to_string(), rule)
}

/// Like [run], for a name which has to be made.
pub(crate) fn run_named<T: Default>(name: impl FnOnce() -> String, rule: impl FnOnce() -> T) -> T {
    // a rule only reads what it shares with the others, and what it caches is whole or not there
    catch_unwind(AssertUnwindSafe(rule)).unwrap_or_else(|_| {
        FAILED.with(|failed| {
            let (name, mut failed) = (name(), failed.borrow_mut());
            if !failed.contains(&name) {
                failed.push(name);
            }
        });
        T::default()
    })
}

/// The rules which have failed on this thread since the last call.
pub(crate) fn take_failed() -> Vec<String> {
    FAILED.with(|failed| std::mem::take(&mut *failed.borrow_mut()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panic_costs_only_the_result_of_its_rule() {
        assert_eq!(run("GOOD", || vec![1]), vec![1]);
        assert!(run::<Vec<i32>>("BAD", || panic!("a bug")).is_empty());
        assert!(run::<Vec<i32>>("BAD", || panic!("a bug")).is_empty());
        assert_eq!(take_failed(), vec!["BAD"]);
        assert!(take_failed().is_empty());
    }
}
