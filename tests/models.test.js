// Run with: node tests/models.test.js
// Tests app/service/models.js against a temporary folder. Downloads are tried on the TV.
'use strict';
var assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
var cp = require('child_process'), zlib = require('zlib'), crypto = require('crypto');

var T = fs.mkdtempSync(path.join(os.tmpdir(), 'lvmodels')).split(path.sep).join('/');
process.env.LV_MODELS = T + '/store';
process.env.LV_RUN = T + '/run';
process.env.LV_CHOSEN = T + '/chosen';
fs.mkdirSync(T + '/store');
fs.mkdirSync(T + '/run');
var models = require('../app/service/models');

function install(id) {
  fs.mkdirSync(T + '/store/models', {recursive: true});
  fs.mkdirSync(T + '/store/models/' + id, {recursive: true});
  files(id).forEach(function (f) { fs.writeFileSync(T + '/store/models/' + id + '/' + f, 'x'); });
}
function files(id) { return models.find(id).files; }
var TINY = 'moonshine-tiny-en', BASE = 'moonshine-base-en';

var tests = {
  'every listed model is pinned to a known source and checksum': function () {
    models.LIST.forEach(function (m) {
      assert.ok(/^[0-9a-f]{64}$/.test(m.sha256), m.id);
      if (m.engine === 'phonon') {
        assert.ok(/^https:\/\/huggingface\.co\/eschmidbauer\/phonon-2\.5-c\/resolve\/[0-9a-f]{40}\/phonon-2\.5-c-weights-v1\.tar\.gz$/.test(m.url), m.id);
      } else if (m.engine === 'tinyasr') {
        assert.ok(/^https:\/\/huggingface\.co\/TelegramMessenger\/TinyASR\/resolve\/[0-9a-f]{40}\/models\/[a-z-]+\.tzf\.gz$/.test(m.url), m.id);
        assert.ok(m.url.endsWith('/' + m.id.slice('tinyasr-'.length) + '.tzf.gz'), m.id);
        assert.deepStrictEqual(m.files, ['model.tzf']);
        assert.ok(m.unpackedBytes > 0);
        assert.strictEqual(m.diskMB, Math.ceil(m.unpackedBytes / 1048576));
      } else {
        assert.ok(m.url.indexOf('https://github.com/k2-fsa/') === 0, m.id);
        assert.ok(m.url.indexOf(m.folder.replace(/^\.\//, '')) > 0, m.id);
      }
      if (m.engine !== 'tinyasr') assert.ok(m.files.indexOf('tokens.txt') >= 0, m.id);
    });
  },
  'the model catalog includes the supported languages': function () {
    var languages = models.find('phonon-2.5').languages;
    assert.strictEqual(new Set(languages).size, 25);
    ['en', 'ru', 'uk'].forEach(function (code) { assert.ok(languages.indexOf(code) >= 0); });
    var packs = models.LIST.filter(function (m) { return m.engine === 'tinyasr'; });
    assert.strictEqual(packs.length, 38);
    assert.strictEqual(new Set(packs.map(function (m) { return m.id; })).size, 38);
    assert.deepStrictEqual(models.find('tinyasr-en-ru-uk').languages, ['en', 'ru', 'uk']);
    assert.deepStrictEqual(models.find('tinyasr-nl-sv-no-da-is-af').languages, ['nl', 'sv', 'nb', 'nn', 'da', 'is', 'af']);
    models.status().models.forEach(function (m) { assert.deepStrictEqual(m.languages, ['en']); });
  },
  'a model missing a file is not installed': function () {
    install('parakeet-tdt-110m-en');
    fs.unlinkSync(T + '/store/models/parakeet-tdt-110m-en/joiner.int8.onnx');
    assert.strictEqual(models.status().models.filter(function (m) { return m.id === 'parakeet-tdt-110m-en'; })[0].installed, false);
    var file = T + '/store/models/parakeet-tdt-110m-en/joiner.int8.onnx';
    fs.writeFileSync(file, '');
    assert.strictEqual(models.installed('parakeet-tdt-110m-en'), false);
    fs.unlinkSync(file);
    fs.mkdirSync(file);
    assert.strictEqual(models.installed('parakeet-tdt-110m-en'), false);
    fs.rmSync(T + '/store/models/parakeet-tdt-110m-en', {recursive: true});
  },
  'TinyASR remembers enabled languages per installed pack and always keeps one': function () {
    var id = 'tinyasr-en-ru-uk', other = 'tinyasr-en-fa';
    function set(code, mode) {
      return JSON.parse(cp.execFileSync(process.execPath, [require.resolve('../app/service/models'),
        'language', id, code, mode], {encoding: 'utf8'}));
    }
    assert.ok(set('uk', 'off').error);
    [id, other].forEach(function (name) {
      install(name);
      fs.truncateSync(T + '/store/models/' + name + '/model.tzf', models.find(name).unpackedBytes);
    });
    assert.deepStrictEqual(set('uk', 'off').disabledLanguages, ['uk']);
    var supported = models.voiceLanguages(id, ['ru-RU', 'uk-UA', 'en_GB', 'fr-FR', null, '__proto__']);
    assert.deepStrictEqual(Object.assign({}, supported), {
      'ru-RU': 'ru-RU', 'uk-UA': 'notSupported', 'en_GB': 'en-GB', 'fr-FR': 'notSupported'
    });
    assert.strictEqual(models.voiceLanguages('phonon-2.5', ['uk-UA'])['uk-UA'], 'uk-UA');
    assert.strictEqual(models.voiceLanguages(BASE, ['en-US'])['en-US'], 'en-US');
    assert.deepStrictEqual(Object.keys(models.voiceLanguages(id, {})), []);
    assert.deepStrictEqual(set('uk', 'off').disabledLanguages, ['uk']);
    assert.ok(models.language(other, 'en', 'off').ok);
    assert.ok(set('../other', 'off').error);
    assert.ok(set('ru', 'bogus').error);
    assert.ok(models.language('phonon-2.5', 'uk', 'off').error);
    assert.ok(models.language('../other', 'uk', 'off').error);
    assert.ok(set('en', 'off').ok);
    assert.ok(set('ru', 'off').error);
    assert.deepStrictEqual(set('en', 'on').disabledLanguages, ['uk']);
    assert.strictEqual(fs.readFileSync(T + '/store/models/' + id + '/disabled-languages', 'utf8').trim(), 'uk');
    assert.ok(set('uk', 'on').ok);
    assert.ok(models.language(other, 'fa', 'off').error);
    models.del(id);
    models.del(other);
    assert.ok(!fs.existsSync(T + '/store/models/' + id + '/disabled-languages'));
  },
  'only listed models can be fetched': function () {
    assert.ok(models.get('../evil').error);
    assert.ok(models.get('https://example.com/model.tar.bz2').error);
  },
  'a model that is not on the TV cannot be chosen': function () {
    assert.ok(models.use(BASE).error);
    assert.ok(models.use('../../etc').error);
  },
  'the optional model needs a runnable engine': function () {
    var id = 'phonon-2.5';
    install(id);
    assert.ok(models.use(id).error);
    assert.strictEqual(models.status().models.some(function (m) { return m.id === id; }), false);
    models.del(id);
  },
  'an incomplete TinyASR pack is not installed': function () {
    var id = 'tinyasr-en-ru-uk', model = models.find(id);
    install(id);
    assert.strictEqual(models.installed(id), false);
    fs.truncateSync(T + '/store/models/' + id + '/model.tzf', model.unpackedBytes);
    assert.strictEqual(models.installed(id), true);
    assert.strictEqual(models.installed('tinyasr-en-es-it-pt'), false);
    assert.ok(models.use(id).error);
    models.del(id);
  },
  'TinyASR downloads, checks, unpacks and switches individual packs': function () {
    var app = T + '/app', bin = T + '/bin', script = app + '/service/models.js';
    fs.mkdirSync(app + '/runtime/bin', {recursive: true});
    fs.mkdirSync(app + '/service');
    fs.mkdirSync(bin);
    fs.copyFileSync(require.resolve('../app/service/models'), script);
    fs.writeFileSync(app + '/runtime/bin/lvengine-tinyasr', '#!/bin/sh\nexit 0\n', {mode: 0o755});
    var raw = Buffer.from('tiny test model');
    var archive = zlib.gzipSync(raw);
    var archivePath = T + '/fixture.gz';
    fs.writeFileSync(archivePath, archive);
    fs.writeFileSync(bin + '/curl', '#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done\ncp "$LV_TEST_ARCHIVE" "$2"\n', {mode: 0o755});
    var first = 'tinyasr-en-ru-uk', second = 'tinyasr-fr-de', bad = 'tinyasr-be';
    var packs = [first, second, bad].map(function (id) {
      var m = Object.assign({}, models.find(id), {bytes: archive.length, diskMB: 1, unpackedBytes: raw.length});
      if (id !== bad) m.sha256 = crypto.createHash('sha256').update(archive).digest('hex');
      return m;
    });
    fs.writeFileSync(app + '/models.json', JSON.stringify(packs));
    var env = Object.assign({}, process.env, {PATH: bin + ':' + process.env.PATH, LV_TEST_ARCHIVE: archivePath});
    function run(command, id) {
      return JSON.parse(cp.execFileSync(process.execPath, [script, command].concat(id || []), {env: env, encoding: 'utf8'}));
    }
    function download(id) {
      assert.ok(run('get', id).ok);
      for (var attempt = 0; attempt < 50; attempt++) {
        var s = run('status');
        if (s.job && ['done', 'failed', 'cancelled'].indexOf(s.job.state) >= 0) return s;
        cp.execFileSync('sleep', ['0.1']);
      }
      assert.fail('Download did not finish');
    }
    var s = download(first);
    assert.strictEqual(s.job.state, 'done');
    assert.strictEqual(s.chosen, first);
    assert.deepStrictEqual(fs.readFileSync(T + '/store/models/' + first + '/model.tzf'), raw);
    s = download(second);
    assert.strictEqual(s.job.state, 'done');
    assert.strictEqual(s.chosen, first);
    assert.strictEqual(s.models.filter(function (m) { return m.installed; }).length, 2);
    assert.ok(run('use', second).ok);
    assert.strictEqual(run('status').chosen, second);
    // The chosen pack may have failed to load, leaving another pack running.
    // Deleting that fallback must restart the service even with a different choice.
    require('./service-fixture').expectModelReload(app, T + '/run', first, function () {
      assert.ok(run('delete', first).ok);
    });
    assert.strictEqual(run('status').chosen, second);
    s = download(bad);
    assert.strictEqual(s.job.state, 'failed');
    assert.ok(/checksum/.test(s.job.error));
    assert.ok(!fs.existsSync(T + '/store/models/' + bad));
    assert.ok(run('delete', second).ok);
    assert.strictEqual(run('status').chosen, '');
    fs.writeFileSync(bin + '/curl', '#!/bin/sh\nexec sleep 30\n', {mode: 0o755});
    assert.ok(run('get', first).ok);
    assert.ok(run('get', second).error);
    assert.ok(run('cancel').ok);
    for (var attempt = 0; attempt < 50; attempt++) {
      s = run('status');
      if (s.job.state === 'cancelled') break;
      cp.execFileSync('sleep', ['0.1']);
    }
    assert.strictEqual(s.job.state, 'cancelled');
    assert.ok(!fs.existsSync(T + '/store/models/' + first));
  },
  'an unrelated process with a stale worker PID cannot keep a download active': function () {
    var file = T + '/run/model-job';
    var id = 'tinyasr-en-ru-uk';
    fs.writeFileSync(file, JSON.stringify({id: id, state: 'downloading', pid: process.pid}));
    assert.strictEqual(models.status().job.state, 'failed');
    fs.writeFileSync(file + '.cancel', process.pid + ' ' + id);
    assert.strictEqual(models.status().job.state, 'cancelled');
    fs.unlinkSync(file);
    fs.unlinkSync(file + '.cancel');
  },
  'space needed covers the archive and the unpacked model': function () {
    var m = models.find(TINY);
    assert.ok(models.needMB(m) >= m.bytes / 1048576 + m.diskMB);
  },
  'errors say what went wrong': function () {
    assert.ok(/404/.test(models.curlError(22, 'curl: (22) The requested URL returned error: 404')));
    assert.ok(/connection/.test(models.curlError(6, '')));
    assert.ok(/stalled/.test(models.curlError(28, '')));
    assert.ok(/disk space/.test(models.curlError(23, '')));
  },
  'deleting the chosen model moves to another': function () {
    install(TINY);
    install(BASE);
    models.use(BASE);
    assert.strictEqual(models.status().chosen, BASE);
    models.del(BASE);
    assert.strictEqual(models.status().chosen, TINY);
    models.del(TINY);
    assert.strictEqual(models.status().chosen, '');
  },
  'deleting an incomplete selected model selects an installed fallback': function () {
    install(TINY);
    install(BASE);
    assert.ok(models.use(BASE).ok);
    fs.unlinkSync(T + '/store/models/' + BASE + '/decoder_model_merged.ort');
    assert.ok(models.del(BASE).ok);
    assert.strictEqual(models.status().chosen, TINY);
    assert.ok(models.del(TINY).ok);
  },
  'an unwritable selection reports an error instead of throwing': function () {
    install(TINY);
    fs.mkdirSync(T + '/chosen');
    try { assert.ok(models.use(TINY).error); }
    finally { fs.rmdirSync(T + '/chosen'); models.del(TINY); }
  },
  'the layout of 0.3.4 is moved': function () {
    fs.mkdirSync(T + '/store/base');
    files(BASE).forEach(function (f) { fs.writeFileSync(T + '/store/base/' + f, 'x'); });
    fs.writeFileSync(T + '/chosen', 'base\n');
    models.migrate();
    assert.strictEqual(models.status().chosen, BASE);
    assert.ok(!fs.existsSync(T + '/store/base'));
    models.del(BASE);
  }
};

var failed = 0;
Object.keys(tests).forEach(function (name) {
  try { tests[name](); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
});
fs.rmSync(T, {recursive: true});
process.exit(failed ? 1 : 0);
