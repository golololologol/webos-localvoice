// Start the real service against the two palmbus constructor signatures.
'use strict';
var assert = require('assert'), EventEmitter = require('events').EventEmitter;
var fixture = require('./service-fixture');

function register(mode) {
  var t = fixture.service(), c = t.context;
  var signatures = t.signatures = [], loads = 0;
  c.handles = null;
  c.process.pid = 93;
  c.fs.writeFileSync = function (file, value) { if (file === c.REGISTRATION_FAILED) t.problem = value; };
  c.fs.unlinkSync = function (file) { if (file === c.REGISTRATION_FAILED) delete t.problem; };
  c.begin = function () { loads++; };
  t.loads = function () { return loads; };
  c.watchField = c.overlay.start = function () {};
  c.palmbus.Handle = function (name, isPublic) {
    assert.strictEqual(name, c.NAME);
    signatures.push(arguments.length);
    if (mode === 'busy') throw new Error('name already exists');
    if (mode === 'partial' && isPublic) throw new Error('legacy type was called');
    if (mode === 'single' && arguments.length !== 1) throw new Error('basic_string::_S_construct null not valid');
    var h = new EventEmitter();
    h.publicBus = isPublic;
    h.registerMethod = function (category, method) {
      if (mode === 'method') throw new Error('registration failed');
      if (method === 'recognizeVoice') h.recognition = true;
    };
    h.unregister = function () { t.released = (t.released || 0) + 1; };
    return h;
  };
  c.take();
  return t;
}

['single', 'legacy'].forEach(function (mode) {
  var t = register(mode), c = t.context;
  assert.ok(c.handles, mode + ' must acquire the service name');
  assert.deepStrictEqual(t.signatures, mode === 'single' ? [2, 1] : [2, 2]);
  assert.strictEqual(c.handles.length, mode === 'single' ? 1 : 2);
  assert.strictEqual(t.loads(), 1);
  c.handles.forEach(function (h, i) {
    assert.strictEqual(h.publicBus, mode === 'single' ? undefined : !!i);
    assert.strictEqual(h.recognition, true);
    assert.strictEqual(h.listenerCount('request'), 1);
    assert.strictEqual(h.listenerCount('cancel'), 1);
    var m = fixture.request('languages', 'getSupportedLanguages');
    c.Models.voiceLanguages = function () { return {en: 'en'}; };
    h.emit('request', m);
    assert.strictEqual(m.events[0].voiceLanguages.en, 'en');
  });
  console.log('ok   ' + mode + ' bus registration wires each handle once');
});

var busy = register('busy');
assert.deepStrictEqual(busy.signatures, [2]);
assert.strictEqual(busy.loads(), 0);
busy.tick(1000);
assert.deepStrictEqual(busy.signatures, [2, 2]);
assert.strictEqual(busy.loads(), 0);
assert.strictEqual(busy.problem, '93');
busy.context.palmbus.Handle = register('legacy').context.palmbus.Handle;
busy.tick(1000);
assert.strictEqual(busy.loads(), 1);
assert.strictEqual(busy.problem, undefined);
var failure = register('method');
assert.ok(failure.released);
assert.strictEqual(failure.signatures.indexOf(1), -1);
assert.strictEqual(failure.loads(), 0);
console.log('ok   name conflicts and method errors never preload a second recognizer');

var partial = register('partial');
assert.strictEqual(partial.released, 1);
assert.strictEqual(partial.loads(), 0);
partial.tick(1000);
assert.deepStrictEqual(partial.signatures, [2, 2, 1]);
assert.strictEqual(partial.loads(), 1);
console.log('ok   a partial registration releases its handle before the next attempt');
