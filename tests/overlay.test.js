'use strict';
var assert = require('assert');
var fixture = require('./service-fixture');

function setup(enabled) {
  var t = fixture.service(true, true), c = t.context;
  t.launches = [];
  t.actions = [];
  c.fs.existsSync = function (file) { return file === c.HIDRAW_SERVICE || enabled && file === c.CAPTIONS; };
  c.bus = function (uri, params, done) {
    if (uri.endsWith('/getForegroundAppInfo')) return done({appId: c.BROWSER});
    t.launches.push(params);
    done({returnValue: true});
  };
  c.ime = function (method, body, done) {
    t.actions.push(method);
    if (done) done(true);
  };
  c.capturedAudio = function () { return Buffer.alloc(8000); };
  c.decode = function (pcm, done) { done(null, 'Следующий эпизод'); };
  c.watchField();
  t.choose = function (hidden) {
    c.watcher.stdout.emit('data', JSON.stringify({focusChanged: true,
      currentWidget: {contentType: 'text', focus: true, hiddenText: !!hidden}}));
  };
  t.windows = function (open) {
    var windows = [{appId: c.BROWSER}, {appId: c.CARD_APP}];
    if (open) windows.push({windowType: '_WEBOS_WINDOW_TYPE_KEYBOARD'});
    c.overlay.update({subscribed: true, returnValue: true, windows: windows});
  };
  t.watch = function (id) {
    var msg = fixture.request('overlay-' + id, 'getVoiceUiEvents', {overlay: true, subscribe: true}, id);
    c.request(msg, t.handle);
    return msg;
  };
  t.windows(true);
  return t;
}

var t = setup(true), c = t.context;
var other = t.watch('not.the.card');
assert.strictEqual(other.events[0].returnValue, false);
assert.strictEqual(c.overlay.ready(), false);
var panel = t.watch(c.CARD_APP);
assert.strictEqual(panel.events[0].keyboard, true);
t.choose(false);
c.buttonDown('hold');
assert.ok(c.current.plain && c.current.captions && c.current.waitForMic);
var session = c.current.captionSession, generation = c.focusGeneration;
var caption = fixture.request('words', 'getVoiceUiEvents',
  {subscribe: true, captions: true, captionSession: session}, c.CARD_APP);
c.request(caption, t.handle);
t.tick(400);
t.windows(false);
t.windows(false);
t.windows(true);
assert.strictEqual(c.focusGeneration, generation);
assert.strictEqual(c.current.captionSession, session);
c.buttonUp('hold');
t.tick(200);
assert.deepStrictEqual(panel.events.filter(function (e) { return !e.card; })
  .map(function (e) { return e.keyboard; }), [true, false, true]);
assert.deepStrictEqual(panel.events.filter(function (e) { return e.card; })
  .map(function (e) { return e.card.state; }), ['listening', 'recognising', 'heard']);
assert.strictEqual(caption.events[1].caption, 'Следующий эпизод');
assert.ok(!JSON.stringify(panel.events).includes('Следующий'));
assert.deepStrictEqual(t.actions, ['insertText', 'sendEnterKey']);
assert.strictEqual(t.launches.length, 0);
assert.strictEqual(other.events.length, 1);
console.log('ok   keyboard movement keeps focus and the caption session, without a new window or duplicate delivery');

t = setup(false); c = t.context;
panel = t.watch(c.CARD_APP);
t.choose(false);
c.start(null);
assert.ok(!c.current.captions);
c.capture(c.current, 'released');
assert.strictEqual(panel.events[panel.events.length - 1].card.state, 'close');
t.tick(200);
assert.deepStrictEqual(t.actions, ['insertText', 'sendEnterKey']);
console.log('ok   with captions off the focused orb still listens and closes');

t = setup(true); c = t.context;
panel = t.watch(c.CARD_APP);
t.choose(false);
c.start(null);
t.choose(true);
assert.strictEqual(c.current, null);
assert.strictEqual(c.captions.latest, null);
assert.strictEqual(panel.events[panel.events.length - 1].card.state, 'close');
c.start(null);
assert.strictEqual(c.current, null);
assert.deepStrictEqual(t.actions, []);
console.log('ok   a switch to a private field stops dictation and dismisses the overlay');

t = setup(true); c = t.context;
t.choose(false);
panel = t.watch(c.CARD_APP);
c.start(null);
c.subscriptionCancelled(panel, t.handle);
c.capture(c.current, 'released');
t.tick(200);
assert.deepStrictEqual(t.actions, ['insertText', 'sendEnterKey']);
assert.strictEqual(t.launches.length, 0);
c.overlay.update({returnValue: false});
assert.strictEqual(t.watch(c.CARD_APP).events[0].returnValue, false);
console.log('ok   losing the overlay never reopens a window over the active keyboard');

t = setup(true); c = t.context;
var installed = {version: '1', defaultWindowType: 'topui'};
var read = c.fs.readFileSync;
c.fs.readFileSync = function (file) {
  if (file.endsWith('card/version')) return '"version": "2"';
  if (file.endsWith('.card/appinfo.json')) return JSON.stringify(installed);
  return read(file);
};
assert.strictEqual(c.cardInstalled(), false);
assert.strictEqual(c.overlay.onDemand, false);
installed.version = '2';
assert.strictEqual(c.prepareCard(), false);
assert.ok(c.overlay.onDemand);
t.choose(false);
c.start(null);
assert.ok(c.current.overlay && c.current.captions);
assert.strictEqual(t.launches[0].params.card.keyboard, true);
c.close(c.current, 'cancelled');
panel = t.watch(c.CARD_APP);
assert.strictEqual(panel.events[0].card.state, 'close');
assert.strictEqual(panel.events[0].onDemand, true);
c.subscriptionCancelled(panel, t.handle);
c.card('close');
t.tick(4000);
assert.strictEqual(t.launches.length, 1);
assert.deepStrictEqual(t.actions, []);
console.log('ok   TopUI preserves focus on cold launch, queues cancellation and stays closed when idle');
