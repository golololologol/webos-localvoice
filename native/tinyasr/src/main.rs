// SPDX-License-Identifier: GPL-3.0-or-later
// Keep TinyASR in its own process, using Local Voice's existing PCM pipe protocol.
use std::io::{self, Write};
use std::path::Path;

mod preview;
mod recognizer;
mod recovery;
mod requests;

use preview::Preview;
use recognizer::Recognizer;
use requests::Request;

fn serve(recognizer: &Recognizer) -> Result<(), Box<dyn std::error::Error>> {
    let input = requests::requests()?;
    let mut output = io::stdout().lock();
    writeln!(output, "READY")?;
    output.flush()?;
    let mut audio = Vec::new();
    let mut preview: Option<Preview> = None;
    for message in input {
        let (stream, pcm) = match message? {
            Request::Reset(id) => {
                if preview.as_ref().is_some_and(|p| p.id == id) {
                    preview = None;
                }
                continue;
            }
            Request::Audio { stream, pcm } => (stream, pcm),
        };
        audio.clear();
        audio.extend(
            pcm.chunks_exact(2)
                .map(|pair| f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32768.0),
        );
        if let Some(stream) = stream {
            let id = stream.id;
            let token = stream.cancelled;
            if token.load(std::sync::atomic::Ordering::Relaxed) {
                writeln!(output, "PARTIAL {id} ")?;
                output.flush()?;
                continue;
            }
            if preview.as_ref().is_none_or(|p| p.id != id) {
                preview = Preview::new(recognizer, id).ok();
            }
            let result = tinyasr::during_preview(token, || {
                preview.as_mut().map_or(Ok(""), |p| p.push(&audio))
            });
            match result {
                Ok(text) => writeln!(output, "PARTIAL {id} {text}")?,
                Err(_) => {
                    preview = None;
                    writeln!(output, "PARTIAL {id} ")?;
                }
            }
        } else {
            // Release streaming state before doing the original full pass.
            preview = None;
            writeln!(output, "TEXT {}", recognizer.transcribe(&audio)?)?;
        }
        output.flush()?;
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let arg = args
        .next()
        .ok_or("usage: lvengine-tinyasr <pack directory> [threads]")?;
    if arg == "--probe" {
        return Ok(());
    }
    let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
    let threads = args
        .next()
        .and_then(|s| s.to_str()?.parse::<usize>().ok())
        .unwrap_or(4)
        .clamp(1, cores.min(4));
    let exe = std::env::current_exe()?;
    let assets = exe
        .parent()
        .ok_or("missing engine directory")?
        .join("../share/tinyasr");
    serve(&Recognizer::open(Path::new(&arg), &assets, threads)?)
}
