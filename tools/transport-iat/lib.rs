// SPDX-License-Identifier: LGPL-2.1-or-later
//! Datagram interarrival time (IAT) from capture timestamps, one instance per flow.
//! Input is metadata only. A TS packet clock cannot replace arrival timestamps.
#![forbid(unsafe_code)]

/// A timestamped interval belongs to the window containing its second datagram.
/// Min, max and mean are absent until at least one usable interval arrives.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct IatWindow {
    pub datagrams: u64,
    pub missing_timestamps: u64,
    pub discontinuities: u64,
    pub clock_regressions: u64,
    pub intervals: u64,
    pub equal_timestamps: u64,
    pub min_ns: Option<u64>,
    pub max_ns: Option<u64>,
    /// Preserve an exact sum across clock resets and round only for display.
    pub total_ns: u128,
}

impl IatWindow {
    pub(crate) fn record_interval(&mut self, delta: u64) {
        // At most u64::MAX intervals of at most u64::MAX ns fit in a u128.
        if self.intervals < u64::MAX {
            self.intervals += 1;
            self.total_ns += u128::from(delta);
            self.min_ns = Some(self.min_ns.map_or(delta, |min| min.min(delta)));
            self.max_ns = Some(self.max_ns.map_or(delta, |max| max.max(delta)));
            self.equal_timestamps += u64::from(delta == 0);
        }
    }

    pub fn mean_ns(&self) -> Option<f64> {
        (self.intervals != 0).then(|| self.total_ns as f64 / self.intervals as f64)
    }
}

/// Constant space per flow. Caller owns flow identity, expiry and reporting windows.
#[derive(Debug, Default)]
pub struct DatagramIat {
    previous_ns: Option<u64>,
    window: IatWindow,
}

impl DatagramIat {
    /// Observe one datagram, before splitting it into TS packets. A missing
    /// timestamp breaks continuity. A clock rollback starts a new segment
    /// with the current timestamp. Equal timestamps give a real zero interval.
    #[must_use]
    pub fn observe(&mut self, capture_ns: Option<u64>) -> Option<u64> {
        let stats = &mut self.window;
        stats.datagrams = stats.datagrams.saturating_add(1);
        let previous = std::mem::replace(&mut self.previous_ns, capture_ns);
        let Some(now) = capture_ns else {
            stats.missing_timestamps = stats.missing_timestamps.saturating_add(1);
            return None;
        };
        let Some(delta) = now.checked_sub(previous?) else {
            stats.clock_regressions = stats.clock_regressions.saturating_add(1);
            return None;
        };
        stats.record_interval(delta);
        Some(delta)
    }

    /// A known capture break, dropped input or clock change invalidates the
    /// next delta. No arbitrarily long observed interval is silently discarded.
    pub fn discontinuity(&mut self) {
        self.previous_ns = None;
        self.window.discontinuities = self.window.discontinuities.saturating_add(1);
    }

    pub fn window(&self) -> IatWindow {
        self.window
    }

    /// Begin a new reporting window without losing the interval crossing it.
    pub fn take_window(&mut self) -> IatWindow {
        std::mem::take(&mut self.window)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_and_missing_times_do_not_create_intervals() {
        let mut flow = DatagramIat::default();
        for t in [None, Some(0), None, Some(10_000)] {
            assert_eq!(flow.observe(t), None);
        }
        let s = flow.window();
        assert_eq!((s.datagrams, s.missing_timestamps, s.intervals), (4, 2, 0));
        assert_eq!((s.min_ns, s.max_ns, s.mean_ns()), (None, None, None));
        assert_eq!(flow.observe(Some(10_001)), Some(1));
    }

    #[test]
    fn preserve_submillisecond_spacing_at_large_epoch_values() {
        let mut flow = DatagramIat::default();
        let base = 1_800_000_000_000_000_000;
        assert_eq!(flow.observe(Some(base)), None);
        assert_eq!(flow.observe(Some(base + 100_001)), Some(100_001));
        assert_eq!(flow.observe(Some(base + 300_001)), Some(200_000));
        let s = flow.window();
        assert_eq!((s.min_ns, s.max_ns), (Some(100_001), Some(200_000)));
        assert_eq!(s.mean_ns(), Some(150_000.5));
    }

    #[test]
    fn equal_timestamps_are_distinct_from_no_measurement() {
        let mut flow = DatagramIat::default();
        assert_eq!(flow.observe(Some(0)), None);
        assert_eq!(flow.observe(Some(0)), Some(0));
        let s = flow.window();
        assert_eq!((s.intervals, s.equal_timestamps), (1, 1));
        assert_eq!(
            (s.min_ns, s.max_ns, s.mean_ns()),
            (Some(0), Some(0), Some(0.0))
        );
    }

    #[test]
    fn breaks_and_clock_regressions_never_bridge_or_wrap() {
        let mut flow = DatagramIat::default();
        assert_eq!(flow.observe(Some(60)), None);
        assert_eq!(flow.observe(Some(30)), None);
        assert_eq!(flow.observe(Some(42)), Some(12));
        flow.discontinuity();
        assert_eq!(flow.observe(Some(1_000_000)), None);
        assert_eq!(flow.observe(Some(1_000_020)), Some(20));
        let s = flow.window();
        assert_eq!((s.clock_regressions, s.discontinuities), (1, 1));
        assert_eq!((s.intervals, s.total_ns), (2, 32));
    }

    #[test]
    fn separate_flows_and_window_boundaries() {
        let (mut a, mut b) = (DatagramIat::default(), DatagramIat::default());
        assert_eq!(a.observe(Some(10)), None);
        assert_eq!(b.observe(Some(11)), None);
        assert_eq!(a.observe(Some(21)), Some(11));
        assert_eq!(a.take_window().max_ns, Some(11));
        assert_eq!(a.window(), IatWindow::default());
        assert_eq!(b.observe(Some(24)), Some(13));
        assert_eq!(a.observe(Some(25)), Some(4));
        assert_eq!(
            (a.window().mean_ns(), b.window().mean_ns()),
            (Some(4.0), Some(13.0))
        );
    }

    #[test]
    fn long_intervals_survive_a_reset_without_overflow() {
        let mut flow = DatagramIat::default();
        for _ in 0..2 {
            assert_eq!(flow.observe(Some(0)), None);
            assert_eq!(flow.observe(Some(u64::MAX)), Some(u64::MAX));
            flow.discontinuity();
        }
        assert_eq!(flow.window().total_ns, 2 * u128::from(u64::MAX));
    }
}
