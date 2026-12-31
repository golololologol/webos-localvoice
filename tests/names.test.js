'use strict';
var assert = require('assert');
var fixture = require('./service-fixture');
var clean = fixture.service().context.cleanText;

[
  ['Егор Крит.', 'Егор Крид'],
  ['Найди «ЕГОР   КРИТ» интервью', 'Найди Егор Крид интервью'],
  ['Найди«Егор Крит»интервью', 'Найди Егор Крид интервью'],
  ['Егор Крит.Егор Крит—клипы', 'Егор Крид.Егор Крид—клипы'],
  ['Найди «Егор»«Крит»', 'Найди Егор Крид'],
  ['Найди“Westworld”трейлер', 'Найди Westworld трейлер'],
  ['песня Егора Крита', 'песня Егора Крида'],
  ['с Егором Критом', 'с Егором Кридом'],
  ['(Егор Крит) и Джонни Деп!', '(Егор Крид) и Джонни Депп'],
  ['Егор Крит, остров Крит', 'Егор Крид, остров Крит'],
  ['Том Крус и Брэд Пит', 'Том Круз и Брэд Питт'],
  ['Григорий Левс', 'Григорий Лепс'],
  ['фильм с Джонни Депом', 'фильм с Джонни Деппом'],
  ['Леонардо де Каприо и Вуди Аллин', 'Леонардо ДиКаприо и Вуди Аллен'],
  ['с Леонардо Декаприо', 'с Леонардо ДиКаприо'],
  ['Александр Рева', 'Александр Ревва'],
  ['Включи Bye Bye Bye.', 'Включи Bye Bye Bye'],
  ['Тора Тора Тора!', 'Тора Тора Тора'],
  ['settings settings settings settings settings', 'settings'],
  ['раз '.repeat(11), 'раз'],
  ['поиск видео поиск видео поиск видео поиск видео', 'поиск видео']
].forEach(function (pair) {
  assert.strictEqual(clean(pair[0]), pair[1], pair[0]);
  assert.strictEqual(clean(pair[1]), pair[1], 'idempotent: ' + pair[1]);
});
console.log('ok   full names use contextual spellings and short repeated titles survive');

[
  'Крит', 'остров Крит', 'Перелёт на Крит', 'Егор, Крит или Кипр',
  'Егор Крылов', 'Егор Климов', 'Игорь Крит', 'Егор критик', 'Егор кредит',
  'Егор критика', 'Егор Критов', 'Егор Крит-Иванов', 'Егор Крит2', 'Егор Критabc',
  '@Егор Крит', 'Егором Кридом', 'Бред Петрова', 'Крит и Санторин',
  'Деп', 'Вуди', 'Том', 'Смотри Creed 2', 'найди A+B & 100% #1', '映画を探して'
].forEach(function (s) { assert.strictEqual(clean(s), s); });
console.log('ok   unrelated names, places, partial words and mixed-script searches stay intact');

// Feed the same mishearing through the live engine protocol and both
// request paths. Verify that only the final text reaches the destination.
[false, true].forEach(function (appMic) {
  var t = fixture.service(true, true), c = t.context, searches = [];
  c.fs.existsSync = function (file) { return file === c.CAPTIONS || file === c.HIDRAW_SERVICE; };
  c.bus = function (uri, params, done) {
    if (uri.endsWith('/getForegroundAppInfo')) return done({appId: 'io.github.foxi69.foxtended'});
    if (params.id !== c.CARD_APP) searches.push(params.params.target);
    done({returnValue: true});
  };
  c.engine.child = null;
  c.engine.ready = false;
  c.startEngine();
  c.engine.tinyasr = true;
  c.engine.child.stdout.emit('data', 'READY\n');
  var request = appMic ? fixture.request('app') : fixture.request('press', 'setInputEvent', {event: 'down'});
  c.request(request, t.handle);
  t.tick(c.HOLD_WAIT);
  fixture.socketReply(t.starts[0]);
  var id = c.current.id;
  var card = fixture.request('card', 'getVoiceUiEvents',
    {subscribe: true, captions: true, captionSession: c.current.captionSession}, c.CARD_APP);
  c.request(card, t.handle);
  var pcm = Buffer.alloc(c.WINDOW * 4);
  for (var i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(i % 80 < 40 ? 600 : -600, i);
  t.sockets[0].emit('data', pcm);
  c.engine.child.stdout.emit('data', 'PARTIAL ' + id + ' Егор Крит\n');
  t.sockets[0].emit('data', pcm.slice(0, c.WINDOW));
  c.engine.child.stdout.emit('data', 'PARTIAL ' + id + ' Егор Крит интервью\n');
  assert.strictEqual(card.events[card.events.length - 1].caption, 'Егор Крид');
  assert.strictEqual(searches.length, 0);
  if (appMic) t.sockets[0].emit('close');
  else c.request(fixture.request('release', 'setInputEvent', {event: 'up'}), t.handle);
  c.engine.child.stdout.emit('data', 'TEXT Егор Крит.\n');
  var final = card.events[card.events.length - 1];
  assert.strictEqual(final.final, true);
  assert.strictEqual(final.caption, 'Егор Крид');
  var results = request.events.filter(function (e) { return e.event === 'sttResult'; });
  if (appMic) {
    assert.strictEqual(searches.length, 0);
    assert.deepStrictEqual(results.map(function (e) { return e.text[0]; }), ['Егор Крид']);
  } else {
    assert.strictEqual(results.length, 0);
    assert.strictEqual(searches.length, 1);
    assert.strictEqual(new URLSearchParams(searches[0].split('#/search?')[1]).get('vq'), 'Егор Крид');
  }
  c.captions.clear();
});
console.log('ok   live captions, final text, app mic and remote search share the same spelling');
