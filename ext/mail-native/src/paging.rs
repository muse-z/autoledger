// IMAP servers may return the last UID for an empty n:* range.
pub fn page(ids: impl IntoIterator<Item = u32>, after: u32, limit: u32) -> Vec<u32> {
    let mut ids: Vec<_> = ids.into_iter().filter(|&n| n > after).collect();
    ids.sort_unstable();
    ids.dedup();
    ids.truncate(limit.max(1) as usize);
    ids
}

pub fn cursor(previous: u32, current: u32, after: u32) -> u32 {
    if previous == current && current != 0 {
        after
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backfill_all_pages_in_order() {
        let mut seen = vec![];
        for _ in 0..50 {
            let after = seen.last().copied().unwrap_or(0);
            seen.extend(page((1..=1000).rev(), after, 20));
        }
        assert_eq!(seen, (1..=1000).collect::<Vec<_>>());
    }

    #[test]
    fn handles_uid_gaps_duplicates_and_empty_ranges() {
        assert_eq!(page([9, 8, 4, 9, 5], 5, 2), [8, 9]);
        assert!(page([9], 9, 10).is_empty());
    }

    #[test]
    fn mailbox_reset_precedes_filtering() {
        assert_eq!(cursor(8, 8, 123), 123);
        assert_eq!(cursor(8, 9, 123), 0);
        assert_eq!(cursor(0, 0, 123), 0);
    }
}
