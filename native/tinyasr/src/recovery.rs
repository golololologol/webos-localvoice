// SPDX-License-Identifier: GPL-3.0-or-later
//! Recover speech omitted by the Russian-language decode using the same model's
//! English vocabulary. Word timestamps identify gaps, VAD confirms actual
//! speech, and localized language identification limits extra inference to
//! acoustically plausible English segments.

use tinyasr::{DEFAULT_BEAM, Models, Transcription, Word, lid};

const RATE: usize = tinyasr::SAMPLE_RATE as usize;
const MIN_GAP: usize = RATE * 52 / 100;
const MIN_VOICED: usize = RATE * 45 / 100;
const MAX_GAP: usize = RATE * 4;
const MAX_GAPS: usize = 2;
const MAX_LID_CHECKS: usize = 16;
const MAX_DECODE_PER_GAP: usize = 2;
const LID_WINDOW: usize = RATE * 8 / 10;
const LID_STEP: usize = RATE * 3 / 10;

type Span = (usize, usize);

fn sample(time: f32, limit: usize) -> usize {
    ((time.max(0.0) * RATE as f32).round() as usize).min(limit)
}

fn gaps(words: &[Word], duration: usize) -> Vec<Span> {
    let mut gaps = Vec::new();
    let mut last_end = 0;
    for (start, end) in words
        .iter()
        .map(|w| (sample(w.start, duration), sample(w.end, duration)))
        .chain(std::iter::once((duration, duration)))
    {
        if start.saturating_sub(last_end) >= MIN_GAP {
            gaps.push((last_end, start));
        }
        last_end = last_end.max(end);
    }
    gaps
}

fn voiced_duration(ranges: &[Span], start: usize, end: usize) -> usize {
    ranges
        .iter()
        .map(|&(s, e)| e.min(end).saturating_sub(s.max(start)))
        .sum()
}

fn is_english(
    lid: &lid::Model,
    audio: &[f32],
    languages: &[&str],
    threshold: f32,
    checks: &mut usize,
) -> bool {
    if *checks == 0 {
        return false;
    }
    *checks -= 1;
    let probabilities = lid.predict_parallel(audio, lid::Mode::Fast);
    let probabilities = lid.restrict(&probabilities, languages);
    let mut english = 0.0f32;
    let mut competing = 0.0f32;
    for (lang, probability) in lid.languages().iter().zip(probabilities) {
        if lang == "en" {
            english = probability;
        } else if lang != "other" && lang != "nospeech" {
            competing = competing.max(probability);
        }
    }
    // Require both an absolute probability and an advantage over the other
    // supported languages, especially when LID sees a very short segment.
    english >= threshold && english >= competing * 3.0
}

fn english_spans(
    lid: &lid::Model,
    audio: &[f32],
    gap: Span,
    languages: &[&str],
    checks: &mut usize,
) -> Vec<Span> {
    let (start, end) = gap;
    if end - start <= RATE * 15 / 10 {
        return if is_english(lid, &audio[start..end], languages, 0.42, checks) {
            vec![gap]
        } else {
            Vec::new()
        };
    }

    // A long omission may span both languages. Gradually locate English
    // inside it and merge overlapping windows before making a second decode.
    let mut spans = Vec::<Span>::new();
    for center in (start + LID_WINDOW / 2..end).step_by(LID_STEP) {
        let left = center.saturating_sub(LID_WINDOW / 2).max(start);
        let right = (center + LID_WINDOW / 2).min(end);
        if *checks == 0 {
            break;
        }
        if right - left < RATE * 3 / 5
            || !is_english(lid, &audio[left..right], languages, 0.5, checks)
        {
            continue;
        }
        if let Some(last) = spans.last_mut() {
            if left <= last.1 {
                last.1 = right;
                continue;
            }
        }
        spans.push((left, right));
    }
    spans
}

fn decode_english(model: &Models, audio: &[f32], span: Span) -> Vec<Word> {
    let (start, end) = span;
    let Ok(mut transcription) = Transcription::new(model, "en", DEFAULT_BEAM) else {
        return Vec::new();
    };
    transcription.push(&audio[start..end]);
    transcription.push(&[0.0; RATE / 5]);
    transcription.finish();

    let mut words: Vec<_> = transcription.flatten().collect();
    let offset = start as f32 / RATE as f32;
    let end = end as f32 / RATE as f32;
    for word in &mut words {
        word.start = (word.start + offset).min(end);
        word.end = (word.end + offset).min(end);
    }
    if let Some(last) = words.last_mut() {
        // This is a fragment inserted inside an already punctuated phrase.
        last.text = last
            .text
            .trim_end_matches(['.', '!', '?', ',', '…'])
            .to_string();
    }
    words
}

pub fn recover(
    model: &Models,
    lid: &lid::Model,
    languages: &[&str],
    mut words: Vec<Word>,
    audio: &[f32],
    speech: &[Span],
) -> Vec<Word> {
    if speech.is_empty() || !languages.contains(&"en") {
        return words;
    }

    let mut candidates = gaps(&words, audio.len());
    if !candidates.iter().any(|&(s, e)| e - s <= MAX_GAP) {
        return words;
    }
    candidates.retain(|&(start, end)| {
        let voiced = voiced_duration(speech, start, end);
        voiced >= MIN_VOICED && voiced * 100 / (end - start) >= 65
    });
    candidates.sort_by_key(|&(s, e)| std::cmp::Reverse(e - s));

    let mut checks = MAX_LID_CHECKS;
    let original_count = words.len();
    for gap in candidates.into_iter().take(MAX_GAPS) {
        if gap.1 - gap.0 > MAX_GAP {
            continue;
        }
        for span in english_spans(lid, audio, gap, languages, &mut checks)
            .into_iter()
            .take(MAX_DECODE_PER_GAP)
        {
            words.extend(decode_english(model, audio, span));
        }
    }
    if words.len() != original_count {
        words.sort_by(|a, b| a.start.total_cmp(&b.start));
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(start: f32, end: f32) -> Word {
        Word {
            start,
            end,
            text: String::new(),
            join: false,
        }
    }

    #[test]
    fn includes_only_uncovered_gaps_long_enough_for_speech() {
        let words = [word(0.7, 1.0), word(1.2, 1.5), word(2.1, 2.4)];
        assert_eq!(
            gaps(&words, RATE * 3),
            [(0, 11200), (24000, 33600), (38400, 48000)]
        );
    }

    #[test]
    fn overlapping_or_out_of_range_timestamps_do_not_create_false_gaps() {
        let words = [word(-1.0, 1.2), word(0.7, 0.9), word(1.1, 4.0)];
        assert!(gaps(&words, RATE * 3).is_empty());
        assert!(gaps(&words, 0).is_empty());
    }

    #[test]
    fn counts_voiced_samples_only_inside_the_candidate_gap() {
        let speech = [(0, 1000), (2000, 4000), (5000, 6000)];
        assert_eq!(voiced_duration(&speech, 500, 3000), 1500);
        assert_eq!(voiced_duration(&speech, 4000, 5000), 0);
    }
}
