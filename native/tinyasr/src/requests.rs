// SPDX-License-Identifier: GPL-3.0-or-later
//! Receive resets while the engine is busy with a live preview. The pipe
//! still produces one reply per audio frame, in order, and none for resets.
use std::io::{self, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};

use crate::recognizer::MAX_SAMPLES;

#[derive(Clone)]
pub struct Stream {
    pub id: u32,
    pub cancelled: Arc<AtomicBool>,
}

pub enum Request {
    Reset(u32),
    Audio {
        stream: Option<Stream>,
        pcm: Vec<u8>,
    },
}

fn next(input: &mut impl Read, current: &mut Option<Stream>) -> io::Result<Option<Request>> {
    let mut header = [0; 4];
    if input.read(&mut header[..1])? == 0 {
        return Ok(None);
    }
    input.read_exact(&mut header[1..])?;
    let count = i32::from_le_bytes(header);
    // Negative lengths carry a preview ID. MIN resets just that ID.
    let id = if count < 0 {
        input.read_exact(&mut header)?;
        Some(u32::from_le_bytes(header))
    } else {
        None
    };
    let reset = count == i32::MIN;
    if let Some(active) = current {
        let same = Some(active.id) == id;
        if (reset && same) || (!reset && !same) {
            active.cancelled.store(true, Ordering::Relaxed);
            *current = None;
        }
    }
    if let Some(id) = id {
        if reset {
            return Ok(Some(Request::Reset(id)));
        }
        current.get_or_insert_with(|| Stream {
            id,
            cancelled: Arc::default(),
        });
    }
    let count = count.unsigned_abs() as usize;
    if count > MAX_SAMPLES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid sample count",
        ));
    }
    let mut pcm = vec![0; count * 2];
    input.read_exact(&mut pcm)?;
    Ok(Some(Request::Audio {
        stream: current.clone(),
        pcm,
    }))
}

pub fn requests() -> io::Result<mpsc::Receiver<io::Result<Request>>> {
    // A rendezvous gives the reader one frame of lookahead, no queue.
    let (tx, rx) = mpsc::sync_channel(0);
    std::thread::Builder::new()
        .name("pcm".into())
        .spawn(move || {
            let mut input = io::stdin().lock();
            let mut current = None;
            while let Some(frame) = next(&mut input, &mut current).transpose() {
                let failed = frame.is_err();
                if tx.send(frame).is_err() || failed {
                    break;
                }
            }
        })?;
    Ok(rx)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(count: i32, id: u32) -> Vec<u8> {
        let mut data = count.to_le_bytes().to_vec();
        if count < 0 {
            data.extend(id.to_le_bytes());
        }
        if count != i32::MIN {
            data.extend([1, 2]);
        }
        data
    }

    #[test]
    fn only_a_matching_reset_retires_the_preview() {
        let mut current = None;
        let mut read = |n, id| {
            next(&mut frame(n, id).as_slice(), &mut current)
                .unwrap()
                .unwrap()
        };
        let Request::Audio {
            stream: Some(a), ..
        } = read(-1, 17)
        else {
            panic!()
        };
        assert!(matches!(read(i32::MIN, 18), Request::Reset(18)));
        let Request::Audio {
            stream: Some(b), ..
        } = read(-1, 17)
        else {
            panic!()
        };
        assert!(Arc::ptr_eq(&a.cancelled, &b.cancelled));
        assert!(!a.cancelled.load(Ordering::Relaxed));
        assert!(matches!(read(i32::MIN, 17), Request::Reset(17)));
        assert!(a.cancelled.load(Ordering::Relaxed));
        let Request::Audio {
            stream: Some(c), ..
        } = read(-1, 17)
        else {
            panic!()
        };
        assert!(!c.cancelled.load(Ordering::Relaxed));
    }

    #[test]
    fn replacing_or_finishing_cancels_only_earlier_audio() {
        let mut current = None;
        let mut read = |n, id| {
            next(&mut frame(n, id).as_slice(), &mut current)
                .unwrap()
                .unwrap()
        };
        let Request::Audio {
            stream: Some(a), ..
        } = read(-1, 1)
        else {
            panic!()
        };
        let Request::Audio {
            stream: Some(b), ..
        } = read(-1, 2)
        else {
            panic!()
        };
        assert!(a.cancelled.load(Ordering::Relaxed));
        assert!(!b.cancelled.load(Ordering::Relaxed));
        let Request::Audio { stream: None, pcm } = read(1, 0) else {
            panic!()
        };
        assert!(b.cancelled.load(Ordering::Relaxed));
        assert_eq!(pcm, [1, 2]);
    }

    #[test]
    fn eof_is_distinct_from_truncated_or_oversized_input() {
        assert!(next(&mut &[][..], &mut None).unwrap().is_none());
        for bytes in [
            vec![0],
            vec![255; 4],
            frame(2, 0),
            frame(MAX_SAMPLES as i32 + 1, 0),
        ] {
            assert!(next(&mut bytes.as_slice(), &mut None).is_err());
        }
    }
}
