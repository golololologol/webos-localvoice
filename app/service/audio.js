'use strict';

var TARGET_PEAK = 20000;
var MAX_GAIN = 8;

// A 90 Hz, two-pole Butterworth high-pass filter at 16 kHz. Only enable it
// when a full 100 ms window is dominated by low frequencies (DC, rumble or
// mains hum). Ordinary speech keeps its original samples. Once enabled,
// retain the same response for the rest of the session, including previews.
var HIGH_PASS_GAIN = 0.9753184320492829;
var HIGH_PASS_A1 = 1.9500275914987848;
var HIGH_PASS_A2 = 0.9512461366983469;
var WINDOW_BYTES = 3200;
var FADE_BYTES = 320;

// Use direct byte access for complete little-endian samples. This avoids
// per-sample Buffer method overhead on old and new Node runtimes, including
// slices that start on an odd byte offset.
function readSample(pcm, i) {
  var sample = pcm[i] | (pcm[i + 1] << 8);
  return (sample << 16) >> 16;
}
function writeSample(pcm, i, sample) {
  pcm[i] = sample & 255;
  pcm[i + 1] = (sample >> 8) & 255;
}

function Filter() {
  this.input1 = null;
  this.input2 = 0;
  this.output1 = 0;
  this.output2 = 0;
  this.enabled = false;
  this.filtered = Buffer.alloc(WINDOW_BYTES);
}

// Mutates complete 16-bit samples and returns their mean absolute level in
// the same pass, so detection and recognition hear the same signal.
Filter.prototype.process = function (pcm) {
  var length = pcm.length & ~1;
  if (!length) return 0;
  var started = this.input1 !== null;
  var x1 = started ? this.input1 : readSample(pcm, 0);
  var x2 = started ? this.input2 : x1;
  var y1 = this.output1, y2 = this.output2;
  if (!this.enabled && length > this.filtered.length) this.filtered = Buffer.alloc(length);
  var out = this.enabled ? pcm : this.filtered;
  var rawSum = 0, filteredSum = 0, i;
  for (i = 0; i < length; i += 2) {
    var x = readSample(pcm, i);
    var y = HIGH_PASS_GAIN * (x - 2 * x1 + x2) + HIGH_PASS_A1 * y1 - HIGH_PASS_A2 * y2;
    var sample = Math.max(-32768, Math.min(32767, Math.round(y)));
    writeSample(out, i, sample);
    rawSum += Math.abs(x);
    filteredSum += Math.abs(sample);
    x2 = x1; x1 = x;
    y2 = y1; y1 = y;
  }
  this.input1 = x1; this.input2 = x2;
  this.output1 = y1; this.output2 = y2;
  if (this.enabled) return filteredSum / (length / 2);

  if (length < WINDOW_BYTES || rawSum < (length / 2) * 100 || filteredSum * 2 >= rawSum) {
    return rawSum / (length / 2);
  }
  this.enabled = true;
  // Fade a late transition over 10 ms to avoid creating a click in speech.
  if (started) {
    for (i = 0; i < FADE_BYTES; i += 2) {
      var filtered = readSample(out, i);
      var blended = Math.round(readSample(pcm, i) * (1 - i / FADE_BYTES) + filtered * i / FADE_BYTES);
      writeSample(out, i, blended);
      filteredSum += Math.abs(blended) - Math.abs(filtered);
    }
  }
  out.copy(pcm, 0, 0, length);
  return filteredSum / (length / 2);
};

// A remote can move during a phrase. Compare the louder windows in
// the first and last thirds so that a single breath or click doesn't set the gain.
function activeLevel(levels) {
  levels.sort(function (a, b) { return a - b; });
  return levels[Math.floor(.8 * (levels.length - 1))];
}
function changingLevel(levels) {
  if (!levels || levels.length < 18) return false;
  var n = Math.floor(levels.length / 3);
  var a = activeLevel(levels.slice(0, n)), b = activeLevel(levels.slice(-n));
  var high = Math.max(a, b), low = Math.min(a, b);
  return high > 250 && low >= 10 && low < 200 && high > 3 * low;
}

// Let nearby loud syllables limit the gain in both directions. Interpolate
// between window centres so a level change doesn't introduce a discontinuity.
function balance(pcm, levels) {
  var i;
  for (i = 1; i < levels.length; i++) levels[i] = Math.max(levels[i], levels[i - 1] / 1.3);
  for (i = levels.length - 2; i >= 0; i--) levels[i] = Math.max(levels[i], levels[i + 1] / 1.3);
  function gainFor(level) { return Math.max(1, Math.min(16, 800 / level)); }
  var gain = gainFor(levels[0]);
  for (i = 0; i <= levels.length; i++) {
    var target = i < levels.length ? gainFor(levels[i]) : gain;
    var start = Math.max(0, i * WINDOW_BYTES - WINDOW_BYTES / 2);
    var end = i === levels.length ? pcm.length : Math.min(pcm.length, i * WINDOW_BYTES + WINDOW_BYTES / 2);
    var step = 2 * (target - gain) / (end - start);
    for (var j = start; j < (end & ~1); j += 2) {
      var sample = Math.round(readSample(pcm, j) * gain);
      writeSample(pcm, j, Math.max(-32768, Math.min(32767, sample)));
      gain += step;
    }
    // Preserve the checked read if a caller supplies half a sample.
    if (j < end) pcm.readInt16LE(j);
  }
  return pcm;
}

// Keep the recognizer's original peak normalization for normal speech. A remote
// click can be much louder than a quiet voice, so ignore very sparse peaks for
// gain estimation. The scaled output still fits signed 16-bit PCM.
function prepare(pcm, levels) {
  if (changingLevel(levels)) return balance(pcm, levels);
  if (pcm.length & 1) pcm.readInt16LE(pcm.length - 1);
  var peak = 1, i;
  var histogram = new Uint32Array(257);
  for (i = 0; i < pcm.length; i += 2) {
    var magnitude = Math.abs(readSample(pcm, i));
    peak = Math.max(peak, magnitude);
    histogram[magnitude >> 7]++;
  }
  var limit = Math.floor(pcm.length / 2 * .001);
  var bin = histogram.length - 1;
  while (bin > 0 && histogram[bin] <= limit) {
    limit -= histogram[bin];
    bin--;
  }
  var robustPeak = (bin + 1) << 7;
  var gain = Math.min(MAX_GAIN, TARGET_PEAK / (robustPeak * 2 < peak ? robustPeak : peak));
  if (gain <= 1) return pcm;
  for (i = 0; i < pcm.length; i += 2) {
    var sample = Math.round(readSample(pcm, i) * gain);
    writeSample(pcm, i, Math.max(-32768, Math.min(32767, sample)));
  }
  return pcm;
}

module.exports = {prepare: prepare, Filter: Filter};
