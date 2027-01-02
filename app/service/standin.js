// Stands in for LG's com.webos.service.voiceconductor, so that a web app's speech recognition
// (Web Speech in the TV's browser engine, as YouTube's mic button uses) runs on the TV.
// A request opens the remote's mic through LG's voiceinput, stops on silence, recognises on the
// TV and answers with the text. Audio stays in memory and is dropped after each phrase.
// The remote's own mic button arrives here too, as setInputEvent, with no app waiting for the
// text: that text is typed into the selected text box, or handed to YouTube as a search.
// Runs as root under ctl.sh, on node 8: no modules beyond palmbus, which the TV provides.
'use strict';
var fs = require('fs'), net = require('net'), path = require('path'), cp = require('child_process');
var Detector = require('./detector');
var Models = require('./models');
var Audio = require('./audio');
var YouTube = require('./youtube');
var Preview = require('./previews');
var Captions = require('./captions');
var Keyboard = require('./keyboard');
var Overlay = require('./overlay');
var correctNames = require('./names');

var NAME = 'com.webos.service.voiceconductor';
var API = '/usr/share/luna-service2/api-permissions.d/' + NAME + '.api.json';
var VOICEINPUT = 'luna://com.webos.service.voiceinput/';
var HIDRAW_INPUT = 'luna://com.webos.service.voiceinput.hidraw/';
var HIDRAW_SERVICE = '/usr/share/luna-service2/services.d/com.webos.service.voiceinput.hidraw.service';
var MIC = '{"deviceType":"remote","keyType":"thinQtv"}';
var MIC_SUBSCRIBE = '{"deviceType":"remote","keyType":"thinQtv","subscribe":true}';
var APP = path.dirname(__dirname), RUNTIME = path.join(APP, 'runtime');
var RUN = '/tmp/localvoice', LOG = RUN + '/log.txt';
var REGISTRATION_FAILED = RUN + '/registration-failed';
var CONF = '/var/lib/webosbrew/localvoice.conf';
var SPEECH = '/var/lib/webosbrew/localvoice.speech';  // the speech level, if set
var MODEL = '/var/lib/webosbrew/localvoice.model';    // the chosen model's id
var MODELS = '/media/developer/localvoice/models';    // models.js downloads them here
var ENGINE_MODEL = RUN + '/engine-model';             // which model has loaded, or will load on demand
var ENGINE_PID = RUN + '/engine.pid';                 // for ctl.sh, to report the engine's memory
var ENGINE_LOADING = RUN + '/engine-loading';        // the engine's pid while its model loads
var LOW = RUN + '/low-memory';                        // "<free MB> <needed MB>" while a model could not load
// Performance: always (the default) keeps the model loaded; demand loads it when the button is
// pressed and unloads it after IDLE_UNLOAD without a phrase.
var ENGINE_MODE = '/var/lib/webosbrew/localvoice.engine';
var IDLE_UNLOAD = 5 * 60000;
var ENGINE_WAIT = 30000;    // how long a phrase may wait for the model to load
var LOW_MEMORY_RETRY = 60000;
// Text under the orb while a phrase waits for the model to load. Off: the phrase is heard while
// the model loads and recognised once it has, so there is nothing to wait for before speaking.
var WAIT_NOTES = false;
var KEEP_HOLDING = 'Keep holding', PLEASE_WAIT = 'Please wait';
var LOW_MEMORY = 'Not enough free memory for voice: close an app and try again';
var BUTTON = '/var/lib/webosbrew/localvoice.button';  // none or click, if not the default of hold
var NO_WORDS = '/var/lib/webosbrew/localvoice.nowords';  // there when the card leaves out the words heard
var TOASTS = '/var/lib/webosbrew/localvoice.toasts';  // there when messages may also show as toasts
var CAPTIONS = '/var/lib/webosbrew/localvoice.captions';
var TUNE = RUN + '/tune', TUNED = RUN + '/tuned';    // asks for the next phrase to set it, and the outcome
var TUNE_WAIT = 60000;
var APP_ID = 'com.haywire.localvoice';
var CARD_APP = APP_ID + '.card';
var captions = new Captions(CARD_APP);
var overlay = new Overlay(CARD_APP, prepareCard);
var previews = new Preview();
var MANAGER = 'luna://com.webos.applicationManager/';
var IME = 'luna://com.webos.service.ime/';
var BROWSER = 'com.webos.app.browser';
var SELECT_WAIT = 10000;
// Kodi draws its own keyboard, out of reach of the TV's, and takes text through its own remote
// control on this port. It answers only while "Allow remote control from applications on this
// system" is on in Kodi, and only to this TV.
var KODI = 'org.xbmc.kodi';
var KODI_PORT = 9090;
var KODI_WAIT = 3000;
var KODI_KEYBOARDS = [10103, 10109];  // its text keyboard and its number keyboard
var KODI_OFF = 'In Kodi, turn on Allow remote control from applications on this system';
// What the card shows, read once. It is not a launch parameter because the app manager writes
// those to the system log.
var HEARD = RUN + '/heard';
var HEARD_KEEP = 30000;
var TYPED = RUN + '/typed';  // the same, for the box on this app's own page
var TAP = 500;              // with click or hold, a shorter press listens until the speaker stops
var HOLD_WAIT = 250;        // in hold mode, disregard shorter accidental presses
var FIELD_RETRY = 10000;
var IME_WAIT = 3000;
var ENTER_WAIT = 150;       // lets the field take the text before Enter submits it
var CARD_CLOSE_WAIT = 450; // the card hides before the underlying app can be checked again
var WINDOW = 3200;          // 0.1 s of 16 kHz 16-bit audio
var LEVEL_LOG = 25;         // windows whose level is logged when debugging
var DEVICE_WAIT = 4000;     // how long to retry while the remote wakes
var STREAM_WAIT = 2000;     // how long a stream may take to open
var PROBE_WAIT = 500;       // initial silence on a single-bus TV with both services
var STREAM_STOP_WAIT = 800; // maximum wait for voiceinput to release the microphone
var SOCKET_WAIT = 6000;     // how long the socket may take to appear
var AUDIO_WAIT = 2500;      // maximum gap between microphone packets
var DECODE_WAIT = 25000;
var MAX_LOG = 1 << 18;

// Nothing about what you do is logged unless the debug log is turned on in the app. Then each
// phrase is logged, with its words, the app it went to and its levels, until the TV restarts or
// the log is turned off, which deletes it. Problems are always logged, and never say any of that.
var DEBUG = '/var/lib/webosbrew/localvoice.debug';
var DEBUG_CHECK = 3000;
var debugAt = 0, debugNow = false;
function debug() {
  if (Date.now() - debugAt > DEBUG_CHECK) {
    debugAt = Date.now();
    debugNow = fs.existsSync(DEBUG);
  }
  return debugNow;
}

var t0 = Date.now();
function write(s) {
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > MAX_LOG) fs.renameSync(LOG, LOG + '.old');
    fs.appendFileSync(LOG, ((Date.now() - t0) / 1000).toFixed(2) + 's ' + s + '\n', {mode: 384});
  } catch (e) {}
}
function log(s) { if (debug()) write(s); }
function warn(s) { write(s); }
process.on('uncaughtException', function (e) { warn('uncaught: ' + (e && e.stack || e)); process.exit(1); });
var palmbus = require('palmbus');

// Only send status messages to the system notification service, never a transcript.
function toast(message) {
  if (!fs.existsSync(TOASTS)) return;
  cp.execFile('luna-send', ['-n', '1', '-f', 'luna://com.webos.notification/createToast',
    JSON.stringify({sourceId: APP_ID, message: message, noaction: true})],
    {timeout: 8000}, function (err, stdout) {
      if (err) return warn('toast failed: ' + String(err).slice(0, 120));
      try {
        var reply = JSON.parse(stdout);
        if (!reply.returnValue) warn('toast failed: ' + String(reply.errorText).slice(0, 120));
      } catch (e) { warn('no toast reply'); }
    });
}

function hang(c) { try { c.cancel(); } catch (e) {} }
function bus(uri, body, done) {
  var c = handles[0].call(uri, JSON.stringify(body));
  var timer = setTimeout(function () { finish({returnValue: false}); }, 4000);
  function finish(o) {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    hang(c);
    if (done) done(o);
  }
  c.addListener('response', function (msg) {
    var o = {returnValue: false};
    try { o = JSON.parse(msg.payload()); } catch (e) {}
    if (!o || o.returnValue === false) warn(uri.split('/').pop() + ' failed');
    finish(o || {returnValue: false});
  });
}

// The card installs asynchronously. Check the installed window type, not
// just the firmware version, before opening anything over a keyboard.
function cardInstalled() {
  overlay.onDemand = false;
  try {
    var required = JSON.parse('{' + fs.readFileSync(path.join(APP, 'card/version'), 'utf8') + '}');
    var info = JSON.parse(fs.readFileSync(APP + '.card/appinfo.json', 'utf8'));
    if (!required.version || info.version !== required.version) return false;
    overlay.onDemand = info.defaultWindowType === 'topui';
    return true;
  } catch (e) { return false; }
}
function prepareCard() {
  if (!cardInstalled()) return;
  if (overlay.onDemand || current || field || selection || shuttingDown || engine.lowMemory || freeMB() < 150) return false;
  card('idle');
}

// The card is a small app of its own. Reuse its window for the entire phrase.
// nothing marks an error that is only silence (nothing heard or recognised), which the card shows
// more gently than a fault.
function card(state, message, hint, nothing, note, waitForMic, session) {
  var c = {state: state, message: message || '', hint: hint || '', words: !fs.existsSync(NO_WORDS)};
  if (session && session.captions && state !== 'error') c.captionSession = session.captionSession;
  if (state === 'heard' && session && session.selectUntil) c.selectUntil = session.selectUntil;
  if (nothing) c.nothing = true;
  if (note) c.note = note;
  if (waitForMic) c.waitForMic = waitForMic;
  if (overlay.deliver(c)) return;
  if (overlay.onDemand) c.keyboard = overlay.keyboard;
  else if (field || overlay.keyboard || (session && session.plain)) {
    if (c.selectUntil) forgetSelection();
    return;
  }
  bus(MANAGER + 'launch', {id: CARD_APP, params: {card: c}}, function (o) {
    if (o.returnValue === false) overlay.opening = 0;
    if (session && session.id !== count) return;
    if (o.returnValue === false && c.selectUntil) forgetSelection();
    if (o.returnValue === false && message && state !== 'error') toast(message);
  });
}
// The text box remains the destination, whether or not its keyboard is visible.
// Only a mounted floating card or a TopUI card can preserve keyboard focus.
function status(s, state, message, nothing) {
  if (s.quiet) return;
  if (!s.plain || s.overlay) card(state, message, '', nothing, waitNote(s, state), state === 'listening' && s.waitForMic ? s.begun : 0, s);
  if (state === 'error' || (s.plain && !s.overlay && state === 'listening')) toast(message);
}
// While the model loads: keep holding a held button, or wait for the words.
function waitNote(s, state) {
  if (!WAIT_NOTES || engine.ready || !engine.child || (state !== 'listening' && state !== 'recognising')) return '';
  return state === 'listening' && !s.message && buttonMode() === 'hold' ? KEEP_HOLDING : PLEASE_WAIT;
}
// Each file is removed HEARD_KEEP after its latest phrase. An earlier phrase's timer is cancelled,
// as it would otherwise remove a newer phrase before it was read.
var forget = {};
function keep(file, text) {
  try { fs.writeFileSync(file, JSON.stringify({text: text}), {mode: 384}); } catch (e) { warn('heard: ' + e); }
  clearTimeout(forget[file]);
  forget[file] = setTimeout(function () { try { fs.unlinkSync(file); } catch (e) {} }, HEARD_KEEP);
}
function showHeard(s, text, hint) {
  if (!s.captions) keep(HEARD, text);
  card('heard', '', hint, false, '', 0, s);
}

// Something has hidden voiceinput, which supplies the microphone: usually lifesgoodwithoutspying's
// Voice switch, unless the user allows this app's exception there. It need not be that, so the
// message names no one. It is someone's privacy choice, so it is reported and never undone, and
// everything resumes when voiceinput is back.
var BLOCKED = "Voice is blocked: this TV's microphone service is turned off";
function blocked() {
  var mounts;
  try { mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8'); }
  catch (e) {
    try { mounts = fs.readFileSync('/proc/mounts', 'utf8'); } catch (ignored) { return false; }
  }
  // A jailed microphone can have its Luna service file stubbed instead.
  return /\/usr\/s?bin\/voiceinput |\/lifesgoodwithoutspying\.services\/com\.webos\.service\.voiceinput\.service /.test(mounts) ||
    (fs.existsSync(HIDRAW_SERVICE) &&
     /\/usr\/s?bin\/voiceinput_hidraw |\/lifesgoodwithoutspying\.services\/com\.webos\.service\.voiceinput\.hidraw\.service /.test(mounts));
}

// --- the recogniser ------------------------------------------------------------------------

var engine = {child: null, ready: false, waiting: null, next: null, timer: null, fails: 0, started: 0,
  waiters: [], unloading: false, switching: false, stopping: false, idle: null, lowMemory: false, retry: null,
  failedModels: Object.create(null)};

function engineMode() {
  try { return fs.readFileSync(ENGINE_MODE, 'utf8').trim() === 'demand' ? 'demand' : 'always'; } catch (e) { return 'always'; }
}
// MB of memory the system could give a new process, and what a model needs at most.
function freeMB() {
  try { return +/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))[1] / 1024; } catch (e) { return Infinity; }
}
function needMB(model) {
  var m = Models.find(model);
  return m && m.memoryMB ? m.memoryMB + (m.headroomMB || 0) : 150;
}
// Calls back once the model has loaded, or with the reason it did not.
function whenReady(cb) {
  if (engine.ready) return cb();
  var t = setTimeout(function () {
    var i = engine.waiters.indexOf(w);
    if (i >= 0) engine.waiters.splice(i, 1);
    w(new Error('engine slow'));
  }, ENGINE_WAIT);
  var w = function (err) { clearTimeout(t); cb(err); };
  engine.waiters.push(w);
}
function flushWaiters(err) {
  var list = engine.waiters;
  engine.waiters = [];
  list.forEach(function (w) { w(err); });
}
// Loads the model if it is not, and stops any unload that was due.
function wake() {
  clearTimeout(engine.idle);
  if (!engine.child) startEngine();
}
// In demand mode, the model is unloaded once nothing has used it for a while.
function scheduleUnload() {
  clearTimeout(engine.idle);
  if (engineMode() !== 'demand') return;
  engine.idle = setTimeout(function () {
    if (!engine.child || engine.waiting || current) return scheduleUnload();
    engine.unloading = true;
    stopEngine();
  }, IDLE_UNLOAD);
}

// Older installations may contain a manually copied Sherpa model outside
// the catalogue. Recognise its complete file layout as the native engine does.
function legacyModelInstalled(id) {
  function has(file) {
    try { var info = fs.statSync(path.join(MODELS, id, file)); return info.isFile() && info.size > 0; }
    catch (e) { return false; }
  }
  if (!has('tokens.txt')) return false;
  if (has('encoder_model.ort')) return has('decoder_model_merged.ort');
  var suffix = has('encoder.int8.onnx') ? '.int8.onnx' : '-epoch-99-avg-1.int8.onnx';
  return ['encoder', 'decoder', 'joiner'].every(function (name) { return has(name + suffix); });
}
// A model may not fit beside what the TV is running. If the chosen one keeps failing, another that
// is on the TV takes over, so that voice still works.
function modelDir(free) {
  var chosen = '', all = [];
  try { chosen = fs.readFileSync(MODEL, 'utf8').trim(); } catch (e) {}
  try {
    all = fs.readdirSync(MODELS).filter(function (id) {
      var m = Models.find(id);
      return m ? Models.installed(id) && Models.supported(m) : legacyModelInstalled(id);
    });
  } catch (e) {}
  // Only constrain the choice at load time. If nothing fits, retain the
  // preferred model so the low-memory message reports what it needs.
  if (free !== undefined) {
    var fits = all.filter(function (id) { return needMB(id) <= free; });
    if (fits.length) all = fits;
  }
  var preferred = all.indexOf(chosen) >= 0 ? chosen : all[0];
  if (!preferred || (engine.failedModels[preferred] || 0) < 2) return preferred || '';
  // Keep the installed preference when it is the only one available.
  // Otherwise try the least-failed alternative until a model works.
  return all.reduce(function (best, id) {
    return (engine.failedModels[id] || 0) < (engine.failedModels[best] || 0) ? id : best;
  }, preferred);
}
function startEngine() {
  if (engine.child) return;
  clearTimeout(engine.retry);
  if (engineMode() === 'always') forgetEngineModel();
  var free = freeMB(), lib = path.join(RUNTIME, 'lib'), model = modelDir(free);
  if (!model) {
    flushWaiters(new Error('no model'));
    return warn('no speech model on the TV');
  }
  // A model that does not fit would take memory from the TV and its apps, or be killed half
  // loaded. Always tries again later; demand tries at the next press.
  var need = needMB(model);
  engine.lowMemory = free < need;
  try {
    if (engine.lowMemory) fs.writeFileSync(LOW, Math.round(free) + ' ' + need);
    else fs.unlinkSync(LOW);
  } catch (e) {}
  if (engine.lowMemory) {
    warn('not enough free memory for ' + model + ': ' + Math.round(free) + ' MB free, ' + need + ' MB needed');
    flushWaiters(new Error('low memory'));
    if (engineMode() === 'always') engine.retry = setTimeout(startEngine, LOW_MEMORY_RETRY);
    return;
  }
  var m = Models.find(model), dir = path.join(MODELS, model);
  var native = m && m.engine;
  var command = native ? Models.enginePath(m) : path.join(lib, 'ld-linux-armhf.so.3');
  var args = native ? [dir] : ['--library-path', lib, path.join(RUNTIME, 'bin/lvengine'), dir];
  var c = cp.spawn(command, args, {stdio: ['pipe', 'pipe', 'pipe']});
  var out = '';
  engine.child = c;
  engine.model = model;
  engine.tinyasr = native === 'tinyasr';
  previews.reset();
  engine.ready = false;
  engine.stopping = false;
  engine.started = Date.now();
  log('engine starting with ' + model);
  try { fs.writeFileSync(ENGINE_LOADING, String(c.pid)); } catch (e) {}
  c.stdin.on('error', function () {});
  // The TV's /etc/ld.so.preload names a library our loader cannot use, which is harmless.
  c.stderr.on('data', function (d) {
    var text = String(d).trim();
    if (text && !/libSegFault/.test(text)) warn('engine: ' + text.slice(0, 200));
  });
  c.stdout.setEncoding('utf8');
  c.stdout.on('data', function (d) {
    if (c !== engine.child || engine.stopping) return;
    out += d;
    var at;
    while ((at = out.indexOf('\n')) >= 0) {
      var line = out.slice(0, at);
      out = out.slice(at + 1);
      if (line === 'READY') {
        engine.ready = true;
        try { fs.unlinkSync(ENGINE_LOADING); } catch (e) {}
        log('engine ready after ' + (Date.now() - engine.started) + 'ms');
        try { fs.writeFileSync(ENGINE_MODEL, model); } catch (e) {}
        try { fs.writeFileSync(ENGINE_PID, String(c.pid)); } catch (e) {}
        flushWaiters();
        if (current && current.captions) previews.feed(current, engine);
        if (!engine.waiting && !current) scheduleUnload();
        // A phrase that was waiting shows its stage again, without the note.
        if (WAIT_NOTES && current && !current.closed && (current.state === 'listening' || current.state === 'recognising')) {
          status(current, current.state, current.state === 'listening' ? 'Listening' : 'Recognising');
        }
      } else if (line.indexOf('TEXT ') === 0) {
        engine.fails = 0;
        delete engine.failedModels[model];
        decoded(null, line.slice(5));
      } else if (line.indexOf('PARTIAL ') === 0) {
        var partial = previews.reply(line, current);
        if (partial && current) {
          var draft = cleanText(partial);
          if (draft) captions.publish(current.captionSession, draft, false);
        }
      }
    }
  });
  c.on('error', function (e) { warn('engine failed to start: ' + e); });
  c.on('close', function (code) {
    if (engine.child !== c) return;
    var stable = engine.ready && !current && !engine.waiting && Date.now() - engine.started >= ENGINE_WAIT;
    engine.child = null;
    engine.ready = false;
    engine.stopping = false;
    try { fs.unlinkSync(ENGINE_PID); } catch (e) {}
    try { fs.unlinkSync(ENGINE_LOADING); } catch (e) {}
    if (engine.switching) {
      engine.switching = engine.unloading = false;
      decoded(new Error('model changed'));
      flushWaiters(new Error('model changed'));
      return begin();
    }
    if (engine.unloading) {
      engine.unloading = false;
      log('engine unloaded after ' + IDLE_UNLOAD / 60000 + ' minutes unused');
      if (current || engine.waiters.length || engineMode() === 'always') startEngine();
      return;
    }
    warn('engine exited: ' + code);
    forgetEngineModel();
    decoded(new Error('engine exited'));
    flushWaiters(new Error('engine exited'));
    if (stable) {
      engine.fails = 0;
      delete engine.failedModels[model];
    }
    engine.failedModels[model] = (engine.failedModels[model] || 0) + 1;
    if (++engine.fails > 5) return warn('engine gave up');
    // In demand mode the next press loads it again (a new model, if it was changed).
    if (engineMode() === 'always') engine.retry = setTimeout(startEngine, 3000);
    else try { fs.writeFileSync(ENGINE_MODEL, modelDir()); } catch (e) {}
  });
}
function stopEngine() {
  engine.ready = false;
  engine.stopping = true;
  if (engine.child) engine.child.kill();
}
function decoded(err, text) {
  var cb = engine.waiting, next = engine.next;
  engine.waiting = engine.next = null;
  clearTimeout(engine.timer);
  if (cb) cb(err, text);
  if (next && !next.session.closed) {
    if (err) next.cb(err);
    else decode(next.pcm, next.cb, next.session);
  } else if (!current) scheduleUnload();
}
// The engine cannot drop a phrase it has begun, so one that was cancelled finishes unheard and a
// new one waits for it.
function decode(pcm, cb, s) {
  if (s.closed) return;
  // A model still loading (on demand, or after a restart) is waited for.
  if (!engine.ready) {
    if (!engine.child) wake();
    if (!engine.child) return cb(new Error(engine.lowMemory ? 'low memory' : 'engine busy'));
    return whenReady(function (err) {
      if (s.closed) return;
      if (err) cb(err); else decode(pcm, cb, s);
    });
  }
  if (engine.waiting) {
    if (engine.next) engine.next.cb(new Error('replaced'));
    engine.next = {pcm: pcm, cb: cb, session: s};
    return;
  }
  engine.waiting = cb;
  engine.timer = setTimeout(function () {
    stopEngine();
    decoded(new Error('engine timeout'));
  }, DECODE_WAIT);
  var head = Buffer.alloc(4);
  head.writeInt32LE(pcm.length >> 1, 0);
  engine.child.stdin.write(Buffer.concat([head, pcm]));
}

// --- one phrase ----------------------------------------------------------------------------

var handles = null, count = 0, current = null, lastForeground = null;
// Only key-up releases the physical button. A finished phrase may still
// be followed by repeat down events while that key remains pressed.
var held = false, pressed = 0, holdTimer = null, field = false;
var watcher = null;
var micStopping = false, micPending = null;
var preferredInput = null;
var shuttingDown = false;

// On single-handle systems the HID helper may be the only service that
// answers. Use that as a first guess, then follow the audio on this TV.
function microphone(split) {
  if (!split) return VOICEINPUT;
  return preferredInput || (singleBus ? HIDRAW_INPUT : VOICEINPUT);
}

function speechLevel() {
  try {
    var level = parseInt(fs.readFileSync(SPEECH, 'utf8'), 10);
    if (level > 0) return Detector.clamp(level);
  } catch (e) {}
  return Detector.SPEECH_LEVEL;
}
function tuneAsked() {
  try { return Date.now() - fs.statSync(TUNE).mtime.getTime() < TUNE_WAIT; } catch (e) { return false; }
}
// The test phrase from the app's page sets the speech level for the phrases after it.
function finishTuning(s) {
  // Cancelled on the page while this phrase was being heard.
  if (!fs.existsSync(TUNE)) return log('session ' + s.id + ' tuning was cancelled');
  var o = Detector.tune(s.means);
  log('session ' + s.id + ' tuned: ' + JSON.stringify(o));
  try {
    if (o.level) fs.writeFileSync(SPEECH, o.level + '\n');
    fs.writeFileSync(TUNED, JSON.stringify(o));
    fs.unlinkSync(TUNE);
  } catch (e) { warn('tuning: ' + e); }
}

// Pages showing how loud the voice is subscribe here. Only the level is sent, never any audio.
var meters = {}, testPage = null;
// Only the settings page may receive a Try it result. Never put words in
// the shared level feed or in parameters logged by the application manager.
function showTestResult(text) {
  if (testPage) {
    try {
      testPage.respond(JSON.stringify({returnValue: true, subscribed: true, result: text}));
      return true;
    } catch (e) { testPage = null; }
  }
  keep(TYPED, text);
  return false;
}
function meterEvent(o) {
  o.returnValue = true;
  o.subscribed = true;
  var body = JSON.stringify(o);
  Object.keys(meters).forEach(function (token) {
    try { meters[token].respond(body); } catch (e) { delete meters[token]; }
  });
}
function watchMeter(m, h, results) {
  // Without this the bus never says that a page has gone.
  h.subscriptionAdd('level', m);
  meters[m.uniqueToken()] = m;
  log('level feed: ' + Object.keys(meters).length + ' watching');
  var first = {returnValue: true, subscribed: true, mean: 0, speechLevel: speechLevel()};
  var appId;
  try { appId = m.applicationID(); } catch (e) {}
  if (results && appId === APP_ID) {
    testPage = m;
    first.results = true;
  }
  if (appId === CARD_APP) first.selectUntil = selection ? selection.until : 0;
  // A card can finish loading after capture has already started.
  if (current && current.state === 'listening' && current.waitForMic && current.bytes) first.micReady = current.begun;
  m.respond(JSON.stringify(first));
}

function send(s, o) {
  if (!s.message || s.replyCancelled) return;
  o.returnValue = true;
  o.subscribed = true;
  o.voiceTicket = s.ticket;
  try { s.message.respond(JSON.stringify(o)); } catch (e) { warn('reply failed: ' + e); }
}

// voiceinput only lets the client that started a stream stop it, and otherwise runs to its 10 s
// timeout and refuses new streams, so both calls go over this service's own bus connection.
function stopStreaming(input, why) {
  micStopping = true;
  var c;
  var done = false;
  var timer = setTimeout(function () { warn('stopStreaming (' + why + '): no reply'); finish(); }, STREAM_STOP_WAIT);
  function finish() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    hang(c);
    micStopping = false;
    if (shuttingDown) return process.exit(0);
    var pending = micPending;
    micPending = null;
    if (pending) openMic(pending, true);
  }
  try { c = handles[0].call(input + 'stopStreaming', MIC); }
  catch (e) { warn('stopStreaming failed'); return finish(); }
  c.addListener('response', function (msg) {
    var p = String(msg.payload());
    if (!/"returnValue":\s*true/.test(p)) warn('stopStreaming (' + why + '): ' + p.replace(/\s+/g, ' ').slice(0, 120));
    finish();
  });
}
function stopMic(s) {
  if (s.captions) previews.cancel(s, engine);
  clearTimeout(s.retry);
  clearTimeout(s.connectRetry);
  clearTimeout(s.noReply);
  clearTimeout(s.audioTimer);
  if (micPending === s) micPending = null;
  if (s.sock) {
    var sock = s.sock;
    s.sock = null;
    try { sock.destroy(); } catch (e) {}
  }
  meterEvent({mean: 0, speechLevel: s.speechLevel});
  if (s.stream) {
    // A stream can already be running even when its socket reply has not arrived.
    var stream = s.stream;
    s.stream = null;
    stopStreaming(s.input, 'session ' + s.id);
    hang(stream);
  }
  s.socketPath = null;
}
function close(s, note) {
  if (s.closed) return;
  s.closed = true;
  if (s.captions && s.state !== 'done') captions.clear();
  clearTimeout(s.confirmTimer);
  if (engine.next && engine.next.session === s) engine.next = null;
  stopMic(s);
  send(s, {event: 'sttEnd'});
  send(s, {event: 'sessionEnd'});
  if (current === s) current = null;
  if (!s.keepCard && (!s.plain || s.overlay) && !s.quiet) card('close', '', '', false, '', 0, s);
  log('session ' + s.id + ' closed after ' + (Date.now() - s.begun) + 'ms: ' + note);
  if (!engine.waiting) scheduleUnload();
}

function fail(s, message, note) {
  s.keepCard = true;
  status(s, 'error', message, /^nothing/.test(note));
  close(s, note);
}
function retryMic(s, note, switchInput) {
  if (s.closed || s.state !== 'listening') return;
  if (s.retried) return fail(s, 'The microphone is not available', note);
  s.retried = true;
  stopMic(s);
  if (switchInput && s.splitMic) s.input = s.input === VOICEINPUT ? HIDRAW_INPUT : VOICEINPUT;
  openMic(s);
}
// A direct HID service may only implement device discovery. In that case
// the normal service must do the streaming. Respect explicit refusals.
function streamError(s, message) {
  if (blocked()) return fail(s, BLOCKED, 'blocked');
  if (/access denied|permission|not (?:allowed|permitted)|unauthorized/i.test(message)) {
    return fail(s, 'The microphone is not available', 'microphone access denied');
  }
  var missing = /unknown (?:method|service)|service does not exist|not implemented|unsupported/i.test(message);
  if (missing && !s.splitMic) return fail(s, 'The microphone is not available', 'no microphone service');
  return retryMic(s, 'stream refused', missing || s.input === HIDRAW_INPUT);
}
// A sleeping Magic Remote disappears from getDevices. On split HID systems
// voiceinput returns 10000 until Bluetooth has registered the remote again.
// No stream was opened, so there is nothing to stop between these attempts.
function waitForRemote(s) {
  clearTimeout(s.noReply);
  var stream = s.stream;
  s.stream = null;
  hang(stream);
  var elapsed = Date.now() - s.begun;
  if (elapsed >= DEVICE_WAIT) return fail(s, 'The remote did not answer', 'remote not found');
  // Some TVs leave the helper asleep after the microphone is re-enabled.
  // Asking for devices starts it without opening a second audio stream.
  if (s.splitMic && s.input === VOICEINPUT && !s.askedDevices && !blocked()) {
    s.askedDevices = true;
    try { bus(HIDRAW_INPUT + 'getDevices', {}); } catch (e) {}
  }
  if (elapsed >= 800 && !s.wakeHint && !s.quiet) {
    s.wakeHint = true;
    toast('Move the Magic Remote to wake it');
  }
  s.retry = setTimeout(function () { openMic(s); }, elapsed < 400 ? 100 : 250);
}
function openMic(s, deferred) {
  if (shuttingDown || s.closed || s.state !== 'listening') return;
  // voiceinput permits one stream at a time. Wait for the previous stop, even
  // when its capture had been cancelled before the first reply.
  if (micStopping) { micPending = s; return; }
  if (s.stream) return;
  if ((deferred || s.retried || s.retry) && blocked()) return fail(s, BLOCKED, 'blocked');
  var l;
  try { l = handles[0].subscribe(s.input + 'startStreaming', MIC_SUBSCRIBE); }
  catch (e) { return streamError(s, String(e)); }
  var out = '';
  s.stream = l;
  // A stale stream can swallow the request: clear it and try once more rather than hang.
  clearTimeout(s.noReply);
  var wait = s.splitMic && singleBus && !preferredInput && !s.retried ? PROBE_WAIT : STREAM_WAIT;
  s.noReply = setTimeout(function timeout() {
    if (s.closed || s.stream !== l || s.socketPath || s.state !== 'listening') return;
    if (out && wait < STREAM_WAIT) {
      s.noReply = setTimeout(timeout, STREAM_WAIT - wait);
      wait = STREAM_WAIT;
      return;
    }
    warn('session ' + s.id + ' no stream: ' + out.replace(/\s+/g, ' ').slice(0, 160));
    retryMic(s, 'no stream', true);
  }, wait);
  l.addListener('response', function (msg) {
    if (s.closed || s.stream !== l || s.socketPath) return;
    out = String(msg.payload());
    if (/unknown method|service does not exist/i.test(out)) return streamError(s, out);
    if (/fail to find voice device/i.test(out)) return waitForRemote(s);
    var reply;
    try { reply = JSON.parse(out); } catch (e) { return; }
    if (reply && reply.returnValue === false && (reply.errorText || reply.errorCode)) {
      if (String(reply.errorCode) === '10000' && fs.existsSync(HIDRAW_SERVICE)) return waitForRemote(s);
      return streamError(s, out);
    }
    if (!reply || reply.returnValue === false || typeof reply.socketPath !== 'string' ||
        reply.socketPath.charAt(0) !== '/' || reply.socketPath.indexOf('\0') !== -1) return;
    // voiceinput names the local socket for this stream. Its directory and remote ID vary by TV.
    s.socketPath = reply.socketPath;
    clearTimeout(s.noReply);
    log('session ' + s.id + ' microphone socket: ' + s.socketPath);
    s.audioTimer = setTimeout(function () { audioTimeout(s); }, AUDIO_WAIT);
    connect(s);
  });
}
function audioTimeout(s) {
  if (s.closed || s.state !== 'listening') return;
  if (!s.bytes) return retryMic(s, 'no audio', true);
  var remaining = AUDIO_WAIT - (Date.now() - s.lastAudio);
  if (remaining > 0) s.audioTimer = setTimeout(function () { audioTimeout(s); }, remaining);
  else capture(s, 'stream stalled');
}
function connect(s) {
  if (s.closed || s.sock || s.state !== 'listening') return;
  var c = s.sock = net.connect(s.socketPath);
  c.on('error', function () {
    // Node emits close after a socket error. Only that handler may retry.
  });
  c.on('close', function () {
    if (s.sock !== c || s.closed || s.state !== 'listening') return;
    s.sock = null;
    // The socket file can outlive a stream: a close before any audio is a stale file.
    if (!s.bytes && Date.now() - s.begun < SOCKET_WAIT) {
      s.connectRetry = setTimeout(function () { connect(s); }, 150);
      return;
    }
    if (!s.bytes) return retryMic(s, 'socket error', true);
    capture(s, 'stream ended');
  });
  c.on('data', function (d) {
    if (s.sock !== c || s.closed || s.state !== 'listening' || !d.length) return;
    // A successful subscription or stale socket alone proves nothing.
    if (!s.bytes && s.splitMic) preferredInput = s.input;
    s.lastAudio = Date.now();
    if (!s.bytes && s.waitForMic) meterEvent({micReady: s.begun});
    s.bytes += d.length;
    // Bluetooth packets can split any sample. Accumulate into a single
    // window without copying the previous packets on every socket read.
    var before = s.windows.length;
    for (var offset = 0; offset < d.length;) {
      var copied = d.copy(s.pending, s.filled, offset, Math.min(d.length, offset + WINDOW - s.filled));
      s.filled += copied;
      offset += copied;
      if (s.filled < WINDOW) break;
      var why = feedWindow(s);
      // A held button listens until it is let go, however quiet the speaker.
      if (why === 'time limit' || (why && !(held && s.byButton))) return capture(s, why);
    }
    if (s.captions && before !== s.windows.length) previews.feed(s, engine);
  });
}
function feedWindow(s) {
  var window = s.pending;
  s.pending = Buffer.allocUnsafe(WINDOW);
  s.filled = 0;
  var mean = s.filter.process(window);
  var n = s.windows.push(window);
  if (n <= LEVEL_LOG && debug()) {
    s.levels.push(Math.round(mean));
    if (n === LEVEL_LOG) log('session ' + s.id + ' levels ' + s.levels.join(' '));
  }
  if (s.message && n % 2 === 0) send(s, {event: 'sttVoiceLevel', level: Math.min(100, Math.round(mean / 30))});
  if (n > s.detector.options.guard) {
    s.means.push(mean);
    meterEvent({mean: Math.round(mean), speechLevel: s.speechLevel});
  }
  return s.detector.feed(mean, engine.tinyasr ? window : null);
}
// Small models hear short words poorly if the last, partial 100 ms window
// is discarded. Keep complete 16-bit samples. Only count 20 ms or more as
// an extra detector window, so a stray final sample cannot trigger speech.
function capturedAudio(s, reason) {
  var tail = s.pending.slice(0, s.filled & ~1);
  var mean = tail.length ? s.filter.process(tail) : 0;
  if (tail.length >= 640) {
    s.detector.feed(mean, engine.tinyasr ? tail : null);
    s.windows.push(tail);
    tail = null;
  }
  // A held recording can hit the remote's stream limit before key-up.
  // Its softer opening and ending still belong to the requested phrase.
  var range = s.detector.range(reason === 'released' || (s.byButton && held));
  if (!range) return null;
  var windows = s.windows.slice(range[0], range[1]);
  if (tail && tail.length && range[1] === s.windows.length) windows.push(tail);
  s.windows = [];
  s.pending = null;
  // The meter skips the startup guard. Align its levels with the retained
  // windows, leaving the last partial window at the preceding gain.
  var guard = s.detector.options.guard;
  var levels = engine.tinyasr ? s.means.slice(range[0] - guard, range[1] - guard) : null;
  return Audio.prepare(Buffer.concat(windows), levels);
}
function capture(s, why) {
  if (s.closed || s.state !== 'listening') return;
  // Buffered microphone data can arrive and end before a hold is confirmed.
  // A tap still cancels it. A genuine hold or an app request can use it.
  if (s.confirmed === false) { s.pendingEnd = why; return; }
  s.state = 'recognising';
  stopMic(s);
  if (debug() && s.means.length) log('session ' + s.id + ' levels ' + JSON.stringify(Detector.summary(s.means)));
  if (s.tuning) finishTuning(s);
  // Set up from the app's page only measures the phrase: its words are not wanted.
  if (s.tuning && s.quiet) return close(s, 'set up');
  var pcm = capturedAudio(s, why);
  if (!pcm) return fail(s, 'Nothing heard', 'nothing heard');
  status(s, 'recognising', 'Recognising');
  var t = Date.now();
  decode(pcm, function (err, text) {
    log('session ' + s.id + ' (' + why + ') ' + (pcm.length / 2 / 16000).toFixed(2) + ' s decoded in ' + (Date.now() - t) + 'ms' +
      (err ? ': ' + err : debug() ? ': ' + JSON.stringify(text) : ''));
    if (s.closed) return;
    var clean = cleanText(text);
    if (err || !clean) {
      if (err && err.message === 'low memory') return fail(s, LOW_MEMORY, 'low memory');
      return fail(s, err ? 'Speech recognition failed' : 'Nothing recognised', err ? 'recognition failed' : 'nothing recognised');
    }
    s.state = 'done';
    if (s.captions) captions.publish(s.captionSession, clean, true);
    if (s.message) {
      if (s.captions) {
        s.keepCard = true;
        showHeard(s, clean, '');
      }
      appResult(s);
      send(s, {event: 'sttResult', text: [clean]});
      return close(s, 'ok');
    }
    if (s.overlay && s.captions) card('heard', '', '', false, '', 0, s);
    s.keepCard = !s.plain || s.captions;
    deliver(s, clean);
    close(s, 'ok');
  }, s);
}
// Quotation marks can turn a spoken title into an exact-match search. Apply
// the same normalization before showing words and before any app receives them.
function cleanText(text) {
  // Don't join the title to a neighbouring word when the model omitted a space.
  var plain = String(text || '')
    .replace(/([a-zа-яё0-9])["«»‹›“”„‟❝❞＂]+(?=[a-zа-яё0-9])/gi, '$1 ')
    .replace(/["'`«»‹›‘’‚‛“”„‟❛❜❝❞＂＇「」『』〝〞〟]/g, '')
    .replace(/\s+/g, ' ').trim().replace(/[.?!,]+$/, '').trim();
  return unrepeat(correctNames(plain));
}
// Smaller models can loop on one to four words. Keep three repetitions
// intact for titles such as "Bye Bye Bye", but collapse longer loops.
function unrepeat(text) {
  return text.replace(/(^|\s)((?:\S+\s+){0,3}?\S+)(?:\s+\2){3,}(?=\s|$)/gi, '$1$2');
}
// Resolve the target while listening. The floating card can itself be reported
// as foreground, and a user may switch apps while recognition is running.
function rememberTarget(s) {
  if (s.quiet) return;
  s.focus = focusGeneration;
  s.targetPending = true;
  function ready() {
    s.targetPending = false;
    var pending = s.targetReady;
    s.targetReady = null;
    if (pending && s.id === count) pending();
  }
  bus(MANAGER + 'getForegroundAppInfo', {}, function (o) {
    if (s.id !== count || (s.closed && s.state !== 'done')) return ready();
    if (o.appId && o.returnValue !== false && o.appId !== CARD_APP) {
      s.target = lastForeground = o.appId;
    } else if (o.appId === CARD_APP && lastForeground) {
      // A previous result's card may still be visible when the next phrase
      // starts. Accept its underlying app only if it is seen again.
      s.target = lastForeground;
      s.targetInherited = true;
    }
    if (!s.message && s.target === YouTube.STOCK) {
      return bus(MANAGER + 'getAppInfo', {id: s.target}, function (info) { s.info = info.appInfo; ready(); });
    }
    ready();
  });
}
function appResult(s) {
  if (s.quiet) return;
  toast(YouTube.isYouTube(s.target) ? 'Searching YouTube' : 'Voice input recognised');
}
function searchYouTube(s, id, text) {
  var params = YouTube.search(id, text, s.info);
  bus(MANAGER + 'launch', {id: id, params: params}, function (reply) {
    if (s.id !== count) return;
    if (reply.returnValue) toast('Searching YouTube');
    else toast('YouTube could not open the search');
  });
}
function typeText(s, text) {
  ime('insertText', {text: text, replace: false}, function (ok) {
    if (s.id !== count) return;
    if (!ok) return toast('The text box did not accept voice input');
    toast('Text entered');
    setTimeout(function () {
      if (s.id !== count || !field || s.focus !== focusGeneration) return;
      bus(MANAGER + 'getForegroundAppInfo', {}, function (o) {
        if (s.id === count && field && s.focus === focusGeneration &&
            o.returnValue !== false && o.appId === s.target) ime('sendEnterKey', {});
      });
    }, ENTER_WAIT);
  });
}
// A page without an active input cannot receive insertText, even if the
// browser reports success. Keep one phrase in memory for the next click.
// The foreground subscription also catches leaving and returning to the
// browser before the click. No URL, page content or browser history is read.
var selection = null;
function forgetSelection() {
  var old = selection;
  if (!old) return;
  selection = null;
  clearTimeout(old.timer);
  hang(old.watch);
  meterEvent({selectUntil: 0});
}
function waitForSearch(s, text) {
  if (!watcher || field || s.focus !== focusGeneration) return showHeard(s, text, '');
  var watch;
  try { watch = handles[0].subscribe(MANAGER + 'getForegroundAppInfo', '{"subscribe":true}'); }
  catch (e) { return showHeard(s, text, 'Select a text box first'); }
  s.selectUntil = Date.now() + SELECT_WAIT;
  var pending = selection = {id: s.id, text: text, until: s.selectUntil, watch: watch,
    timer: setTimeout(forgetSelection, SELECT_WAIT)};
  watch.addListener('response', function (msg) {
    if (selection !== pending) return;
    var o;
    try { o = JSON.parse(msg.payload()); } catch (e) {}
    if (!o || o.returnValue === false || o.subscribed === false ||
        (o.appId !== BROWSER && o.appId !== CARD_APP)) forgetSelection();
    else if (o.appId === BROWSER) {
      pending.ready = true;
      if (pending.focus !== undefined) submitSelection(pending);
    }
  });
  // The prompt needs no copy of the phrase on disk when captions are off.
  card('heard', '', 'Select search box', false, '', 0, s);
}
function selected(widget) {
  var pending = selection;
  if (!pending) return;
  if (pending.focus !== undefined || !Keyboard.searchField(widget)) return forgetSelection();
  // A fast click can arrive before the first foreground subscription reply.
  pending.focus = focusGeneration;
  if (pending.ready) submitSelection(pending);
}
function submitSelection(pending) {
  forgetSelection();
  if (Date.now() >= pending.until) return;
  deliver({id: pending.id, plain: true, focus: pending.focus, target: BROWSER}, pending.text);
}
function deliver(s, text, retry) {
  if (s.id !== count) return;
  if (s.targetPending) {
    s.targetReady = function () { deliver(s, text); };
    return;
  }
  if (!s.target) {
    if (!s.plain) card('close');
    return toast('Voice input lost focus');
  }
  bus(MANAGER + 'getForegroundAppInfo', {}, function (o) {
    if (s.id !== count) return;
    if (!retry && s.targetInherited && o.appId === CARD_APP && !s.plain) {
      // Repeated commands can see the previous card and their own card
      // instead of the app. Give the panel time to reveal its underlying app.
      card('close');
      setTimeout(function () { deliver(s, text, true); }, CARD_CLOSE_WAIT);
      return;
    }
    var id = o.appId === CARD_APP && !s.targetInherited ? s.target : o.appId;
    if (o.returnValue === false || id !== s.target) {
      if (!s.plain) card('close');
      return toast('Voice input lost focus');
    }
    if (s.plain && (!field || privateField || s.focus !== focusGeneration)) return toast('The text box lost focus');
    if (YouTube.isYouTube(id)) {
      if (!s.plain) showHeard(s, text, '');
      return searchYouTube(s, id, text);
    }
    if (s.plain) return typeText(s, text);
    if (id === BROWSER) return waitForSearch(s, text);
    if (id === KODI) return kodi(text, s);
    if (id === APP_ID) {
      var inline = showTestResult(text);
      toast('Voice input recognised');
      if (inline && s.captions) return card('close');
      return showHeard(s, text, '');
    }
    toast('No text box is selected');
    showHeard(s, text, 'No text box is selected');
  });
}
function registerRecognition(s, m, h) {
  if (m && h && ((m.isSubscription && m.isSubscription()) || /"subscribe"\s*:\s*true/.test(String(m.payload())))) {
    try { h.subscriptionAdd(m.uniqueToken(), m); } catch (e) { warn('recognition subscription: ' + e); }
  }
  s.message = m;
  s.handle = h;
  send(s, {event: 'registered'});
  send(s, {event: 'sttStart'});
  // An explicit Web Speech request confirms the interaction even when its
  // accompanying hardware press has yet to reach the hold threshold.
  if (m && s.confirmed === false) confirmHold(s);
}
function confirmHold(s) {
  clearTimeout(s.confirmTimer);
  if (s.closed || s.state !== 'listening' || s.confirmed !== false) return;
  s.confirmed = true;
  if (s.plain && !s.overlay) status(s, 'listening', 'Listening');
  if (s.pendingEnd) capture(s, s.pendingEnd);
  else if (s.captions) previews.feed(s, engine);
}
function start(m, h, earlyHold) {
  if (shuttingDown) return;
  forgetSelection();
  if (!m && privateField) return toast('Voice input is off for private fields');
  // This app's own page can ask for a phrase with no orb or toast: {"localvoice": {"quiet": true}}.
  var quiet = false;
  try { quiet = !!(m && JSON.parse(m.payload()).localvoice.quiet); } catch (e) {}
  // Some apps open Web Speech in response to the remote button. Hand the ongoing
  // phrase to that request so the microphone stays open and the first words survive.
  if (m && !quiet && held && current && !current.message && !current.tuning &&
      current.state === 'listening' && Date.now() - current.begun < DEVICE_WAIT) {
    return registerRecognition(current, m, h);
  }
  if (current) { current.keepCard = true; close(current, 'replaced by a new request'); }
  count++;
  var hidrawRemote = fs.existsSync(HIDRAW_SERVICE);
  var s = current = {id: count, message: m, handle: h, byButton: !m || (held && Date.now() - pressed < DEVICE_WAIT), quiet: quiet, keepCard: false, plain: field, ticket: 'localvoice' + count, begun: Date.now(), state: 'listening',
    splitMic: hidrawRemote, input: microphone(hidrawRemote),
    speechLevel: speechLevel(), tuning: tuneAsked(), means: [], windows: [], levels: [], bytes: 0, closed: false,
    pending: Buffer.allocUnsafe(WINDOW), filled: 0, filter: new Audio.Filter(),
    sock: null, stream: null, socketPath: null, retried: false, waitForMic: hidrawRemote && !quiet && !field,
    shortHold: !!earlyHold, confirmed: !earlyHold};
  if (!overlay.onDemand && !overlay.ready()) cardInstalled();
  s.overlay = s.plain && !privateField && !s.quiet && (overlay.ready() || overlay.onDemand);
  if (s.overlay) s.waitForMic = hidrawRemote;
  s.captions = !s.quiet && (!s.plain || s.overlay) && !s.tuning && fs.existsSync(CAPTIONS);
  s.captionSession = s.captions ? t0 + '-' + s.id : null;
  captions.begin(s.captionSession);
  // The split HID capture service can deliver speech in the first window. Keep the startup
  // noise guard for the legacy service.
  s.detector = new Detector({speechLevel: s.speechLevel, guard: hidrawRemote ? 0 : Detector.GUARD});
  registerRecognition(s, m, h);
  if (blocked()) return fail(s, BLOCKED, 'blocked');
  // The phrase is heard while the model loads, and recognised once it has. Set up from the app's
  // page needs no model.
  if (s.tuning && s.quiet) {
    log('session ' + s.id + ' is set up');
  } else if (!engine.ready) {
    if (!modelDir()) return fail(s, 'Open Local Voice to download a speech model', 'no model');
    wake();
    if (!engine.child) return fail(s, engine.lowMemory ? LOW_MEMORY : 'Voice is starting, try again in a moment', engine.lowMemory ? 'low memory' : 'engine not ready');
    log('session ' + s.id + ' waits for the model');
  } else {
    clearTimeout(engine.idle);
  }
  if (earlyHold) {
    // Warm up the HID microphone and the hidden card while the press is being
    // confirmed. The first PCM received still belongs to this phrase.
    s.confirmTimer = setTimeout(function () { confirmHold(s); }, Math.max(0, HOLD_WAIT - (Date.now() - pressed)));
  }
  openMic(s);
  rememberTarget(s);
  if (!earlyHold || !s.plain || s.overlay) status(s, 'listening', 'Listening');
}
function sender(m) {
  try { if (m.applicationID()) return m.applicationID(); } catch (e) {}
  try { return m.senderServiceName(); } catch (e) { return ''; }
}
function cancel(m) {
  var ticket = '';
  try { ticket = JSON.parse(m.payload()).voiceTicket || ''; } catch (e) {}
  if (!current || current.state === 'done') return;
  var from = sender(m);
  if (ticket ? ticket === current.ticket :
      current.message && from && from === sender(current.message)) close(current, 'cancelled');
}
function subscriptionCancelled(m, h) {
  var token = m.uniqueToken();
  delete meters[token];
  if (testPage && testPage.uniqueToken() === token) testPage = null;
  captions.cancel(token);
  overlay.cancel(token);
  if (current && current.message && current.handle === h && current.message.uniqueToken() === token) {
    current.replyCancelled = true;
    close(current, 'subscription cancelled');
  }
}

function buttonMode() {
  try {
    var mode = fs.readFileSync(BUTTON, 'utf8').trim();
    if (mode === 'none' || mode === 'click') return mode;
  } catch (e) {}
  return 'hold';
}
// The remote's button. By default it listens only while held, so that a stray press does nothing.
// With click or hold, a tap also listens, until the speaker stops. A press while a phrase is being
// listened to or recognised cancels it, so nothing is typed, and if held it starts a new one.
// With none it is ignored, and apps can still use their own microphone buttons.
function startIfHeld(mode) {
  if (mode === 'hold' && fs.existsSync(HIDRAW_SERVICE)) return start(null, null, true);
  holdTimer = setTimeout(function () { if (held && !current) start(null); }, HOLD_WAIT);
}
function buttonDown(mode) {
  // A disconnected remote can lose its release event. Do not stay latched forever.
  if (held && Date.now() - pressed < 12000) return;
  held = true;
  pressed = Date.now();
  if (selection) {
    // A tap dismisses the prompt in both button modes. Don't reopen the
    // microphone unless the user keeps holding for a new phrase.
    forgetSelection();
    holdTimer = setTimeout(function () { if (held && !current) start(null); }, HOLD_WAIT);
    return;
  }
  if (current && current.message && current.state === 'listening') {
    current.byButton = true;
    return;
  }
  if (current && (current.state === 'listening' || current.state === 'recognising')) {
    close(current, 'cancelled with the button');
    return startIfHeld(mode);
  }
  if (mode === 'hold') return startIfHeld(mode);
  if (!current) start(null);
}
function buttonUp(mode) {
  if (!held) return;
  held = false;
  clearTimeout(holdTimer);
  var s = current, duration = Date.now() - pressed;
  if (!s || !s.byButton || s.state !== 'listening') return;
  if (mode === 'hold' && duration < HOLD_WAIT) {
    if (s.message) return; // the app's mic still listens until silence
    if (s.shortHold) return close(s, 'short press');
  }
  if (mode === 'hold' || duration >= TAP) capture(s, 'released');
}
function keyEvent(m) {
  var event = '';
  try { event = String(JSON.parse(m.payload()).event || ''); } catch (e) {}
  var mode = buttonMode();
  log('mic button ' + event + ' (' + mode + ')');
  if (mode === 'none') {
    held = false;
    clearTimeout(holdTimer);
    return;
  }
  if (event === 'down') buttonDown(mode);
  else if (event === 'up') buttonUp(mode);
}

// The input service stays silent towards this service's bus name, whose permissions LG's service
// never needed, so these calls go through luna-send, which it does answer.
// Types into Kodi's keyboard, leaving it open to check or change before choosing Done. With no
// keyboard open the text would go nowhere, so Kodi is asked which window is showing first.
function kodi(text, session) {
  var sessionId = session.id;
  var sock = net.connect(KODI_PORT, '127.0.0.1'), buf = '', asked = 0, finished = false;
  function call(method, params) {
    asked++;
    sock.write(JSON.stringify({jsonrpc: '2.0', id: asked, method: method, params: params}));
  }
  function end(hint, lostFocus) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    sock.destroy();
    if (sessionId !== count) return;
    toast(hint || 'Text entered in Kodi');
    if (lostFocus) return card('close');
    showHeard(session, text, hint);
  }
  var timer = setTimeout(function () { log('Kodi did not answer'); end(KODI_OFF); }, KODI_WAIT);
  sock.on('connect', function () {
    call('GUI.GetProperties', {properties: ['currentwindow']});
  });
  // Kodi sends each answer as a bare JSON object, and its own notifications between them.
  sock.on('data', function (d) {
    buf += d;
    var o;
    while ((o = next())) answer(o);
  });
  function next() {
    var depth = 0, quoted = false, escaped = false;
    for (var i = 0; i < buf.length; i++) {
      var c = buf[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        var one = buf.slice(0, i + 1);
        buf = buf.slice(i + 1);
        try { return JSON.parse(one); } catch (e) { return {}; }
      }
    }
    return null;
  }
  function answer(o) {
    if (sessionId !== count) return end('');
    if (o.id === 1) {
      var w = o.result && o.result.currentwindow || {};
      if (KODI_KEYBOARDS.indexOf(w.id) < 0) {
        log('no keyboard open in Kodi');
        return end('No text box is selected');
      }
      log('typing into Kodi');
      return bus(MANAGER + 'getForegroundAppInfo', {}, function (reply) {
        if (finished || sessionId !== count) return;
        if (reply.returnValue === false || (reply.appId !== KODI && reply.appId !== CARD_APP)) {
          return end('Voice input lost focus', true);
        }
        call('Input.SendText', {text: text, done: false});
      });
    }
    if (o.id === 2) {
      if (o.error) warn('Kodi refused the text');
      // The card shows the words, which also ends its Recognising.
      end(o.error ? 'Kodi did not take the text' : '');
    }
  }
  sock.on('error', function (e) {
    log('Kodi: ' + e.code);
    end(KODI_OFF);
  });
}
function ime(method, body, done) {
  cp.execFile('luna-send', ['-n', '1', IME + method, JSON.stringify(body)], {timeout: IME_WAIT}, function (err, out) {
    if (!done) return;
    var ok = false;
    try { ok = !err && JSON.parse(out).returnValue === true; } catch (e) {}
    done(ok);
  });
}
var focusGeneration = 0, privateField = false;
// Which text box is selected, if any. The answer only comes when it changes, so stay subscribed.
function watchField() {
  var c = watcher = cp.spawn('luna-send', ['-i', IME + 'registerRemoteKeyboard', '{"subscribe":true}'], {stdio: ['ignore', 'pipe', 'ignore']});
  Keyboard.watch(c.stdout, function (widget, changed) {
    if (watcher !== c) return;
    var hidden = !!Keyboard.privateField(widget);
    if (!changed && !!widget === field && hidden === privateField) return;
    focusGeneration++;
    field = !!widget;
    privateField = hidden;
    if (hidden && current && !current.quiet) close(current, 'private field selected');
    if (!field) overlay.prepare();
    log(field ? 'text box selected' : 'text box left');
    selected(widget);
  });
  c.on('error', function (e) { warn('text box watch: ' + e); });
  c.on('close', function () {
    if (watcher !== c) return;
    watcher = null;
    forgetSelection();
    privateField = false;
    focusGeneration++;
    field = false;
    setTimeout(watchField, FIELD_RETRY);
  });
}
process.on('exit', function () {
  if (watcher) watcher.kill();
  if (engine.child) engine.child.kill();
  if (handles) forgetEngineModel();
});
process.on('SIGTERM', function () {
  shuttingDown = true;
  overlay.send({state: 'quit'});
  if (current) close(current, 'service stopping');
  if (!micStopping) process.exit(0);
});
function forgetEngineModel() {
  try { fs.unlinkSync(ENGINE_MODEL); } catch (e) {}
}
// models.js sends this when the chosen model changes.
process.on('SIGUSR2', function () {
  engine.fails = 0;
  engine.failedModels = Object.create(null);
  forgetEngineModel();
  if (current) close(current, 'model changed');
  if (engine.child) {
    engine.switching = true;
    stopEngine();
  } else begin();
});
// ctl.sh sends this when the performance setting changes.
process.on('SIGUSR1', function () {
  log('performance: ' + engineMode());
  begin();
});
// Always loads the model now; demand names the model that will load and leaves it unloaded until
// a press, or unloads it after a while if it is loaded.
function begin() {
  if (!handles) return;
  if (engineMode() === 'always') return wake();
  clearTimeout(engine.retry);
  if (!engine.ready) try { fs.writeFileSync(ENGINE_MODEL, modelDir()); } catch (e) {}
  scheduleUnload();
}

// --- the bus -------------------------------------------------------------------------------

function request(m, h) {
  var method = m.method();
  if (method === 'recognizeVoiceWithDetails' || method === 'recognizeVoice') return start(m, h);
  if (method === 'getVoiceUiEvents') {
    var options;
    try { options = JSON.parse(m.payload()); } catch (e) {}
    if (options && options.subscribe === true) {
      if (options.captions === true) return captions.watch(m, h, options.captionSession);
      if (options.overlay === true) return overlay.watch(m, h);
      return watchMeter(m, h, options.results === true);
    }
  }
  if (method === 'cancelRecognition') cancel(m);
  if (method === 'setInputEvent') keyEvent(m);
  if (method === 'getSupportedLanguages') {
    var query;
    try { query = JSON.parse(m.payload()); } catch (e) {}
    var model = engine.child && engine.model || modelDir();
    return m.respond(JSON.stringify({returnValue: true, voiceEngines: {},
      voiceLanguages: Models.voiceLanguages(model, query && query.languageCodes)}));
  }
  var o = {returnValue: true};
  if (/"subscribe"\s*:\s*true/.test(String(m.payload()))) o.subscribed = true;
  m.respond(JSON.stringify(o));
}

// Every method LG's service declares, so that nothing falls through to "unknown method".
var methods = {};
(fs.readFileSync(API, 'utf8').match(/com\.webos\.service\.voiceconductor\/[A-Za-z0-9_\/]+/g) || []).forEach(function (p) {
  var rest = p.slice(NAME.length), at = rest.lastIndexOf('/');
  var category = rest.slice(0, at) || '/', method = rest.slice(at + 1);
  if (method && method !== '*') (methods[category] = methods[category] || {})[method] = 1;
});
['/', '/system'].forEach(function (c) {
  methods[c] = methods[c] || {};
  ['recognizeVoice', 'recognizeVoiceWithDetails', 'cancelRecognition', 'setInputEvent', 'getSupportedLanguages'].forEach(function (n) { methods[c][n] = 1; });
});
methods['/interactor'] = methods['/interactor'] || {};
['register', 'setContext', 'reportActionResult'].forEach(function (n) { methods['/interactor'][n] = 1; });

var tries = 0;
// A newer palmbus rejects the public/private argument. Only fall back on
// constructor errors about that signature, never on a busy name or a failed
// method registration. The normal retry cleans up a partial pair first.
var singleBus = false;
function openHandles(opened) {
  if (!singleBus) {
    try {
      opened.push(new palmbus.Handle(NAME, false));
      opened.push(new palmbus.Handle(NAME, true));
      return;
    } catch (e) {
      if (!/basic_string|legacy type|invalid.*arguments?|too many arguments/i.test(String(e))) throw e;
      singleBus = true;
      if (opened.length) throw e;
    }
  }
  opened.push(new palmbus.Handle(NAME));
}
function take() {
  var opened = [];
  try {
    openHandles(opened);
    opened.forEach(function (h) {
      Object.keys(methods).forEach(function (c) {
        Object.keys(methods[c]).forEach(function (n) { h.registerMethod(c, n); });
      });
      h.addListener('request', function (m) { request(m, h); });
      h.addListener('cancel', function (m) { subscriptionCancelled(m, h); });
    });
  } catch (e) {
    opened.forEach(function (h) { try { h.unregister(); } catch (ignored) {} });
    if (tries === 1) {
      try { fs.writeFileSync(REGISTRATION_FAILED, String(process.pid)); } catch (ignored) {}
    }
    if (++tries > 40) { warn('gave up on the name: ' + e); process.exit(1); }
    return setTimeout(take, 1000);
  }
  handles = opened;
  try { fs.unlinkSync(REGISTRATION_FAILED); } catch (ignored) {}
  log('name taken after ' + tries + ' retries');
  watchField();
  cardInstalled();
  overlay.start(handles[0]);
  begin();
}
take();
setInterval(function () { return handles; }, 0x7fffffff);
