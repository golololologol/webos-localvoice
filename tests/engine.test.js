// Exercise the recognition worker and fallback selection independently of microphone capture.
'use strict';
var assert = require('assert');
var service = require('./service-fixture').service;
var t, c;

// The engine must ignore a late reply from a process that is being replaced,
// load the new choice as soon as the old child closes and keep accepting work.
t = service(); c = t.context;
c.engine.child = null;
c.engine.ready = false;
c.startEngine();
var previous = c.engine.child;
previous.stdout.emit('data', 'READY\n');
assert.ok(c.engine.ready);
t.signals.SIGUSR2();
assert.ok(previous.killed);
assert.strictEqual(c.engine.ready, false);
previous.stdout.emit('data', 'READY\n');
assert.strictEqual(c.engine.ready, false);
previous.emit('close', 0);
var replacement = c.engine.child;
assert.notStrictEqual(replacement, previous);
assert.ok(replacement);
replacement.stdout.emit('data', 'READY\n');
assert.ok(c.engine.ready);
console.log('ok   switching models waits for the old engine and ignores its late output');

var firstError, secondError;
c.decode(Buffer.alloc(2), function (err) { firstError = err; }, {closed: false});
c.decode(Buffer.alloc(2), function (err) { secondError = err; }, {closed: false});
t.tick(c.DECODE_WAIT);
assert.strictEqual(firstError.message, 'engine timeout');
assert.strictEqual(secondError.message, 'engine timeout');
assert.ok(replacement.killed);
assert.strictEqual(replacement.stdin.frames.length, 1);
replacement.stdout.emit('data', 'TEXT stale\n');
assert.strictEqual(c.engine.waiting, null);
console.log('ok   a decode timeout never writes a queued phrase into the dying engine');

// Missing files are excluded, failed choices rotate to usable alternatives,
// and the only installed choice never disappears after startup failures.
t = service(); c = t.context;
var available = ['test', 'fallback'];
var catalog = t.modelCatalog;
catalog.find = function (id) { return id === 'test' || id === 'fallback' || id === 'incomplete' ? {id: id} : null; };
catalog.supported = function () { return true; };
catalog.installed = function (id) { return available.indexOf(id) >= 0; };
c.fs.readdirSync = function () { return ['test', 'incomplete', 'fallback', 'unknown']; };
c.modelDir = t.modelDir;
assert.strictEqual(c.modelDir(), 'test');
c.engine.failedModels.test = 2;
assert.strictEqual(c.modelDir(), 'fallback');
c.engine.child = null;
c.engine.ready = false;
c.startEngine();
c.engine.child.stdout.emit('data', 'READY\n');
assert.strictEqual(c.modelDir(), 'fallback');
available = ['test'];
assert.strictEqual(c.modelDir(), 'test');
available = ['test', 'fallback'];
c.engine.failedModels = Object.create(null);
catalog.find = function (id) { return {id: id, memoryMB: id === 'test' ? 250 : 100, headroomMB: 10}; };
assert.strictEqual(c.modelDir(128), 'fallback');
assert.strictEqual(c.modelDir(260), 'test');
assert.strictEqual(c.modelDir(99), 'test', 'report the chosen requirement if neither will fit');
c.engine.child = null;
c.engine.ready = false;
c.freeMB = function () { return 128; };
c.startEngine();
assert.ok(c.engine.child && !c.engine.lowMemory);
assert.strictEqual(c.modelDir(), 'test', 'a low-memory fallback does not overwrite the preferred model');
console.log('ok   an installed model can cover a low-memory start without exceeding headroom');
catalog.find = function (id) { return id === 'unknown' ? null : {id: id}; };
available = [];
assert.strictEqual(c.modelDir(), '');
c.fs.statSync = function (file) {
  if (file.indexOf('unknown') >= 0 && /(?:tokens\.txt|encoder_model\.ort|decoder_model_merged\.ort)$/.test(file)) {
    return {isFile: function () { return true; }, size: 10};
  }
  throw new Error('not present');
};
assert.strictEqual(c.modelDir(), 'unknown');
console.log('ok   fallback avoids incomplete models and retains the sole installed engine after failures');

// After a crash the model panel must not show a dead engine as active.
// Switching to demand mode cancels an already scheduled automatic restart.
t = service(); c = t.context;
var running = '';
c.fs.writeFileSync = function (file, value) { if (file === c.ENGINE_MODEL) running = value; };
c.fs.unlinkSync = function (file) { if (file === c.ENGINE_MODEL) running = ''; };
c.engine.child = null;
c.engine.ready = false;
c.startEngine();
c.engine.child.stdout.emit('data', 'READY\n');
assert.strictEqual(running, 'test');
c.engine.child.emit('close', 1);
assert.strictEqual(running, '');
c.engineMode = function () { return 'demand'; };
t.signals.SIGUSR1();
assert.strictEqual(running, 'test');
t.tick(4000);
assert.strictEqual(c.engine.child, null);
console.log('ok   engine status and restart scheduling track actual performance mode after a crash');

// A worker can sit idle for a long time before failing on its first audio.
// READY alone isn't evidence that this model can decode.
t = service(); c = t.context;
t.modelCatalog.find = function (id) { return {id: id}; };
t.modelCatalog.installed = t.modelCatalog.supported = function () { return true; };
c.fs.readdirSync = function () { return ['test', 'fallback']; };
c.modelDir = t.modelDir;
c.engine.child = null;
c.engine.ready = false;
c.startEngine();
for (var attempt = 0; attempt < 2; attempt++) {
  c.engine.child.stdout.emit('data', 'READY\n');
  t.tick(c.ENGINE_WAIT + 1);
  c.decode(Buffer.alloc(3200), function (err) { assert.ok(err); }, {closed: false});
  c.engine.child.emit('close', 1);
  t.tick(3000);
}
assert.strictEqual(c.modelDir(), 'fallback');
console.log('ok   a crash on first audio after idle still counts towards fallback');
