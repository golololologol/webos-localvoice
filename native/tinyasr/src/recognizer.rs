// SPDX-License-Identifier: GPL-3.0-or-later
use std::path::Path;
use tinyasr::{DEFAULT_BEAM, Models, Transcription, Word, lid};

use crate::recovery;

pub const MAX_SAMPLES: usize = 16000 * 30;
const RATE: usize = tinyasr::SAMPLE_RATE as usize;

// A tightly cut command can yield no tokens even after speech detection.
// Change the acoustic context once, without waiting for more mic samples.
fn retry_audio(audio: &[f32]) -> Vec<f32> {
    let lead = RATE * 45 / 100;
    let mut padded = vec![0.0; lead + audio.len() + RATE / 5];
    padded[lead..lead + audio.len()].copy_from_slice(audio);
    padded
}

pub struct Recognizer {
    pub model: Models,
    pub lid: Option<lid::Model>,
    languages: Vec<String>,
}

// Catalog codes cover all spelling variants of a language. Preserve the
// model's preferred order, including the fallback when there is no speech.
fn enabled(langs: &[&str], disabled: &str) -> Vec<String> {
    let mut selected = langs.to_vec();
    selected.retain(|lang| {
        let code = lang.split(['-', '_']).next().unwrap();
        !disabled
            .split_whitespace()
            .any(|d| d.eq_ignore_ascii_case(code))
    });
    if selected.is_empty() {
        selected.extend_from_slice(langs);
    }
    selected.into_iter().map(String::from).collect()
}

impl Recognizer {
    pub fn languages(&self) -> Vec<&str> {
        self.languages.iter().map(String::as_str).collect()
    }

    pub fn open(
        pack: &Path,
        assets: &Path,
        threads: usize,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let vad = assets.join("silero_vad.onnx");
        let mut model = Models::load_file(pack.join("model.tzf"), &vad)?;
        model.set_threads(threads);
        let disabled = std::fs::read_to_string(pack.join("disabled-languages")).unwrap_or_default();
        let mut languages = enabled(&model.langs(), &disabled);
        if let Ok(lang) = std::env::var("LV_TINYASR_LANGUAGE") {
            let forced = Transcription::new(&model, &lang, DEFAULT_BEAM)?;
            if !languages.iter().any(|code| code == forced.lang()) {
                return Err("the requested language is disabled for this pack".into());
            }
            languages = vec![forced.lang().to_owned()];
        }
        let lid = if languages.len() > 1 {
            let mut lid = lid::Model::from_file(assets.join("tinylid.bin"))?;
            lid.set_vad(&std::fs::read(vad)?)?;
            lid.set_threads(threads);
            Some(lid)
        } else {
            None
        };
        Ok(Self {
            model,
            lid,
            languages,
        })
    }

    pub fn transcribe(&self, audio: &[f32]) -> Result<String, String> {
        if audio.is_empty() {
            return Ok(String::new());
        }
        let (text, speech) = self.decode(audio)?;
        if text.is_empty() && speech && audio.len() <= RATE * 2 {
            return self.decode(&retry_audio(audio)).map(|(text, _)| text);
        }
        Ok(text)
    }

    fn decode(&self, audio: &[f32]) -> Result<(String, bool), String> {
        let langs = self.languages();
        let mut transcription = Transcription::new(&self.model, langs[0], DEFAULT_BEAM)?;
        transcription.push(audio);
        transcription.finish();
        let mut text = String::new();
        let speech = self
            .lid
            .as_ref()
            .map(|lid| transcription.identify(lid, &langs));
        if let (Some(lid), Some(ranges), "ru") = (&self.lid, speech, transcription.lang()) {
            let words = transcription.by_ref().flatten().collect();
            append_words(
                &mut text,
                recovery::recover(&self.model, lid, &langs, words, audio, &ranges),
            );
        } else {
            append_words(&mut text, transcription.by_ref().flatten());
        }
        // On finished audio, the decoder advances only past a detected
        // speech segment. This includes single-language packs without LID.
        Ok((text, transcription.position() > 0.0))
    }
}

pub fn append_words(text: &mut String, words: impl IntoIterator<Item = Word>) {
    for word in words {
        if !word.join && !text.is_empty() {
            text.push(' ');
        }
        text.push_str(&word.text.replace(['\n', '\r'], " "));
    }
}

#[cfg(test)]
mod tests {
    use super::{RATE, enabled, retry_audio};

    #[test]
    fn command_retry_keeps_every_sample_between_silent_margins() {
        let input = [-0.75, 0.125, 0.9];
        let output = retry_audio(&input);
        let start = RATE * 45 / 100;
        assert_eq!(output.len(), start + input.len() + RATE / 5);
        assert!(output[..start].iter().all(|&x| x == 0.0));
        assert_eq!(&output[start..start + input.len()], &input);
        assert!(output[start + input.len()..].iter().all(|&x| x == 0.0));
    }

    #[test]
    fn pack_choices_preserve_order_and_cover_script_variants() {
        let pack = ["en", "ru", "uk"];
        assert_eq!(enabled(&pack, "uk\n"), ["en", "ru"]);
        assert_eq!(enabled(&pack, "en uk"), ["ru"]);
        assert_eq!(enabled(&pack, "en"), ["ru", "uk"]);
        assert_eq!(enabled(&["uz-Latn", "uz-Cyrl", "ru"], "uz"), ["ru"]);
        assert_eq!(enabled(&pack, "en ru uk"), pack);
        assert_eq!(enabled(&pack, "unknown"), pack);
    }
}
