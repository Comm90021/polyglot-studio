use chrono::{Duration, NaiveDate};

#[derive(Debug, Clone, PartialEq)]
pub struct SrsState {
    pub box_idx: i32,
    pub ease: f64,
    pub interval_days: i32,
    pub due_date: NaiveDate,
    pub lapses: i32,
}

const START_EASE: f64 = 2.5;
const MIN_EASE: f64 = 1.3;
const MAX_EASE: f64 = 2.8;

fn box_of(interval_days: i32, correct: bool) -> i32 {
    if !correct {
        return 0;
    }
    if interval_days < 3 {
        0
    } else if interval_days < 7 {
        1
    } else if interval_days < 14 {
        2
    } else if interval_days < 30 {
        3
    } else {
        4
    }
}

/// Ported from `Nihongo.Core.Services.SrsScheduler`:
/// - Wrong or new fail: interval = 1 day, ease -= 0.2 (min 1.3), lapses += 1, box = 0.
/// - Correct: 1 -> 3 -> round(prev * ease), ease += 0.05 (max 2.8), box derived from interval.
pub fn next_state(old: Option<&SrsState>, correct: bool, today: NaiveDate) -> SrsState {
    let mut ease = old.map(|s| s.ease).unwrap_or(START_EASE);
    let mut lapses = old.map(|s| s.lapses).unwrap_or(0);
    let interval_days;

    if !correct {
        ease = (ease - 0.2).max(MIN_EASE);
        lapses += 1;
        interval_days = 1;
    } else {
        ease = (ease + 0.05).min(MAX_EASE);
        let prev = old.map(|s| s.interval_days).unwrap_or(0);
        interval_days = if prev <= 0 {
            1
        } else if prev == 1 {
            3
        } else {
            ((prev as f64 * ease).round() as i32).max(prev + 1)
        };
    }

    ease = (ease * 100.0).round() / 100.0;
    let due_date = today + Duration::days(interval_days as i64);
    SrsState {
        box_idx: box_of(interval_days, correct),
        ease,
        interval_days,
        due_date,
        lapses,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_card_progression_and_lapse() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
        let s1 = next_state(None, true, today);
        assert_eq!(s1.interval_days, 1);
        assert_eq!(s1.box_idx, 0);
        assert_eq!(s1.ease, 2.55);

        let s2 = next_state(Some(&s1), true, s1.due_date);
        assert_eq!(s2.interval_days, 3);
        assert_eq!(s2.box_idx, 1);

        let s3 = next_state(Some(&s2), true, s2.due_date);
        assert!(s3.interval_days >= 7);
        assert_eq!(s3.box_idx, 2);

        let fail = next_state(Some(&s3), false, s3.due_date);
        assert_eq!(fail.interval_days, 1);
        assert_eq!(fail.box_idx, 0);
        assert_eq!(fail.lapses, 1);
        assert!(fail.ease < s3.ease);
    }
}
