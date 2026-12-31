// Run with: node tests/audio.test.js
'use strict';
var assert = require('assert');
var Audio = require('../app/service/audio');

function pcm(samples) {
  var buffer = Buffer.alloc(samples.length * 2);
  samples.forEach(function (sample, i) { buffer.writeInt16LE(sample, i * 2); });
  return buffer;
}

var clean = pcm([1000, -4000, 10000, 0, -7000]);
assert.deepStrictEqual(Audio.prepare(clean), pcm([2000, -8000, 20000, 0, -14000]));
var loud = pcm([30000, -12000, 1500, 0]);
assert.deepStrictEqual(Audio.prepare(loud), pcm([30000, -12000, 1500, 0]));
assert.deepStrictEqual(Audio.prepare(Buffer.alloc(20)), Buffer.alloc(20));
assert.deepStrictEqual(Audio.prepare(Buffer.alloc(0)), Buffer.alloc(0));
console.log('ok   ordinary speech uses the existing bounded gain');

var samples = [];
for (var i = 0; i < 16000; i++) samples.push(i % 2 ? 1000 : -1000);
samples[10] = 30000;
samples[11] = -32768;
var click = Audio.prepare(pcm(samples));
assert.strictEqual(click.readInt16LE(0), -8000, 'a brief click does not keep the voice quiet');
assert.strictEqual(click.readInt16LE(20), 32767);
assert.strictEqual(click.readInt16LE(22), -32768);
console.log('ok   isolated peaks do not defeat quiet-speech gain or cause overflow');

// Equal levels retain the old peak normalisation. When the remote moves,
// both directions get a smooth transition and a bounded gain on the tail.
function varying(start, end) {
  var levels = [], chunks = [];
  for (var n = 0; n < 30; n++) {
    var level = n < 15 ? start : end;
    levels.push(level);
    chunks.push(tone([200], [level], 1600, 0));
  }
  var partial = tone([200], [end], 210, 0);
  return {levels: levels, data: Buffer.concat(chunks.concat([partial]))};
}
var steady = varying(650, 650);
assert.deepStrictEqual(Audio.prepare(Buffer.from(steady.data), steady.levels), Audio.prepare(steady.data));
var fading = varying(800, 40);
var adjusted = Audio.prepare(fading.data, fading.levels);
assert.strictEqual(adjusted.readInt16LE(40), 800);
assert.strictEqual(adjusted.readInt16LE(30 * 3200 + 40), 640);
var rising = varying(40, 800);
adjusted = Audio.prepare(rising.data, rising.levels);
assert.strictEqual(adjusted.readInt16LE(40), 640);
assert.strictEqual(adjusted.readInt16LE(30 * 3200 + 40), 800);
var sudden = varying(800, 40);
sudden.data.writeInt16LE(-30000, 28 * 3200);
assert.strictEqual(Audio.prepare(sudden.data, sudden.levels).readInt16LE(28 * 3200), -32768);
console.log('ok   moving the remote balances both directions and preserves partial samples');

function tone(frequencies, amplitudes, count, offset) {
  var samples = [];
  for (var i = 0; i < count; i++) {
    var value = 0;
    for (var j = 0; j < frequencies.length; j++) {
      value += amplitudes[j] * Math.sin(2 * Math.PI * frequencies[j] * (i + offset) / 16000);
    }
    samples.push(Math.round(value));
  }
  return pcm(samples);
}

var filter = new Audio.Filter();
var speech = tone([220, 550], [500, 300], 1600, 0);
var original = Buffer.from(speech);
assert.ok(filter.process(speech) > 100);
assert.deepStrictEqual(speech, original);
assert.strictEqual(filter.enabled, false);
assert.strictEqual(filter.process(Buffer.alloc(0)), 0);
console.log('ok   ordinary speech is passed through unchanged');

filter = new Audio.Filter();
var dc = Buffer.alloc(3200);
for (i = 0; i < dc.length; i += 2) dc.writeInt16LE(900, i);
var constant = Buffer.from(dc);
assert.strictEqual(filter.process(dc), 0);
assert.strictEqual(filter.enabled, true);
assert.deepStrictEqual(dc, Buffer.alloc(dc.length));
assert.strictEqual(filter.process(constant), 0);
assert.deepStrictEqual(Audio.prepare(constant), Buffer.alloc(constant.length));
filter = new Audio.Filter();
filter.process(Buffer.alloc(3200));
for (i = 0; i < dc.length; i += 2) dc.writeInt16LE(900, i);
constant = Buffer.from(dc);
filter.process(dc);
assert.strictEqual(filter.enabled, true);
assert.strictEqual(filter.process(constant), 0);
assert.deepStrictEqual(Audio.prepare(constant), Buffer.alloc(constant.length));
console.log('ok   constant input does not trigger a transient or false gain');

filter = new Audio.Filter();
var hum = tone([50, 100], [480, 100], 1600, 0);
assert.ok(filter.process(hum) < 100);
assert.strictEqual(filter.enabled, true);
var nextSpeech = tone([220, 550], [500, 300], 1600, 1600);
assert.ok(filter.process(nextSpeech) > 100);
console.log('ok   low-frequency hum falls below the speech threshold');

var whole = new Audio.Filter(), split = new Audio.Filter();
var onset = tone([25, 40], [500, 300], 1600, 0);
assert.ok(whole.process(Buffer.from(onset)) < 100);
split.process(Buffer.from(onset));
var tail = tone([220], [1000], 320, 1600);
var fullTail = Buffer.from(tail);
whole.process(fullTail);
var a = tail.slice(0, 248), b = tail.slice(248);
split.process(a);
split.process(b);
assert.deepStrictEqual(tail, fullTail, 'short tails retain the filter state');

filter = new Audio.Filter();
var shortNoise = tone([30], [2000], 320, 0);
var unchangedNoise = Buffer.from(shortNoise);
filter.process(shortNoise);
assert.strictEqual(filter.enabled, false);
assert.deepStrictEqual(shortNoise, unchangedNoise);
console.log('ok   short tails retain the state without triggering a new filter');

var Detector = require('../app/service/detector');
var rawDetector = new Detector({guard: 0, speechLevel: 100});
var filteredDetector = new Detector({guard: 0, speechLevel: 100});
filter = new Audio.Filter();
for (i = 0; i < 10; i++) {
  hum = tone([50, 100], [480, 100], 1600, i * 1600);
  var rawLevel = 0;
  for (var k = 0; k < hum.length; k += 2) rawLevel += Math.abs(hum.readInt16LE(k));
  rawDetector.feed(rawLevel / (hum.length / 2));
  filteredDetector.feed(filter.process(hum));
}
assert.strictEqual(rawDetector.heardSpeech(), true);
assert.strictEqual(filteredDetector.heardSpeech(), false);
for (i = 0; i < 5; i++) {
  speech = tone([50, 100, 220], [480, 100, 550], 1600, i * 1600);
  filteredDetector.feed(filter.process(speech));
}
assert.strictEqual(filteredDetector.heardSpeech(), true);
console.log('ok   calibrated speech detector ignores hum but hears speech');

// The PCM may be a slice of a shared allocation and need not be aligned.
function unaligned(data, extra) {
  var outer = Buffer.alloc(data.length + extra + 2, 0x7f);
  data.copy(outer, 1);
  return {outer: outer, slice: outer.slice(1, data.length + 1 + extra)};
}
var shifted = unaligned(pcm([1000, -4000, 10000, 0, -7000]), 0);
assert.strictEqual(Audio.prepare(shifted.slice), shifted.slice);
assert.deepStrictEqual(shifted.slice, pcm([2000, -8000, 20000, 0, -14000]));
assert.strictEqual(shifted.outer[0], 0x7f);
assert.strictEqual(shifted.outer[shifted.outer.length - 1], 0x7f);

var reference = varying(800, 40);
var moved = unaligned(reference.data, 0);
Audio.prepare(moved.slice, reference.levels.slice());
assert.deepStrictEqual(moved.slice, Audio.prepare(reference.data, reference.levels));
assert.throws(function () { Audio.prepare(Buffer.alloc(3)); }, RangeError);

// Compare the full-window and short-tail paths with independent filter state.
var alignedFilter = new Audio.Filter(), sliceFilter = new Audio.Filter();
[speech, onset, tone([25], [900], 1600, 1600), fullTail.slice(0, 248)].forEach(function (window) {
  var aligned = Buffer.from(window);
  var shifted = unaligned(window, 1);
  assert.strictEqual(sliceFilter.process(shifted.slice), alignedFilter.process(aligned));
  assert.deepStrictEqual(shifted.slice.slice(0, window.length), aligned);
  assert.strictEqual(shifted.slice[window.length], 0x7f, 'ignore incomplete final sample');
  assert.strictEqual(shifted.outer[0], 0x7f);
  assert.strictEqual(shifted.outer[shifted.outer.length - 1], 0x7f);
});
console.log('ok   PCM slices preserve neighbours, partial samples and filter state');
