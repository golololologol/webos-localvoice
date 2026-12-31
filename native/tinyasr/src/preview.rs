// SPDX-License-Identifier: GPL-3.0-or-later
use crate::recognizer::{MAX_SAMPLES, Recognizer, append_words};
use tinyasr::{Event, Options, Session};

const RATE: usize = tinyasr::SAMPLE_RATE as usize;
const FIRST_LID: usize = RATE * 16 / 25; // 640 ms
const PRIME_AT: usize = RATE / 2; // The first streaming chunk is available by 500 ms.
const RETRY_LID: usize = RATE * 8 / 25; // 320 ms
const RECHECK_LID: usize = RATE * 4 / 5; // 800 ms
const RECHECK_LIMIT: usize = RATE * 3;
const CERTAIN: f32 = 0.85;
const SWITCH_MARGIN: f32 = 0.15;

pub struct Preview<'a> {
    pub id: u32,
    recognizer: &'a Recognizer,
    session: Option<Session<'a>>,
    // Nothing from this tentative stream may be displayed until the normal
    // language check confirms it. It never feeds the final recognizer.
    primed: Option<(Session<'a>, usize)>,
    // Keep an early replay window while language identification is undecided.
    history: Vec<f32>,
    samples: usize,
    next_lid: Option<usize>,
    confidence: f32,
    committed: String,
    text: String,
}

impl<'a> Preview<'a> {
    pub fn new(recognizer: &'a Recognizer, id: u32) -> Result<Self, String> {
        let session = if recognizer.lid.is_none() {
            let lang = recognizer.languages()[0];
            Some(Session::new(&recognizer.model, lang, preview_options())?)
        } else {
            None
        };
        let next_lid = session.is_none().then_some(FIRST_LID);
        Ok(Self {
            id,
            recognizer,
            session,
            primed: None,
            history: Vec::new(),
            samples: 0,
            next_lid,
            confidence: 0.0,
            committed: String::new(),
            text: String::new(),
        })
    }

    pub fn push(&mut self, audio: &[f32]) -> Result<&str, String> {
        let audio = &audio[..audio.len().min(MAX_SAMPLES - self.samples)];
        self.samples += audio.len();
        if self.next_lid.is_some() {
            self.history.extend_from_slice(audio);
            // A long wait before speech should not cause the entire silent
            // recording to be replayed through the streaming recognizer.
            if self.session.is_none() && self.history.len() > RECHECK_LIMIT {
                self.history.drain(..self.history.len() - RECHECK_LIMIT);
            }
        }
        if self.next_lid == Some(FIRST_LID)
            && (PRIME_AT..FIRST_LID).contains(&self.samples)
            && self.primed.is_none()
        {
            self.primed = self.prime();
        }
        if self.next_lid.is_some_and(|next| self.samples >= next) && self.identify()? {
            return Ok(&self.text);
        }
        if let Some(session) = self.session.as_mut() {
            let events = session.push(audio);
            // Still acknowledge every input, but don't resend cached text
            // over the pipe when the decoder produced no new evidence.
            if events.is_empty() {
                return Ok("");
            }
            self.update(events);
        }
        Ok(&self.text)
    }

    fn language(&self) -> Option<(String, f32)> {
        self.recognizer
            .lid
            .as_ref()?
            .detect(&self.history, &self.recognizer.languages())
    }

    fn prime(&self) -> Option<(Session<'a>, usize)> {
        let options = preview_options();
        if options.low_cpu {
            return None;
        }
        let (lang, _) = self.language()?;
        let mut session = Session::new(&self.recognizer.model, &lang, options).ok()?;
        session.prime(&self.history);
        Some((session, self.samples))
    }

    fn replay(&mut self, lang: &str) -> Result<(), String> {
        self.session = None;
        let (session, events) = match self.primed.take().filter(|(s, _)| s.lang() == lang) {
            Some((mut session, offset)) => {
                let events = session.resume(&self.history[offset..], self.history.len());
                (session, events)
            }
            None => {
                let mut session = Session::new(&self.recognizer.model, lang, preview_options())?;
                let events = session.push(&self.history);
                (session, events)
            }
        };
        self.session = Some(session);
        self.committed.clear();
        self.text.clear();
        self.update(events);
        Ok(())
    }

    /// Returns true if this call already fed the new samples, as part of replay.
    fn identify(&mut self) -> Result<bool, String> {
        let candidate = self.language();
        let mut replayed = false;
        if let Some((lang, confidence)) = candidate {
            let switch = self.session.as_ref().is_none_or(|session| {
                !session.lang().eq_ignore_ascii_case(&lang)
                    && confidence > self.confidence + SWITCH_MARGIN
            });
            if switch {
                self.replay(&lang)?;
                self.confidence = confidence;
                replayed = true;
            } else if self
                .session
                .as_ref()
                .is_some_and(|s| s.lang().eq_ignore_ascii_case(&lang))
            {
                self.confidence = self.confidence.max(confidence);
            }
        }
        if self.session.is_some() {
            if self.confidence >= CERTAIN || self.samples >= RECHECK_LIMIT {
                self.next_lid = None;
                self.history.clear();
            } else {
                self.next_lid = Some((self.samples + RECHECK_LID).min(RECHECK_LIMIT));
            }
        } else {
            self.primed = None;
            self.next_lid = Some(self.samples + RETRY_LID);
        }
        Ok(replayed)
    }

    fn update(&mut self, events: Vec<Event>) {
        for event in events {
            match event {
                Event::Commit(words) => {
                    append_words(&mut self.committed, words);
                    self.text.clone_from(&self.committed);
                }
                Event::Replace(words) => {
                    self.committed.clear();
                    append_words(&mut self.committed, words);
                    self.text.clone_from(&self.committed);
                }
                Event::Partial { open, tail } => {
                    self.text.clone_from(&self.committed);
                    append_words(&mut self.text, open.into_iter().chain(tail));
                }
                Event::Eou { .. } => {}
            }
        }
    }
}

fn preview_options() -> Options {
    // Real-time throughput matters on older ARM CPUs. Dot-product-capable TVs
    // can use the more accurate and frequent standard preview refreshes.
    #[cfg(target_arch = "aarch64")]
    let low_cpu = !std::arch::is_aarch64_feature_detected!("dotprod");
    #[cfg(target_arch = "arm")]
    let low_cpu = true;
    #[cfg(not(any(target_arch = "arm", target_arch = "aarch64")))]
    let low_cpu = false;
    let low_cpu = match std::env::var("LV_TINYASR_PREVIEW_LOW_CPU").as_deref() {
        Ok("0") => false,
        Ok("1") => true,
        _ => low_cpu,
    };
    Options {
        low_cpu,
        ..Default::default()
    }
}
