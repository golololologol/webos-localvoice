// Run with: node tests/detector.test.js
'use strict';
var assert = require('assert');
var Detector = require('../app/service/detector');

function run(levels, options) {
  var d = new Detector(options), why = '';
  for (var i = 0; i < levels.length && !why; i++) why = d.feed(levels[i]);
  return {d: d, why: why};
}
function fill(n, level) {
  var out = [];
  for (var i = 0; i < n; i++) out.push(level);
  return out;
}
var tests = {
  'noise at the start of a stream is not speech': function () {
    // Levels from a real session in which nothing was said.
    var r = run([3235, 2703, 87, 80, 65, 56, 62, 59, 55, 55].concat(fill(60, 40)));
    assert.strictEqual(r.why, 'no speech');
    assert.strictEqual(r.d.heardSpeech(), false);
    assert.strictEqual(r.d.range(), null);
  },
  'a phrase right after the noise is kept whole': function () {
    // Levels from a real session: speech starts in the fifth window.
    var r = run([3494, 83, 60, 53, 357, 637, 445, 854, 890, 481, 467, 357, 374, 237, 110, 335, 120, 28].concat(fill(20, 30)));
    assert.strictEqual(r.why, 'silence');
    var range = r.d.range();
    assert.strictEqual(range[0], 4, 'nothing before the guard, nothing of the speech lost');
    assert.ok(range[1] >= 17, 'the end of the phrase is kept');
  },
  'a late phrase keeps a lead-in': function () {
    var r = run(fill(30, 40).concat(fill(10, 600), fill(20, 30)));
    assert.strictEqual(r.why, 'silence');
    assert.strictEqual(r.d.range()[0], 25, 'half a second before the loud windows');
  },
  'one or two loud windows are not speech': function () {
    var r = run(fill(20, 40).concat([900, 900], fill(60, 40)));
    assert.strictEqual(r.why, 'no speech');
  },
  'a pause inside a phrase does not end it': function () {
    var r = run(fill(10, 40).concat(fill(6, 600), fill(8, 40), fill(6, 600)));
    assert.strictEqual(r.why, '');
    assert.ok(r.d.heardSpeech());
    assert.strictEqual(r.d.quiet, 0);
  },
  'speech that never stops ends at the limit': function () {
    var r = run(fill(120, 600));
    assert.strictEqual(r.why, 'time limit');
    assert.strictEqual(r.d.count, 95);
    assert.deepStrictEqual(r.d.range(), [4, 95]);
  },
  'trailing quiet is trimmed': function () {
    var r = run(fill(10, 40).concat(fill(10, 600), fill(20, 30)));
    assert.strictEqual(r.d.quiet, 12);
    assert.strictEqual(r.d.range()[1], r.d.count - 8);
  }
};
var failed = 0;
function tone(hz, amplitude, samples) {
  var pcm = Buffer.alloc(samples * 2);
  for (var i = 0; i < samples; i++) {
    var angle = 2 * Math.PI * hz * i / 16000;
    pcm.writeInt16LE(Math.round(amplitude * (Math.sin(angle) + .4 * Math.sin(3 * angle))), 2 * i);
  }
  return pcm;
}
tests['quiet voiced speech needs sustained evidence and respects the startup guard'] = function () {
  var d = new Detector({speechLevel: 120, guard: 4});
  var voice = tone(170, 80, 1600), original = Buffer.from(voice);
  for (var i = 0; i < 4; i++) d.feed(55, voice);
  assert.strictEqual(d.range(true), null);
  d.feed(55, voice);
  assert.strictEqual(d.range(true), null);
  d.feed(55, tone(180, 80, 800));
  assert.strictEqual(d.range(), null);
  assert.deepStrictEqual(d.range(true), [4, 6]);
  d.feed(55, tone(235, 80, 1600));
  assert.strictEqual(d.heardSpeech(), true);
  assert.deepStrictEqual(voice, original);
};
tests['a quiet voiced ending continues until actual silence'] = function () {
  var d = new Detector({guard: 0, speechLevel: 120}), i;
  for (i = 0; i < 4; i++) d.feed(650);
  var voice = tone(145, 75, 1600);
  for (i = 0; i < 15; i++) assert.strictEqual(d.feed(50, voice), '');
  for (i = 0; i < 11; i++) assert.strictEqual(d.feed(0, Buffer.alloc(3200)), '');
  assert.strictEqual(d.feed(0, Buffer.alloc(3200)), 'silence');
};
tests['quiet hum, noise, brief tails and very low signals stay below the gate'] = function () {
  var d = new Detector({guard: 0, speechLevel: 120}), i;
  var noise = Buffer.alloc(3200), seed = 12;
  for (i = 0; i < 1600; i++) {
    seed = seed * 16807 % 2147483647;
    noise.writeInt16LE(seed % 241 - 120, i * 2);
  }
  [tone(50, 80, 1600), noise, tone(200, 80, 700)].forEach(function (pcm) {
    for (var j = 0; j < 6; j++) d.feed(60, pcm);
  });
  for (i = 0; i < 6; i++) d.feed(9, tone(200, 14, 1600));
  assert.strictEqual(d.range(true), null);
};
tests['speech carries on through a softer stretch'] = function () {
  var d = new Detector({speechLevel: 100}), why = '', i;
  for (i = 0; i < 10; i++) why = d.feed(i < 4 ? 40 : 200);
  for (i = 0; i < 20; i++) why = d.feed(80) || why;
  assert.strictEqual(why, '');
  for (i = 0; i < 12; i++) why = d.feed(40) || why;
  assert.strictEqual(why, 'silence');
};
tests['a phrase ended by the speaker is kept whole'] = function () {
  var d = new Detector({speechLevel: 100}), i;
  for (i = 0; i < 40; i++) d.feed(i > 20 && i < 26 ? 200 : 40);
  assert.deepStrictEqual(d.range(true), [4, 40]);
};
tests['release keeps a short command without weakening the silence detector'] = function () {
  var r = run(fill(4, 40).concat([220, 180, 30]));
  assert.strictEqual(r.d.heardSpeech(), false);
  assert.strictEqual(r.d.range(), null);
  assert.deepStrictEqual(r.d.range(true), [4, 7]);
};
tests['release does not recognise isolated noise as a command'] = function () {
  var r = run([3200, 2500, 60, 50, 900, 40, 1000]);
  assert.strictEqual(r.d.range(true), null);
};
function phrase(quiet, voice) {
  var means = [];
  for (var i = 0; i < 30; i++) means.push(i < 10 ? quiet : voice);
  return means;
}
tests['tuning lands between the room and the voice'] = function () {
  var o = Detector.tune(phrase(60, 2400));
  assert.strictEqual(o.quiet, 60);
  assert.strictEqual(o.voice, 2400);
  assert.strictEqual(o.level, 379);
};
tests['tuning refuses a voice that does not stand out'] = function () {
  assert.ok(Detector.tune(phrase(200, 300)).error);
};
tests['tuning refuses a phrase that is too short'] = function () {
  assert.ok(Detector.tune([50, 900, 900]).error);
};
tests['a level set by hand can go below 100'] = function () {
  assert.strictEqual(Detector.clamp(40), 40);
  assert.strictEqual(Detector.clamp(2), 10);
};
tests['tuning stays in bounds'] = function () {
  assert.strictEqual(Detector.tune(phrase(10, 40)).level, 100);
  assert.strictEqual(Detector.tune(phrase(4000, 30000)).level, 3000);
};

Object.keys(tests).forEach(function (name) {
  try { tests[name](); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
});
process.exit(failed ? 1 : 0);
