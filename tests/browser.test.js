// Browser dictation uses the keyboard service even after Back hides the keyboard.
'use strict';
var assert = require('assert');
var fixture = require('./service-fixture');
var phrase = 'Следующий эпизод';

function browser() {
  var t = fixture.service(true, true), c = t.context;
  var keys = [], cards = [];
  t.foreground = c.BROWSER;
  c.bus = function (uri, params, done) {
    if (uri.endsWith('/getForegroundAppInfo')) return done({appId: t.foreground});
    assert.strictEqual(params.id, c.CARD_APP);
    cards.push(params.params.card);
    done({returnValue: !t.noCard});
  };
  c.ime = function (method, body, done) {
    keys.push(method);
    if (method === 'insertText') {
      assert.strictEqual(body.text, phrase);
      assert.strictEqual(body.replace, false);
      done(true);
    }
  };
  c.watchField();
  t.message = function (widget, changed) {
    var msg = JSON.stringify({currentWidget: widget, focusChanged: changed !== false}, null, 4);
    c.watcher.stdout.emit('data', msg.slice(0, 25));
    c.watcher.stdout.emit('data', msg.slice(25) + '\n');
  };
  t.focus = function () { t.message({focus: true, contentType: 'text', hiddenText: false}); };
  t.say = function (delayConfirmation) {
    var s = {id: ++c.count, plain: c.field};
    c.rememberTarget(s);
    c.deliver(s, phrase);
    if (!s.plain) {
      var prompt = cards[cards.length - 1];
      assert.ok(prompt.selectUntil);
      assert.ok(!JSON.stringify(prompt).includes(phrase));
      t.watch = t.starts[t.starts.length - 1];
      if (!delayConfirmation) t.watch.reply({appId: c.BROWSER, subscribed: true, returnValue: true});
    }
  };
  t.keys = keys;
  return t;
}

var t = browser(), c = t.context;
t.say();
assert.deepStrictEqual(t.keys, []);
t.tick(2500);
t.focus();
t.message({focus: true, contentType: 'text', hiddenText: false, cursorPosition: 16}, false);
t.tick(c.ENTER_WAIT);
assert.deepStrictEqual(t.keys, ['insertText', 'sendEnterKey']);
assert.ok(t.watch.cancelled);
assert.strictEqual(c.selection, null);
t.focus();
t.tick(c.ENTER_WAIT);
assert.strictEqual(t.keys.length, 2);
console.log('ok   speak then click submits once, keeps text out of launch params and releases the subscription');

[true, false].forEach(function (same) {
  var t = browser();
  t.say(true);
  t.focus();
  if (!same) t.focus();
  assert.deepStrictEqual(t.keys, []);
  t.watch.reply({appId: t.context.BROWSER, subscribed: true, returnValue: true});
  t.tick(200);
  assert.deepStrictEqual(t.keys, same ? ['insertText', 'sendEnterKey'] : []);
});
console.log('ok   an early click waits for foreground confirmation and cannot follow a second field');

t = browser();
t.focus();
t.say();
t.focus();
t.tick(200);
assert.deepStrictEqual(t.keys, ['insertText']);
console.log('ok   an ordinary focused field accepts speech and a second focused widget cancels Enter');

t = browser();
t.focus();
t.say();
t.context.watcher.stdout.emit('data', '\n');
t.message({focus: true, hiddenText: false, contentType: 'text'}, false);
t.tick(200);
assert.deepStrictEqual(t.keys, ['insertText', 'sendEnterKey']);
console.log('ok   a newline arriving on its own cannot detach the current text field');

[
  function (t) { t.tick(t.context.SELECT_WAIT); },
  function (t) { t.watch.reply({appId: 'other.app'}); t.watch.reply({appId: t.context.BROWSER}); },
  function (t) { t.foreground = 'other.app'; },
  function (t) { t.message({focus: true, hiddenText: true, contentType: 'text'}); },
  function (t) { t.message({focus: true, hiddenText: false, contentType: 'password'}); },
  function (t) { t.message({focus: true, hiddenText: false, contentType: 'url'}); },
  function (t) { t.message({focus: true}); },
  function (t) { t.watch.reply({returnValue: false}); },
  function (t) { t.watch.reply({appId: t.context.BROWSER, subscribed: false}); },
  function (t) { t.context.watcher.emit('close'); t.context.watchField(); }
].forEach(function (interrupt) {
  var b = browser();
  b.say();
  interrupt(b);
  b.focus();
  b.tick(300);
  assert.deepStrictEqual(b.keys, []);
  assert.strictEqual(b.context.selection, null);
});
console.log('ok   expiry, app changes, private or unknown fields and service failures discard queued text');

t = browser();
t.noCard = true;
t.say();
t.focus();
assert.deepStrictEqual(t.keys, []);
assert.strictEqual(t.context.selection, null);
console.log('ok   a failed prompt launch leaves no invisible pending search');

['hold', 'click'].forEach(function (mode) {
  var t = browser(), c = t.context;
  t.say();
  var card = fixture.request('meter', 'getVoiceUiEvents', {subscribe: true}, c.CARD_APP);
  c.watchMeter(card, t.handle);
  assert.strictEqual(card.events[0].selectUntil, c.selection.until);
  c.buttonDown(mode);
  t.tick(100);
  c.buttonUp(mode);
  assert.strictEqual(card.events[1].selectUntil, 0);
  t.focus();
  t.tick(400);
  assert.deepStrictEqual(t.keys, []);
  assert.strictEqual(t.starts.length, 1);
  assert.strictEqual(c.current, null);
  t = browser(); c = t.context;
  t.say();
  c.buttonDown(mode);
  t.tick(c.HOLD_WAIT);
  assert.strictEqual(c.selection, null);
  assert.ok(c.current);
  assert.strictEqual(t.starts.length, 2);
});
console.log('ok   tapping the mic dismisses the prompt without recording, holding starts a new phrase');

t = browser(); c = t.context;
t.message({focus: true, hiddenText: true});
c.start(null);
assert.strictEqual(t.starts.length, 0);
c.engine.model = 'active';
t.modelCatalog.voiceLanguages = function (id, tags) {
  assert.strictEqual(id, 'active');
  assert.strictEqual(tags[0], 'ru-RU');
  return {'ru-RU': 'ru-RU'};
};
var languages = fixture.request('lang', 'getSupportedLanguages', {languageCodes: ['ru-RU'], subscribe: true});
c.request(languages, t.handle);
assert.deepStrictEqual(languages.events[0].voiceLanguages, {'ru-RU': 'ru-RU'});
console.log('ok   passwords never open remote dictation and the keyboard sees the active model languages');
