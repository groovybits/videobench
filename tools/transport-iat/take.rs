// SPDX-License-Identifier: LGPL-2.1-or-later
//! Record accepted TS payloads separately from the monitor's rolling sample.
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};

use std::time::{Duration, Instant};
use std::thread::JoinHandle;

// Leave room for sync, final directory entries and the separate 32 MiB
// rolling sample if it happens to live on the same volume.
pub const RESERVE: u64 = 72 * 1024 * 1024;

// Ask about the selected directory itself. Never silently measure the
// startup volume, the user's home or the temporary monitor folder.
fn available(folder: &Path, device: u64) -> Option<u64> {
    let same_volume = || volume(folder).ok() == Some(device);
    if !same_volume() {
        return None;
    }
    // Standalone rustc helper, no unsafe bindings or shell interpolation.
    let out = std::process::Command::new("/bin/df")
        .current_dir(folder)
        .args(["-Pk", "."])
        .env_clear()
        .env("LC_ALL", "C")
        .output()
        .ok()?;
    if !out.status.success() || !same_volume() {
        return None;
    }
    parse_free(std::str::from_utf8(&out.stdout).ok()?)
}

fn parse_free(text: &str) -> Option<u64> {
    let mut lines = text.lines();
    if lines.next()?.split_whitespace().nth(3)? != "Available" {
        return None;
    }
    let mut row = lines.next()?.split_whitespace();
    let kb = row.nth(3)?.parse::<u64>().ok()?;
    row.next()?.strip_suffix('%')?.parse::<u64>().ok()?;
    row.next()?;
    if lines.next().is_some() {
        return None;
    }
    kb.checked_mul(1024)
}

#[cfg(unix)]
fn volume(path: &Path) -> io::Result<u64> {
    use std::os::unix::fs::MetadataExt;
    Ok(path.metadata()?.dev())
}

#[cfg(not(unix))]
fn volume(_: &Path) -> io::Result<u64> {
    Err(ErrorKind::Unsupported.into())
}

pub struct Sink {
    folder: PathBuf,
    device: u64,
    checked: Instant,
    // Rolling byte budget, replenished only by a fresh measurement.
    ceiling: u64,
    probe: Option<(u64, JoinHandle<Option<u64>>)>,
    reason: Option<&'static str>,
    file: Option<File>,
    target: PathBuf,
    staging: PathBuf,
    bytes: u64,
    datagrams: u64,
    state: &'static str,
    #[cfg(test)]
    pub fail_after: Option<u64>,
}

impl Sink {
    pub fn begin(target: &Path) -> io::Result<Self> {
        match target.symlink_metadata() {
            Ok(_) => return Err(ErrorKind::AlreadyExists.into()),
            Err(e) if e.kind() == ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
        let folder = target.parent().filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new(".")).canonicalize()?;
        let device = volume(&folder)?;
        let free = available(&folder, device).ok_or(ErrorKind::Unsupported)?;
        let ceiling = free.saturating_sub(RESERVE);
        if ceiling < super::TS as u64 {
            return Err(ErrorKind::StorageFull.into());
        }
        let target = folder.join(target.file_name().ok_or(ErrorKind::InvalidInput)?);
        let staging = target.with_extension("ts.partial");
        let mut open = OpenOptions::new();
        open.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            open.mode(0o600);
        }
        let file = open.open(&staging)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if file.metadata()?.dev() != device {
                return Err(ErrorKind::InvalidData.into());
            }
        }
        Ok(Self {
            folder, device, ceiling,
            checked: Instant::now(),
            probe: None,
            reason: None,
            file: Some(file),
            staging,
            target: target.to_owned(),
            bytes: 0,
            datagrams: 0,
            state: "writing",
            #[cfg(test)]
            fail_after: None,
        })
    }

    fn measured(&mut self, at: u64, free: Option<u64>) {
        let Some(bytes) = free else {
            self.close(Some("capacity_unknown"));
            return;
        };
        // Writes concurrent with df already count against this budget.
        self.ceiling = at.saturating_add(bytes.saturating_sub(RESERVE));
        if self.ceiling.saturating_sub(self.bytes) < super::TS as u64 {
            self.close(Some("reserve"));
        }
    }

    // Measure off the receive thread, at most one outstanding probe. Never
    // continue indefinitely on an old reading, even during input silence.
    pub fn refresh(&mut self) {
        if self.file.is_none() {
            return;
        }
        if self.checked.elapsed() >= Duration::from_secs(3) {
            self.close(Some("capacity_unknown"));
        } else if self.probe.as_ref().is_some_and(|(_, task)| task.is_finished()) {
            let (at, task) = self.probe.take().unwrap();
            self.measured(at, task.join().ok().flatten());
        } else if self.probe.is_none() && self.checked.elapsed() >= Duration::from_secs(1) {
            let (folder, device) = (self.folder.clone(), self.device);
            self.checked = Instant::now();
            match std::thread::Builder::new().spawn(move || available(&folder, device)) {
                Ok(task) => self.probe = Some((self.bytes, task)),
                Err(_) => self.close(Some("capacity_unknown")),
            }
        }
    }

    // A partial datagram stays on disk. Count only complete payloads and never
    // append across a failed write. The independent monitor can continue.
    pub fn append(&mut self, data: &[u8]) {
        self.refresh();
        if self.file.is_some() && self.ceiling.saturating_sub(self.bytes) < data.len() as u64 {
            self.close(Some("reserve"));
            return;
        }
        let Some(file) = self.file.as_mut() else {
            return;
        };
        let mut attempt = || -> io::Result<()> {
            #[cfg(test)]
            if let Some(at) = self.fail_after {
                let allowed = at.saturating_sub(self.bytes);
                if allowed < data.len() as u64 {
                    file.write_all(&data[..allowed as usize])?;
                    return Err(ErrorKind::WriteZero.into());
                }
            }
            file.write_all(data)
        };
        match attempt() {
            Ok(()) => {
                self.bytes += data.len() as u64;
                self.datagrams += 1;
                if self.ceiling.saturating_sub(self.bytes) < super::TS as u64 {
                    self.close(Some("reserve"));
                }
            }
            Err(_) => {
                self.state = "partial";
                let _ = file.sync_all();
                self.file.take();
            }
        }
    }

    // Stop publishes only a closed, synced file. Do not replace a destination
    // that appeared after begin(). Unsupported volumes retain the partial.
    pub fn stop(&mut self) -> bool {
        self.close(None);
        self.state != "partial"
    }

    fn close(&mut self, reason: Option<&'static str>) {
        if self.file.is_none() {
            return;
        }
        self.reason = reason;
        self.state = match self.finish() {
            Ok(()) if self.bytes == 0 => "empty",
            Ok(()) => "saved",
            Err(_) => "partial",
        };
    }

    fn finish(&mut self) -> io::Result<()> {
        let file = self.file.take().ok_or(ErrorKind::WriteZero)?;
        let info = file.metadata()?;
        if info.len() != self.bytes {
            return Err(ErrorKind::InvalidData.into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let entry = self.staging.symlink_metadata()?;
            if entry.dev() != info.dev() || entry.ino() != info.ino() || info.nlink() != 1 {
                return Err(ErrorKind::InvalidData.into());
            }
        }
        file.sync_all()?;
        drop(file);
        if self.bytes == 0 {
            return fs::remove_file(&self.staging);
        }
        fs::hard_link(&self.staging, &self.target)?;
        let _ = fs::remove_file(&self.staging);
        Ok(())
    }

    pub fn fragment(&self) -> String {
        let early = self.reason.map(|s| format!(r#","early_finish":"{s}""#)).unwrap_or_default();
        format!(
            r#""recording":{{"state":"{}","complete_bytes":{},"datagrams":{}{early}}},"#,
            self.state, self.bytes, self.datagrams
        )
    }
}

#[cfg(test)]
mod storage {
    use super::*;
    use crate::TS;

    #[test]
    fn fixed_units_and_space_unknown() {
        let received = "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/x 200000 90 199910 1% /Volumes/Disk Two\n";
        assert_eq!(parse_free(received), Some(199910 * 1024));
        assert_eq!(parse_free(&received.replace("199910", "-1")), None);
        assert_eq!(parse_free(&received.replace("Available", "Free")), None);
        assert_eq!(parse_free(&received.repeat(2)), None);
    }

    #[test]
    fn capacity_guard_does_not_split_or_resume() {
        let root = std::env::temp_dir().join(format!("iat-space-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let target = root.join("new.ts");
        let mut recording = Sink::begin(&target).unwrap();
        assert_eq!(recording.folder, root.canonicalize().unwrap());
        assert_eq!(available(&recording.folder, recording.device ^ 1), None);
        recording.append(&[1; TS]);
        // A whole first datagram arrived while this reading was in flight.
        recording.measured(0, Some(RESERVE + 3 * TS as u64 - 1));
        recording.append(&[2; 2 * TS]);
        assert_eq!(fs::read(&target).unwrap(), [1; TS]);
        recording.append(&[3; TS]);
        assert!(recording.stop());
        assert_eq!(recording.reason, Some("reserve"));
        assert_eq!((recording.bytes, recording.datagrams), (TS as u64, 1));
        for (name, free, why) in [
            ("low", Some(RESERVE), "reserve"),
            ("unknown", None, "capacity_unknown"),
        ] {
            let target = root.join(format!("{name}.ts"));
            let mut recording = Sink::begin(&target).unwrap();
            recording.measured(0, free);
            assert!(recording.stop());
            assert_eq!((recording.state, recording.reason), ("empty", Some(why)));
            assert!(!target.exists() && !target.with_extension("ts.partial").exists());
        }
        let changed = root.join("changed.ts");
        let mut recording = Sink::begin(&changed).unwrap();
        recording.append(&[5; TS]);
        recording.measured(TS as u64, None);
        assert!(recording.stop());
        assert_eq!(recording.reason, Some("capacity_unknown"));
        assert_eq!(fs::read(changed).unwrap(), [5; TS]);
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
impl Sink {
    pub fn simulate_available(&mut self, free: u64) {
        self.measured(self.bytes, Some(free));
    }
}
