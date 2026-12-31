// The service owns one microphone stream, even across requests from different apps.
'use strict';
var assert = require('assert');
var fixture = require('./service-fixture');
var service = fixture.service, request = fixture.request;
var socketReply = fixture.socketReply, stopReply = fixture.stopReply;

// Cancelling during startStreaming must still stop it before opening the next stream.
var t = service(), c = t.context;
var first = request('first'), second = request('second');
c.request(first, t.handle);
c.subscriptionCancelled(first, {});
assert.strictEqual(c.current.message, first);
c.subscriptionCancelled(first, t.handle);
assert.strictEqual(c.current, null);
assert.strictEqual(t.stops.length, 1);
assert.deepStrictEqual(first.events.map(function (e) { return e.event; }), ['registered', 'sttStart']);
c.request(second, t.handle);
assert.deepStrictEqual(t.subscribed, ['first', 'second']);
assert.strictEqual(t.starts.length, 1);
socketReply(t.starts[0]);
assert.strictEqual(t.sockets.length, 0);
stopReply(t.stops[0]);
assert.strictEqual(t.starts.length, 2);
socketReply(t.starts[1]);
assert.strictEqual(t.sockets.length, 1);
assert.strictEqual(c.current.sock, t.sockets[0]);
c.cancel(request('unrelated', 'cancelRecognition', {}, 'someone.else'));
assert.strictEqual(c.current.message, second);
c.subscriptionCancelled(first, t.handle);
assert.strictEqual(c.current.message, second);
c.cancel(request('explicit', 'cancelRecognition', {voiceTicket: c.current.ticket}, 'webos.voice.interactor'));
assert.strictEqual(c.current, null);
assert.ok(t.sockets[0].destroyed);
assert.deepStrictEqual(second.events.map(function (e) { return e.event; }), ['registered', 'sttStart', 'sttEnd', 'sessionEnd']);
console.log('ok   cancellation and replacement serialize voiceinput streams');

// webOS 25 returns error 10000 until the sleeping remote is listed again.
t = service(); c = t.context;
var asleep = {returnValue: false, errorCode: '10000', errorText: 'unknown error'};
var waking = request('waking');
c.request(waking, t.handle);
t.starts[0].reply(asleep);
t.tick(99);
assert.strictEqual(t.starts.length, 1);
t.tick(1);
t.starts[1].reply(asleep);
t.tick(100);
assert.strictEqual(t.stops.length, 0);
socketReply(t.starts[2]);
assert.strictEqual(t.sockets.length, 1);
c.subscriptionCancelled(waking, t.handle);
stopReply(t.stops[0]);
c.request(request('sleeping'), t.handle);
t.starts[3].reply(asleep);
c.subscriptionCancelled(c.current.message, t.handle);
t.tick(c.DEVICE_WAIT);
assert.strictEqual(t.starts.length, 4);
assert.strictEqual(c.current, null);
console.log('ok   sleeping HID remotes can reconnect and pending retries cancel cleanly');

// A socket error and its close event should schedule one reconnect. If that
// socket has gone stale its packets and close notifications belong to neither stream.
t = service(); c = t.context;
c.request(request('retry'), t.handle);
socketReply(t.starts[0]);
var old = t.sockets[0];
old.emit('error', new Error('connection refused'));
old.emit('close');
t.tick(150);
assert.strictEqual(t.sockets.length, 2);
old.emit('data', Buffer.alloc(2));
assert.strictEqual(c.current.bytes, 0);
old.emit('close');
assert.strictEqual(c.current.sock, t.sockets[1]);
t.tick(c.AUDIO_WAIT);
assert.strictEqual(t.stops.length, 1);
stopReply(t.stops[0]);
assert.strictEqual(t.starts.length, 2);
console.log('ok   socket retries ignore stale callbacks and recover from no audio');

// Two successful browser/Web Speech requests must each end their LS2 session
// and hand only their own audio to the recognizer.
t = service(); c = t.context;
[request('a'), request('b'), request('c')].forEach(function (m, i) {
  c.request(m, t.handle);
  socketReply(t.starts[i]);
  // Both 20 ms and 5 ms final fragments must reach the engine, with a
  // dangling byte discarded if the 16-bit stream ends between samples.
  var audioBytes = c.WINDOW * 4 + (i === 0 ? 640 : 160);
  var samples = Buffer.alloc(audioBytes + 1);
  for (var j = 0; j < audioBytes; j += 2) samples.writeInt16LE(j % 80 < 40 ? 500 : -500, j);
  t.sockets[i].emit('data', samples.slice(0, 211));
  t.sockets[i].emit('data', samples.slice(211));
  if (i === 2) t.sockets[i].emit('close');
  else c.capture(c.current, 'released');
  assert.strictEqual(c.engine.child.stdin.frames.length, i + 1);
  var frame = c.engine.child.stdin.frames[i];
  assert.strictEqual(frame.readInt32LE(0), audioBytes / 2);
  assert.strictEqual(frame.length, audioBytes + 4);
  c.decoded(null, 'test ' + i);
  assert.strictEqual(c.current, null);
  assert.deepStrictEqual(m.events.filter(function (e) { return e.event !== 'sttVoiceLevel'; }).map(function (e) {
    return e.event;
  }), ['registered', 'sttStart', 'sttResult', 'sttEnd', 'sessionEnd']);
  assert.deepStrictEqual(m.events.filter(function (e) { return e.event === 'sttResult'; })[0].text, ['test ' + i]);
  stopReply(t.stops[i]);
});
console.log('ok   consecutive app sessions preserve partial PCM and get their own text and end events');

// Split HID shows readiness on the first PCM packet. A short accidental
// press still cannot deliver audio to the recognizer.
t = service(); c = t.context;
c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
assert.strictEqual(t.starts.length, 1);
socketReply(t.starts[0]);
t.sockets[0].emit('data', Buffer.alloc(2));
var before = request('meter', 'getVoiceUiEvents');
c.watchMeter(before, t.handle);
assert.strictEqual(before.events[0].micReady, c.current.begun);
t.tick(c.HOLD_WAIT - 1);
c.keyEvent(request('up', 'setInputEvent', {event: 'up'}));
assert.strictEqual(c.current, null);
assert.strictEqual(c.engine.child.stdin.frames.length, 0);
stopReply(t.stops[0]);

// Legacy remotes still wait for the full hold before touching the microphone.
t = service(false); c = t.context;
c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
t.tick(c.HOLD_WAIT - 1);
assert.strictEqual(t.starts.length, 0);
c.keyEvent(request('up', 'setInputEvent', {event: 'up'}));
t.tick(c.HOLD_WAIT);
assert.strictEqual(t.starts.length, 0);
c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
t.tick(c.HOLD_WAIT);
assert.strictEqual(t.starts.length, 1);
console.log('ok   HID starts immediately while preserving the short-press guard');

// A hardware press can lead to a Web Speech request while audio is already
// coming in. Keep that live stream and send the result to the Web Speech caller.
t = service(); c = t.context;
c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
t.tick(c.HOLD_WAIT);
socketReply(t.starts[0]);
var hardwareSession = c.current;
var speech = Buffer.alloc(c.WINDOW * 4);
for (var sample = 0; sample < speech.length; sample += 2) speech.writeInt16LE(sample % 80 < 40 ? 600 : -600, sample);
t.sockets[0].emit('data', speech);
var browser = request('browser');
c.request(browser, t.handle);
assert.strictEqual(c.current, hardwareSession);
assert.strictEqual(c.current.message, browser);
assert.strictEqual(c.current.bytes, speech.length);
assert.strictEqual(t.starts.length, 1);
assert.strictEqual(t.stops.length, 0);
t.tick(c.TAP);
c.keyEvent(request('up', 'setInputEvent', {event: 'up'}));
c.decoded(null, 'test browser');
assert.strictEqual(browser.events.filter(function (e) { return e.event === 'sttResult'; })[0].text[0], 'test browser');
console.log('ok   hardware-to-app handoff keeps the audio already captured');

// On newer TVs the app can start Web Speech before a hardware tap is
// confirmed as a hold. Its own listening request must survive key-up.
t = service(); c = t.context;
c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
var tapSession = c.current;
socketReply(t.starts[0]);
t.tick(c.HOLD_WAIT - 1);
var tapRequest = request('tap-app');
c.request(tapRequest, t.handle);
c.keyEvent(request('up', 'setInputEvent', {event: 'up'}));
assert.strictEqual(c.current, tapSession);
t.sockets[0].emit('data', speech);
t.sockets[0].emit('close');
c.decoded(null, 'tap result');
assert.strictEqual(tapRequest.events.filter(function (e) { return e.event === 'sttResult'; })[0].text[0], 'tap result');
console.log('ok   a short hardware tap cannot cancel the app microphone that adopted it');

// The remote can deliver several buffered windows and close the socket
// before the hold timer fires. Wait for the decision without losing audio.
[false, true].forEach(function (confirm) {
  t = service(); c = t.context;
  c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
  fixture.socketReply(t.starts[0]);
  t.sockets[0].emit('data', speech);
  t.sockets[0].emit('close');
  assert.strictEqual(c.engine.child.stdin.frames.length, 0);
  if (confirm) t.tick(c.HOLD_WAIT);
  c.keyEvent(request('up', 'setInputEvent', {event: 'up'}));
  t.tick(c.HOLD_WAIT);
  assert.strictEqual(c.engine.child.stdin.frames.length, confirm ? 1 : 0);
});
console.log('ok   early socket close cannot turn an accidental tap into a voice search');

t = service(); c = t.context;
c.buttonMode = function () { return 'click'; };
c.keyEvent(request('click', 'setInputEvent', {event: 'down'}));
socketReply(t.starts[0]);
c.keyEvent(request('tap-up', 'setInputEvent', {event: 'up'}));
t.tick(c.TAP + 1);
c.keyEvent(request('duplicate-up', 'setInputEvent', {event: 'up'}));
assert.ok(c.current && c.current.state === 'listening');
assert.strictEqual(t.stops.length, 0);
t.sockets[0].emit('data', speech);
t.sockets[0].emit('close');
assert.strictEqual(c.engine.child.stdin.frames.length, 1);
console.log('ok   duplicate key-up cannot end click-to-talk early');

// The same low-level PCM reaches the recognizer with a held button.
// Only TinyASR has the second speech check in its native engine.
[true, false].forEach(function (tiny) {
  t = service(); c = t.context;
  c.engine.tinyasr = tiny;
  c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
  t.tick(c.HOLD_WAIT);
  socketReply(t.starts[0]);
  var quietVoice = Buffer.alloc(c.WINDOW * 4);
  for (var i = 0; i < quietVoice.length; i += 2) {
    quietVoice.writeInt16LE(Math.round(42 * Math.sin(Math.PI * i * 210 / 16000)), i);
  }
  t.sockets[0].emit('data', quietVoice.slice(0, 1003));
  t.sockets[0].emit('data', quietVoice.slice(1003));
  assert.strictEqual(c.current.detector.heardSpeech(), tiny);
  assert.ok(c.current.means.every(function (mean) { return mean < 30; }));
  c.keyEvent(request('up', 'setInputEvent', {event: 'up'}));
  assert.strictEqual(c.engine.child.stdin.frames.length, tiny ? 1 : 0);
});
console.log('ok   TinyASR hears low-level remote speech without changing the meter or other engines');

t = service(); c = t.context;
c.engine.tinyasr = true;
c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
t.tick(c.HOLD_WAIT);
socketReply(t.starts[0]);
t.sockets[0].emit('data', speech);
t.sockets[0].emit('data', Buffer.alloc(15 * c.WINDOW));
t.sockets[0].emit('close');
assert.strictEqual(c.engine.child.stdin.frames[0].readInt32LE(0), (speech.length + 15 * c.WINDOW) / 2);
c.decoded(null, 'first command');
c.keyEvent(request('repeat', 'setInputEvent', {event: 'down'}));
assert.strictEqual(c.current, null);
c.keyEvent(request('up', 'setInputEvent', {event: 'up'}));
stopReply(t.stops[0]);
c.keyEvent(request('down', 'setInputEvent', {event: 'down'}));
assert.ok(c.current);
console.log('ok   stream ending before button release keeps the complete held phrase');
console.log('ok   repeated key-down after the stream ends cannot start a second phrase until release');
