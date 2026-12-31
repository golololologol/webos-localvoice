// Verify both voice entry points with the same app open and a floating card above it.
'use strict';
var assert = require('assert');
var fixture = require('./service-fixture');
var youtube = require('../app/service/youtube');
var fox = 'io.github.foxi69.foxtended';
var phrase = 'Найди A+B & 100% #1';
var t = fixture.service(true, true), c = t.context;
assert.strictEqual(c.cleanText('Найди «Breaking Bad» и “The Bear”.'), 'Найди Breaking Bad и The Bear');
assert.strictEqual(c.cleanText(' "Dark"  и ' + "'Lost'"), 'Dark и Lost');
assert.strictEqual(c.cleanText('„Тест“ ›UI‹ 『映画』'), 'Тест UI 映画');
assert.strictEqual(c.cleanText('""'), '');
assert.strictEqual(c.cleanText(phrase), phrase);
console.log('ok   quotes are stripped before search, Web Speech, text entry and caption display');
var toasts = [], launches = [], keys = [], foreground = fox;

c.fs.existsSync = function (file) { return file === c.TOASTS; };
c.cp.execFile = function (file, args, options, done) {
  assert.strictEqual(file, 'luna-send');
  var message = JSON.parse(args[args.length - 1]).message;
  assert.ok(message && message.indexOf(phrase) < 0);
  toasts.push(message);
  done(null, '{"returnValue":true}');
};
c.bus = function (uri, params, done) {
  if (uri.endsWith('/getForegroundAppInfo')) return done({appId: foreground});
  assert.ok(uri.endsWith('/launch'));
  if (params.id !== c.CARD_APP) launches.push(params);
  done({returnValue: true});
};
c.ime = function (method, body, done) {
  keys.push(method);
  if (done) done(true);
};

function session(plain) {
  var s = {id: ++c.count, plain: plain};
  c.rememberTarget(s);
  return s;
}
var options = {subscribe: true, results: true};
var page = fixture.request('test-page', 'getVoiceUiEvents', options, c.APP_ID);
var stranger = fixture.request('meter', 'getVoiceUiEvents', options, 'another.app');
c.request(page, t.handle);
c.request(stranger, t.handle);
assert.strictEqual(page.events[0].results, true);
assert.strictEqual(stranger.events[0].results, undefined);
assert.strictEqual(c.showTestResult(phrase), true);
assert.strictEqual(page.events[1].result, phrase);
assert.strictEqual(stranger.events.length, 1);
c.subscriptionCancelled(page, t.handle);
assert.strictEqual(c.showTestResult(phrase), false);
assert.strictEqual(page.events.length, 2);
console.log('ok   only Local Voice receives Try it results, with file fallback on disconnect');
var speech = session(false);
c.appResult(speech);
assert.deepStrictEqual(toasts, ['Searching YouTube']);
assert.strictEqual(launches.length, 0);
var remote = session(false);
foreground = c.CARD_APP;
c.deliver(remote, phrase);
assert.strictEqual(launches.length, 1);
assert.strictEqual(launches[0].id, fox);
var route = launches[0].params.target;
assert.ok(route.indexOf('env_enableWebSpeech=1') > 0);
assert.strictEqual(new URLSearchParams(route.split('#/search?')[1]).get('vq'), phrase);
assert.strictEqual(toasts[1], 'Searching YouTube');
assert.strictEqual(youtube.search(youtube.STOCK, phrase, {title: 'YouTube AdFree'}).target, route);
assert.strictEqual(youtube.search(youtube.STOCK, phrase).contentTarget, 'launch=voice&vq=' + encodeURIComponent(phrase));
console.log('ok   YouTube app mic returns once and the remote opens an encoded search in the right app');

foreground = 'example.editor';
c.deliver(remote, phrase);
assert.strictEqual(launches.length, 1);
assert.strictEqual(toasts.pop(), 'Voice input lost focus');
c.field = true;
c.deliver(session(true), phrase);
c.focusGeneration++;
t.tick(c.ENTER_WAIT);
assert.deepStrictEqual(keys, ['insertText']);
c.deliver(session(true), phrase);
t.tick(c.ENTER_WAIT);
assert.deepStrictEqual(keys, ['insertText', 'insertText', 'sendEnterKey']);
c.deliver(session(true), phrase);
foreground = 'example.other';
t.tick(c.ENTER_WAIT);
assert.deepStrictEqual(keys, ['insertText', 'insertText', 'sendEnterKey', 'insertText']);
foreground = fox;
var oldField = session(true);
c.focusGeneration++;
c.deliver(oldField, phrase);
assert.strictEqual(launches.length, 1);
assert.strictEqual(toasts.pop(), 'The text box lost focus');
console.log('ok   a focus change prevents stale text and delayed Enter');

// The foreground check made when listening starts can arrive after the
// recognition itself. Wait for it before resolving the result destination.
t = fixture.service(true, true); c = t.context;
var foregroundCalls = [], routes = [];
c.bus = function (uri, params, done) {
  if (uri.endsWith('/getForegroundAppInfo')) return foregroundCalls.push(done);
  if (params.id !== c.CARD_APP) routes.push(params);
  done({returnValue: true});
};
var pending = {id: ++c.count, plain: false};
c.rememberTarget(pending);
c.deliver(pending, phrase);
pending.closed = true;
pending.state = 'done';
assert.strictEqual(foregroundCalls.length, 1);
foregroundCalls.shift()({appId: fox});
assert.strictEqual(foregroundCalls.length, 1);
foregroundCalls.shift()({appId: 'example.editor'});
assert.deepStrictEqual(routes, []);
var unresolved = {id: ++c.count, plain: false};
c.rememberTarget(unresolved);
foregroundCalls.shift()({returnValue: false});
c.deliver(unresolved, phrase);
if (foregroundCalls.length) foregroundCalls.shift()({appId: fox});
assert.deepStrictEqual(routes, []);
console.log('ok   slow or failed foreground checks cannot route a phrase into another app');

// Two successive commands can both see the floating result card. Hiding
// it briefly lets us confirm whether the app beneath it has actually changed.
var repeat = {id: ++c.count, plain: false};
c.rememberTarget(repeat);
foregroundCalls.shift()({appId: c.CARD_APP});
c.deliver(repeat, phrase);
foregroundCalls.shift()({appId: c.CARD_APP});
t.tick(c.CARD_CLOSE_WAIT);
foregroundCalls.shift()({appId: fox});
assert.strictEqual(routes.length, 1);
var moved = {id: ++c.count, plain: false};
c.rememberTarget(moved);
foregroundCalls.shift()({appId: c.CARD_APP});
c.deliver(moved, phrase);
foregroundCalls.shift()({appId: c.CARD_APP});
t.tick(c.CARD_CLOSE_WAIT);
foregroundCalls.shift()({appId: 'example.other'});
assert.strictEqual(routes.length, 1);
console.log('ok   repeated card foreground replies are retried against the underlying app');

// Two keyboard changes may arrive together in one stdout chunk. They must
// invalidate a queued insert even when focus is true again by the end.
c.watchField();
c.watcher.stdout.emit('data', '{"focus":tr');
assert.strictEqual(c.field, false);
c.watcher.stdout.emit('data', 'ue}');
assert.strictEqual(c.field, true);
var generation = c.focusGeneration;
c.watcher.stdout.emit('data', '{"focus":false}\n{"focus":true}');
assert.strictEqual(c.focusGeneration, generation + 2);
assert.strictEqual(c.field, true);
console.log('ok   fragmented and batched keyboard focus events preserve every transition');

toasts.length = 0;
c.appResult({quiet: true});
c.status({quiet: true}, 'error', 'Nothing heard');
c.fs.existsSync = function () { return false; };
c.appResult(speech);
c.status({plain: true}, 'error', 'Nothing heard');
assert.deepStrictEqual(toasts, []);
console.log('ok   quiet calibration and disabled notifications suppress toasts');
