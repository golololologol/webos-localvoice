// Test endpoint discovery at the Luna boundary, including late responses.
'use strict';
var assert = require('assert'), f = require('./service-fixture');
var normal = 'luna://com.webos.service.voiceinput/';
var hid = 'luna://com.webos.service.voiceinput.hidraw/';
function ask(t, id) { t.context.request(f.request(id), t.handle); }
function audio(t, i) {
  var path = '/var/voiceinput/voiceinput_remote2.soc';
  t.starts[i].reply({returnValue: true, socketPath: path});
  var sock = t.sockets[t.sockets.length - 1];
  assert.strictEqual(sock.path, path);
  sock.emit('data', Buffer.alloc(40));
}
var t = f.service(), c = t.context;
c.singleBus = true;
ask(t, 'direct');
assert.strictEqual(t.starts[0].uri, hid + 'startStreaming');
audio(t, 0);
assert.strictEqual(c.current.bytes, 40);
c.close(c.current, 'done');
assert.strictEqual(t.stops[0].uri, hid + 'stopStreaming');
f.stopReply(t.stops[0]);
ask(t, 'again');
assert.strictEqual(t.starts[1].uri, hid + 'startStreaming');
console.log('ok   single-bus HID capture can receive the first packet without a probing delay');

t = f.service(); c = t.context;
ask(t, 'silent');
assert.strictEqual(t.starts[0].uri, normal + 'startStreaming');
t.tick(c.STREAM_WAIT);
assert.strictEqual(t.stops[0].uri, normal + 'stopStreaming');
assert.ok(t.starts[0].cancelled);
assert.strictEqual(t.starts.length, 1);
f.stopReply(t.stops[0]);
assert.strictEqual(t.starts[1].uri, hid + 'startStreaming');
f.socketReply(t.starts[0]);
assert.strictEqual(t.sockets.length, 0);
audio(t, 1);
c.close(c.current, 'done');
assert.strictEqual(t.stops[1].uri, hid + 'stopStreaming');
f.stopReply(t.stops[1]);
ask(t, 'repeat');
assert.strictEqual(t.starts[2].uri, hid + 'startStreaming');
t.tick(c.STREAM_WAIT + c.STREAM_STOP_WAIT);
assert.strictEqual(t.starts[3].uri, normal + 'startStreaming');
audio(t, 3);
c.close(c.current, 'done');
assert.strictEqual(t.stops[3].uri, normal + 'stopStreaming');
console.log('ok   an unresponsive microphone switches service, remembers working audio and recovers both ways');

t = f.service(false); c = t.context;
ask(t, 'legacy');
t.tick(c.STREAM_WAIT + c.STREAM_STOP_WAIT);
assert.strictEqual(t.starts[1].uri, normal + 'startStreaming');
t.tick(c.STREAM_WAIT + c.STREAM_STOP_WAIT);
assert.strictEqual(c.current, null);
assert.strictEqual(t.starts.length, 2);
assert.strictEqual(t.probes.length, 0);
console.log('ok   a TV without HID capture keeps the legacy retry and timeout');

t = f.service(); c = t.context;
ask(t, 'stale');
f.socketReply(t.starts[0]);
t.tick(c.AUDIO_WAIT);
f.stopReply(t.stops[0]);
assert.strictEqual(t.starts[1].uri, hid + 'startStreaming');
f.socketReply(t.starts[1]);
c.close(c.current, 'cancel');
f.stopReply(t.stops[1]);
ask(t, 'next');
assert.strictEqual(t.starts[2].uri, normal + 'startStreaming');
console.log('ok   a socket without audio never teaches a preferred microphone');

t = f.service(); c = t.context;
c.singleBus = true;
ask(t, 'cancel');
t.tick(c.PROBE_WAIT);
c.close(c.current, 'cancel');
f.stopReply(t.stops[0]);
t.tick(6000);
assert.strictEqual(t.starts.length, 1);
console.log('ok   releasing during a pending switch cancels the next open');

t = f.service(); c = t.context;
ask(t, 'sleep');
var asleep = {returnValue: false, errorCode: 10000};
t.starts[0].reply(asleep);
t.tick(100);
t.starts[1].reply(asleep);
t.tick(100);
assert.strictEqual(t.probes.length, 1);
assert.strictEqual(t.probes[0].uri, hid + 'getDevices');
assert.strictEqual(t.starts[2].uri, normal + 'startStreaming');
assert.strictEqual(t.stops.length, 0);
audio(t, 2);
console.log('ok   a missing remote wakes its helper at most once without racing a second stream');

t = f.service(); c = t.context;
c.singleBus = true;
ask(t, 'privacy');
t.tick(c.PROBE_WAIT);
c.blocked = function () { return true; };
f.stopReply(t.stops[0]);
assert.strictEqual(c.current, null);
assert.strictEqual(t.starts.length, 1);
assert.strictEqual(t.probes.length, 0);
console.log('ok   a new privacy block prevents the pending microphone switch');

['/usr/bin/voiceinput', '/usr/sbin/voiceinput_hidraw',
  '/lifesgoodwithoutspying.services/com.webos.service.voiceinput.service',
  '/lifesgoodwithoutspying.services/com.webos.service.voiceinput.hidraw.service'].forEach(function (mount) {
  var t = f.service(), c = t.context;
  var read = c.fs.readFileSync;
  c.fs.readFileSync = function (path) {
    if (path === '/proc/self/mountinfo') return '9 1 0:1 ' + mount + ' /foo rw - tmpfs tmpfs rw';
    return read(path);
  };
  ask(t, 'blocked');
  assert.strictEqual(c.current, null);
  assert.strictEqual(t.starts.length + t.probes.length, 0);
});
console.log('ok   microphone executable and service overrides are honoured before dispatch');

// Acknowledgements are not microphone sockets, but they do tell us to let
// the normal service finish starting up, even on a single-bus system.
t = f.service(); c = t.context;
c.singleBus = true;
ask(t, 'slow');
t.starts[0].reply({returnValue: true, subscribed: true});
t.tick(c.STREAM_WAIT - 1);
assert.strictEqual(t.stops.length, 0);
audio(t, 0);
t.tick(c.STREAM_WAIT);
assert.strictEqual(t.starts.length, 1);
assert.strictEqual(t.stops.length, 0);
assert.strictEqual(t.probes.length, 0);
console.log('ok   a slow but responding service keeps the full startup window');

t = f.service(); c = t.context;
c.singleBus = true;
ask(t, 'other');
t.tick(c.PROBE_WAIT + c.STREAM_STOP_WAIT);
assert.strictEqual(t.starts[1].uri, normal + 'startStreaming');
audio(t, 1);
c.close(c.current, 'released');
f.stopReply(t.stops[1]);
ask(t, 'again');
assert.strictEqual(t.starts[2].uri, normal + 'startStreaming');
console.log('ok   single-bus TVs can learn to use the standard service when HID stays silent');

t = f.service(); c = t.context;
c.handles.push({});
ask(t, 'dual');
t.tick(c.STREAM_WAIT - 1);
assert.strictEqual(t.stops.length, 0);
audio(t, 0);
assert.strictEqual(t.starts[0].uri, normal + 'startStreaming');
assert.strictEqual(t.probes.length, 0);
console.log('ok   legacy bus with a split microphone retains its original start path');

t = f.service(); c = t.context;
ask(t, 'missing');
t.starts[0].reply({returnValue: false, errorText: 'Unknown method'});
f.stopReply(t.stops[0]);
assert.strictEqual(t.starts[1].uri, hid + 'startStreaming');
audio(t, 1);
assert.strictEqual(c.current.bytes, 40);
console.log('ok   a missing method tries the installed alternate service');

t = f.service(); c = t.context;
t.handle.subscribe = function () { throw new Error('Access denied'); };
ask(t, 'denied');
assert.strictEqual(c.current, null);
assert.strictEqual(t.probes.length + t.stops.length, 0);
console.log('ok   a denied request never probes the alternate service');

t = f.service(); c = t.context;
c.singleBus = true;
ask(t, 'refused');
t.starts[0].reply({returnValue: false, errorCode: -1, errorText: 'Cannot open stream'});
f.stopReply(t.stops[0]);
assert.strictEqual(t.starts[1].uri, normal + 'startStreaming');
audio(t, 1);
console.log('ok   a HID helper that cannot stream leaves capture to the normal service');

t = f.service(); c = t.context;
c.singleBus = true;
ask(t, 'denied-response');
t.starts[0].reply({returnValue: false, errorText: 'Access denied'});
t.tick(c.STREAM_WAIT + c.STREAM_STOP_WAIT);
assert.strictEqual(c.current, null);
assert.strictEqual(t.starts.length, 1);
console.log('ok   a permission error ends capture without switching microphones');
