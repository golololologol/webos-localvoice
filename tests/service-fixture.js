// Local Voice running against a deterministic clock, mock Luna calls, sockets and engine.
'use strict';
var assert = require('assert'), EventEmitter = require('events').EventEmitter;
var fs = require('fs'), path = require('path'), vm = require('vm');
var source = fs.readFileSync(path.join(__dirname, '../app/service/standin.js'), 'utf8');

function service(hidraw, withDelivery) {
  var now = 10000, timers = [], sockets = [], starts = [], stops = [], subscribed = [], children = [], signals = {};
  var modelCatalog = {find: function () { return null; }};
  function later(fn, ms) {
    var t = {fn: fn, at: now + ms, cancelled: false};
    timers.push(t);
    return t;
  }
  function tick(ms) {
    var end = now + ms;
    for (;;) {
      timers.sort(function (a, b) { return a.at - b.at; });
      var t = timers.shift();
      if (!t) break;
      if (t.at > end) { timers.unshift(t); break; }
      if (t.cancelled) continue;
      now = t.at;
      t.fn();
    }
    now = end;
  }
  function call() {
    var c = new EventEmitter();
    c.cancel = function () { c.cancelled = true; };
    c.reply = function (body) { c.emit('response', {payload: function () { return JSON.stringify(body); }}); };
    return c;
  }
  function spawn() {
    var child = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.setEncoding = function () {};
    child.stdin.frames = [];
    child.stdin.write = function (data) { child.stdin.frames.push(data); };
    child.kill = function () { child.killed = true; };
    child.pid = 42 + children.length;
    children.push(child);
    return child;
  }
  var probes = [];
  var handle = {
    subscribe: function (uri) {
      var c = call();
      c.uri = uri;
      starts.push(c);
      return c;
    },
    call: function (uri) {
      var c = call();
      c.uri = uri;
      if (uri.endsWith('/getDevices')) { probes.push(c); return c; }
      assert.ok(uri.endsWith('/stopStreaming'));
      stops.push(c);
      return c;
    },
    subscriptionAdd: function (key, m) { subscribed.push(m.uniqueToken()); }
  };
  var fakeFs = {
    readFileSync: function (name) {
      if (name.endsWith('.api.json') || name === '/proc/mounts' || name === '/proc/self/mountinfo') return '';
      if (name === '/proc/meminfo') return 'MemAvailable: 999999 kB';
      if (name.endsWith('.model')) return 'test';
      throw new Error('not present');
    },
    readdirSync: function () { return ['test']; },
    existsSync: function (name) { return hidraw !== false && /hidraw\.service$/.test(name) || /tokens\.txt$/.test(name); },
    writeFileSync: function () {},
    unlinkSync: function () {}
  };
  var context = {
    __dirname: path.join(__dirname, '../app/service'),
    Buffer: Buffer,
    Date: {now: function () { return now; }},
    setTimeout: later,
    clearTimeout: function (t) { if (t) t.cancelled = true; },
    process: {on: function (name, fn) { signals[name] = fn; }},
    require: function (module) {
      if (module === 'fs') return fakeFs;
      if (module === 'net') return {connect: function (socketPath) {
        var s = new EventEmitter();
        s.path = socketPath;
        s.destroy = function () { s.destroyed = true; s.emit('close'); };
        sockets.push(s);
        return s;
      }};
      if (module === 'child_process') return {spawn: spawn};
      if (module === 'palmbus') return {};
      if (module === './models') return modelCatalog;
      if (module.charAt(0) === '.') return require(path.join(__dirname, '../app/service', module));
      return require(module);
    }
  };
  // Keep the actual service entry points and handlers, substituting only its external I/O.
  vm.runInNewContext(source.slice(0, source.lastIndexOf('\ntake();')), context);
  context.handles = [handle];
  context.engine.child = spawn();
  context.engine.ready = true;
  if (!withDelivery) context.status = context.card = context.appResult = context.deliver = context.rememberTarget = function () {};
  context.log = context.warn = function () {};
  var modelDir = context.modelDir;
  context.modelDir = function () { return 'test'; };
  context.speechLevel = function () { return 100; };
  return {context: context, handle: handle, starts: starts, stops: stops, sockets: sockets,
    probes: probes, subscribed: subscribed, children: children, signals: signals, tick: tick, modelCatalog: modelCatalog, modelDir: modelDir};
}

function request(token, method, payload, sender) {
  return {
    events: [],
    applicationID: function () { return sender || 'youtube.leanback.v4'; },
    uniqueToken: function () { return token; },
    method: function () { return method || 'recognizeVoiceWithDetails'; },
    payload: function () { return JSON.stringify(payload || {subscribe: true}); },
    respond: function (body) { this.events.push(JSON.parse(body)); }
  };
}
function socketReply(c) { c.reply({returnValue: true, socketPath: '/tmp/test.soc'}); }
function stopReply(c) { c.reply({returnValue: true}); }

// models.js checks the service path in /proc before signalling. Use a real
// child at the temporary app's path without touching any installed service.
function expectModelReload(app, run, model, action) {
  var cp = require('child_process');
  var script = app + '/service/standin.js';
  var ready = run + '/ready', signal = run + '/reloaded';
  function waitFor(file) {
    for (var n = 0; n < 30 && !fs.existsSync(file); n++) cp.execFileSync('sleep', ['0.1']);
    assert.ok(fs.existsSync(file), 'service did not report ' + file);
  }
  fs.writeFileSync(script, [
    'var fs = require("fs");',
    'process.on("SIGUSR2", function () { fs.writeFileSync(process.argv[3], "ok"); });',
    'fs.writeFileSync(process.argv[2], "ok");',
    'setInterval(function () {}, 1000);'
  ].join('\n'));
  var child = cp.spawn(process.execPath, [script, ready, signal], {stdio: 'ignore'});
  try {
    waitFor(ready);
    fs.writeFileSync(run + '/node.pid', String(child.pid));
    fs.writeFileSync(run + '/engine-model', model);
    action();
    waitFor(signal);
  } finally {
    child.kill();
    [ready, signal, run + '/node.pid', run + '/engine-model'].forEach(function (file) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    });
  }
}

module.exports = {service: service, request: request, socketReply: socketReply, stopReply: stopReply,
  expectModelReload: expectModelReload};
