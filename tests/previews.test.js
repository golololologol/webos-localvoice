'use strict';
var assert = require('assert');
var Preview = require('../app/service/previews');
var WINDOW = 3200;

function fixture() {
  var frames = [];
  var engine = {tinyasr: true, ready: true, waiting: null, child: {stdin: {
    write: function (buf) { frames.push(buf); return false; }
  }}};
  return {previews: new Preview(), engine: engine, frames: frames};
}

function session(id, count, guard, first) {
  var s = {id: id, captions: true, state: 'listening', byButton: true, confirmed: true, windows: [],
    detector: {options: {guard: guard || 0, leadIn: 3}, first: first || 0, heardSpeech: function () { return true; }}};
  append(s, count);
  return s;
}

function append(s, count) {
  while (count-- > 0) s.windows.push(Buffer.alloc(WINDOW, s.windows.length));
}

function pcm(frame, s, from, to) {
  var expected = Buffer.concat(s.windows.slice(from, to));
  assert.strictEqual(frame.readInt32LE(0), -expected.length / 2);
  assert.strictEqual(frame.readUInt32LE(4), s.id);
  assert.deepStrictEqual(frame.slice(8), expected);
}

var f = fixture(), p = f.previews, engine = f.engine, s = session(1, 4);
f.engine.tinyasr = false;
assert.strictEqual(p.feed(s, engine), false);
f.engine.tinyasr = true;
engine.ready = false;
assert.strictEqual(p.feed(s, engine), false);
engine.ready = true;
engine.waiting = function () {};
assert.strictEqual(p.feed(s, engine), false);
engine.waiting = null;
s.captions = false;
assert.strictEqual(p.feed(s, engine), false);
s.captions = true;
s.quiet = true;
assert.strictEqual(p.feed(s, engine), false);
s.quiet = false;
s.confirmed = false;
assert.strictEqual(p.feed(s, engine), false);
s.confirmed = true;
s.detector.heardSpeech = function () { return false; };
assert.strictEqual(p.feed(s, engine), false);
assert.strictEqual(f.frames.length, 0);
console.log('ok   previews consume no engine work when off, unsupported or waiting for speech');

// Keep the start of speech (including its lead-in), but don't make the worker
// reconstruct a long period of initial silence or the legacy startup noise.
f = fixture(); p = f.previews; engine = f.engine;
s = session(2, 20, 4, 17);
assert.strictEqual(p.feed(s, engine), true);
pcm(f.frames[0], s, 14, 20);
append(s, 1);
assert.strictEqual(p.feed(s, engine), false);
assert.strictEqual(p.reply('PARTIAL 91 old', s), '');
append(s, 3);
assert.strictEqual(p.feed(s, engine), false);
assert.strictEqual(f.frames.length, 1);
assert.strictEqual(p.reply('PARTIAL 2 ', s), '');
assert.strictEqual(f.frames.length, 2);
assert.strictEqual(p.feed(s, engine), false);
pcm(f.frames[1], s, 20, 24);
assert.strictEqual(p.reply('PARTIAL 2 one', s), 'one');
append(s, 2);
assert.strictEqual(p.feed(s, engine), true);
pcm(f.frames[2], s, 24, 26);
assert.strictEqual(p.reply('PARTIAL 2 one', s), '');
append(s, 2);
assert.strictEqual(p.feed(s, engine), true);
assert.strictEqual(p.reply('PARTIAL 2 one two', s), 'one two');
console.log('ok   one preview at a time, retaining every PCM delta without repeating captions');

// The engine can acknowledge a packet without repeating its cached text.
// A short final buffer must not include bytes outside the supplied slice.
f = fixture(); p = f.previews; engine = f.engine; s = session(9, 3);
assert.ok(p.feed(s, engine));
assert.strictEqual(p.reply('PARTIAL 9 one', s), 'one');
var tail = Buffer.alloc(507, 123);
s.windows.push(tail.slice(3, 505));
assert.ok(p.feed(s, engine));
pcm(f.frames[1], s, 3, 4);
tail.fill(0);
assert.strictEqual(f.frames[1][8], 123);
append(s, 1);
assert.strictEqual(p.reply('PARTIAL 9 ', s), '');
pcm(f.frames[2], s, 4, 5);
assert.strictEqual(p.reply('PARTIAL 9 one', s), '');
console.log('ok   empty acknowledgements drain pending audio without repeating a draft');

f = fixture(); p = f.previews; engine = f.engine; s = session(8, 10);
assert.ok(p.feed(s, engine));
p.reply('PARTIAL 8 ', s);
append(s, 9);
assert.ok(p.feed(s, engine));
append(s, 1);
p.reply('PARTIAL 8 ', s);
pcm(f.frames[2], s, 19, 20);
append(s, 1);
p.reply('PARTIAL 8 ', s);
assert.strictEqual(f.frames.length, 3);
append(s, 1);
assert.ok(p.feed(s, engine));
pcm(f.frames[3], s, 20, 22);
append(s, 2);
engine.waiting = function () {};
p.reply('PARTIAL 8 ', s);
assert.strictEqual(f.frames.length, 4);
console.log('ok   early captions catch up on reply, later ones batch, finals take priority');

// The old session's pending acknowledgement blocks newer previews until it
// actually arrives, even though its reset and the final pass may be queued.
f = fixture(); p = f.previews; engine = f.engine;
s = session(3, 5);
assert.ok(p.feed(s, engine));
engine.waiting = function () {};
p.cancel(s, engine);
p.cancel(s, engine);
assert.strictEqual(f.frames.length, 2);
assert.strictEqual(f.frames[1].readInt32LE(0), -2147483648);
assert.strictEqual(f.frames[1].readUInt32LE(4), s.id);
assert.strictEqual(f.frames[1].length, 8);
// The caller can immediately enqueue its final positive count. No preview ack
// is needed to send the reset or this final packet.
var finalHeader = Buffer.alloc(4);
finalHeader.writeInt32LE(1600, 0);
engine.child.stdin.write(finalHeader);
assert.strictEqual(f.frames[2].readInt32LE(0), 1600);
engine.waiting = null;
var next = session(4, 6);
assert.strictEqual(p.feed(next, engine), false);
assert.strictEqual(p.reply('PARTIAL 3 stale caption', next), '');
assert.strictEqual(f.frames.length, 4);
assert.strictEqual(p.feed(next, engine), false);
pcm(f.frames[3], next, 0, 6);
assert.strictEqual(p.reply('PARTIAL 3 stale again', next), '');
append(next, 2);
assert.strictEqual(p.feed(next, engine), false);
assert.strictEqual(p.reply('PARTIAL 4 new words', next), 'new words');
console.log('ok   cancellation and final packets do not wait for stale caption output');

f = fixture(); p = f.previews; engine = f.engine; s = session(5, 6);
assert.ok(p.feed(s, engine));
append(s, 16);
assert.strictEqual(p.feed(s, engine), false);
assert.strictEqual(f.frames.length, 1);
append(s, 1);
assert.strictEqual(p.feed(s, engine), false);
assert.strictEqual(f.frames.length, 2);
assert.strictEqual(f.frames[1].readInt32LE(0), -2147483648);
assert.strictEqual(p.reply('PARTIAL 5 very late', s), '');
append(s, 3);
assert.strictEqual(p.feed(s, engine), false);
assert.strictEqual(f.frames.length, 2);
assert.ok(p.feed(session(6, 3), engine));
console.log('ok   abandon a lagging caption for this phrase instead of blocking the final pass');

// A child replacing a crashed or switched engine has no preview state.
f = fixture(); p = f.previews; engine = f.engine; s = session(7, 7);
assert.ok(p.feed(s, engine));
p.reset();
assert.ok(p.feed(s, engine));
pcm(f.frames[1], s, 0, 7);
p.cancel(s, {tinyasr: true, ready: false, child: null});
assert.strictEqual(p.reply('PARTIAL 7 obsolete', s), '');
assert.strictEqual(f.frames.length, 2);
console.log('ok   reset clears engine-side preview bookkeeping');
