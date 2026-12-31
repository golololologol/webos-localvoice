// Finds a phrase in the remote's audio, one 0.1 s window at a time. No I/O, so it can be tested
// off the TV. All counts are windows. Measured on an LG BX (MR20 remote, webOS 5.4): a quiet room
// has a mean level of about 25 to 70, a soft voice peaks at 150 to 450, a normal voice close to
// the remote at 400 to 700 and a loud one at 3000, and a stream usually opens with about 0.3 s of
// noise at 800 to 5000.
'use strict';

var DEFAULTS = {
  speechLevel: 150, // mean level that counts as loud
  keepShare: .6,    // once speech has begun, the share of that level which still counts as speech
  speechWindows: 3, // loud windows out of the last 5 that count as speech
  guard: 4,         // the noise at the start of a stream is never speech
  quietAfter: 12,   // 1.2 s of quiet after speech ends the phrase
  waitLimit: 70,    // 7 s with no speech gives up
  maxWindows: 95,   // LG's service stops the stream at about 10 s
  leadIn: 3,        // kept before the first word
  tail: 4           // kept of the quiet after the last word
};

// Where a speech level belongs, given the levels of a test phrase with some quiet in it. Halfway
// between the room and the voice, on the logarithmic scale of hearing.
// A level set by hand may go as low as LEVEL_MIN; set-up stays at TUNE_MIN or above, so that the
// room alone cannot reach what it picks.
var TUNE_WINDOWS = 15, TUNE_RATIO = 3, LEVEL_MIN = 10, TUNE_MIN = 100, LEVEL_MAX = 3000;
function clamp(level) { return Math.max(LEVEL_MIN, Math.min(LEVEL_MAX, Math.round(level))); }
function percentile(sorted, share) { return sorted[Math.floor((sorted.length - 1) * share)]; }
function summary(means) {
  var sorted = means.slice().sort(function (x, y) { return x - y; });
  return {quiet: Math.round(percentile(sorted, .2)), typical: Math.round(percentile(sorted, .5)),
    voice: Math.round(percentile(sorted, .9)), peak: Math.round(percentile(sorted, 1))};
}
function tune(means) {
  if (means.length < TUNE_WINDOWS) return {error: 'That was too short'};
  var o = summary(means);
  if (o.voice < o.quiet * TUNE_RATIO) return {error: 'Your voice did not stand out from the room'};
  o.level = Math.max(TUNE_MIN, clamp(Math.sqrt(o.quiet * o.voice)));
  return o;
}

function Detector(options) {
  var o = this.options = {};
  Object.keys(DEFAULTS).forEach(function (k) { o[k] = options && k in options ? options[k] : DEFAULTS[k]; });
  this.count = 0;
  this.first = -1;
  this.quiet = 0;
  this.recent = [];
  this.shortSpeech = false;
}

// 50 ms of voiced speech often contains several repetitions of the same
// waveform. Compare it with delayed copies at pitch periods from 74 to 400
// Hz. Normalizing by both blocks' energy makes the test level independent.
function periodic(samples) {
  for (var lag = 10; lag <= 54; lag++) {
    var match = 0, power = 0;
    for (var i = lag; i < samples.length; i++) {
      var a = samples[i], b = samples[i - lag];
      match += a * b;
      power += a * a + b * b;
    }
    if (2 * match > .54 * power) return true;
  }
  return false;
}

// Sum groups of four 16 kHz samples, then take first differences at 4 kHz.
// Ignore blocks dominated by DC or low-frequency hum. Never alter the PCM.
function voiced(pcm, values) {
  for (var start = 0; start + 1600 <= pcm.length; start += 1600) {
    var last = 0, energy = 0, raw = 0;
    for (var i = 0; i < 200; i++) {
      var at = start + i * 8;
      var x = pcm.readInt16LE(at) + pcm.readInt16LE(at + 2) +
              pcm.readInt16LE(at + 4) + pcm.readInt16LE(at + 6);
      if (i) {
        values[i - 1] = x - last;
        energy += (x - last) * (x - last);
      }
      raw += x * x;
      last = x;
    }
    if (energy > raw * .04 && periodic(values)) return true;
  }
  return false;
}

// TinyASR supplies PCM as well as a mean because it checks actual speech
// again before decoding. Keep the existing level gate for other engines.
Detector.prototype.feed = function (mean, pcm) {
  var o = this.options;
  this.count++;
  var loud = mean > o.speechLevel && this.count > o.guard;
  var kept = this.first >= 0 && mean > o.speechLevel * o.keepShare;
  // Consult pitch only when level alone would reject this window. A lower
  // bound keeps the speech setting useful even in a very quiet room.
  if (!loud && !kept && pcm && this.count > o.guard && mean > Math.max(6, o.speechLevel / 12)) {
    if (!this.pitch) this.pitch = new Int32Array(199);
    loud = voiced(pcm, this.pitch);
  }
  // Two consecutive loud windows can be a short command such as "yes". Only trust
  // this weaker evidence if the speaker explicitly ends capture.
  if (loud && this.recent[this.recent.length - 1]) this.shortSpeech = true;
  this.recent.push(loud ? 1 : 0);
  if (this.recent.length > 5) this.recent.shift();
  if (this.first < 0 && this.recent.reduce(function (a, b) { return a + b; }, 0) >= o.speechWindows) {
    this.first = Math.max(0, this.count - this.recent.length);
  }
  if (this.first >= 0) this.quiet = loud || kept ? 0 : this.quiet + 1;
  if (this.count >= o.maxWindows) return 'time limit';
  if (this.first >= 0 && this.quiet >= o.quietAfter) return 'silence';
  if (this.first < 0 && this.count >= o.waitLimit) return 'no speech';
  return '';
};

Detector.prototype.heardSpeech = function () { return this.first >= 0; };

// The windows to recognise, as [from, to), or null if there was no speech. Everything counts as
// the phrase when the speaker said when it ended, by letting go of the button: the soft start and
// end of a quiet voice are lost otherwise.
Detector.prototype.range = function (everything) {
  if (this.first < 0 && !(everything && this.shortSpeech)) return null;
  var o = this.options;
  if (everything) return [o.guard, this.count];
  return [Math.max(o.guard, this.first - o.leadIn), this.count - Math.max(0, this.quiet - o.tail)];
};

module.exports = Detector;
module.exports.tune = tune;
module.exports.summary = summary;
module.exports.clamp = clamp;
module.exports.SPEECH_LEVEL = DEFAULTS.speechLevel;
module.exports.GUARD = DEFAULTS.guard;
