// Manages speech models, run as root by ctl.sh. Each command prints one line of JSON.
//   models.js status      the list in models.json, what is installed and any download
//   models.js get <id>    start downloading a model in the background
//   models.js cancel      stop the download
//   models.js use <id>    choose an installed model
//   models.js language <id> <code> on|off    change automatic detection for this pack
//   models.js delete <id> remove an installed model
//   models.js migrate     move a model from the layout of 0.3.4
// Only models in models.json can be fetched. The engine runs as root and parses these files, so an
// address or checksum is never taken from a caller. Runs on node 8 with no modules.
'use strict';
var fs = require('fs'), path = require('path'), cp = require('child_process');

var ROOT = process.env.LV_MODELS || '/media/developer/localvoice';
var RUN = process.env.LV_RUN || '/tmp/localvoice';
var CHOSEN = process.env.LV_CHOSEN || '/var/lib/webosbrew/localvoice.model';
var LIST = JSON.parse(fs.readFileSync(path.join(__dirname, '../models.json'), 'utf8'));
var INSTALLED = ROOT + '/models', NEW = ROOT + '/new';
var JOB = RUN + '/model-job', ENGINE_MODEL = RUN + '/engine-model', SERVICE = RUN + '/node.pid';
var START_LOCK = JOB + '.start', CANCEL = JOB + '.cancel';
var SPARE_MB = 50;           // left free after the archive and the unpacked model both fit
var PROGRESS = 500;          // ms between progress reports
var STALL_SECONDS = '30';    // curl gives up after this long below STALL_RATE bytes a second
var STALL_RATE = '1024';
var WORKING = ['downloading', 'checking', 'unpacking'];
var probes = Object.create(null);

function read(file) { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { return ''; } }
function find(id) { return LIST.filter(function (m) { return m.id === id; })[0]; }
function enginePath(m) { return path.join(__dirname, '../runtime/bin/lvengine-' + m.engine); }
function supported(m) {
  if (!m || !m.engine) return true;
  if (probes[m.engine] === undefined) {
    probes[m.engine] = cp.spawnSync(enginePath(m), ['--probe'], {stdio: 'ignore'}).status === 0;
  }
  return probes[m.engine];
}
// Every required file must contain data. An incomplete extraction or a directory
// with the right filename cannot be passed to the recognition engine.
function complete(m, dir) {
  return m.files.every(function (f) {
    try {
      var file = fs.statSync(path.join(dir, f));
      return file.isFile() && file.size > 0 && (!m.unpackedBytes || file.size === m.unpackedBytes);
    } catch (e) { return false; }
  });
}
function installed(id) {
  var m = find(id);
  return !!m && complete(m, path.join(INSTALLED, id));
}
function chosen() { var id = read(CHOSEN); return installed(id) && supported(find(id)) ? id : ''; }
function remove(p) { cp.spawnSync('rm', ['-rf', p]); }
function mkdirs(p) { cp.spawnSync('mkdir', ['-p', p]); }
function freeMB() {
  try {
    var words = String(cp.execFileSync('df', ['-m', fs.existsSync(ROOT) ? ROOT : path.dirname(ROOT)])).trim().split(/\s+/);
    return parseInt(words[words.length - 3], 10) || 0;
  } catch (e) { return 0; }
}
function needMB(m) { return Math.ceil(m.bytes / 1048576) + m.diskMB + SPARE_MB; }

function alive(pid) {
  try { return Number.isInteger(pid) && pid > 1 && process.kill(pid, 0); } catch (e) { return false; }
}
function workerRunning(o) {
  if (!alive(o.pid)) return false;
  var args = read('/proc/' + o.pid + '/cmdline').split('\0');
  var index = args.indexOf(__filename);
  return index >= 0 && args[index + 1] === 'worker' && args[index + 2] === o.id;
}
function cancelToken(o) { return o.pid + ' ' + o.id; }
function job() {
  var o = null;
  try { o = JSON.parse(read(JOB)); } catch (e) {}
  if (o && WORKING.indexOf(o.state) >= 0 && !workerRunning(o)) {
    if (read(CANCEL) === cancelToken(o)) o.state = 'cancelled';
    else {
      o.state = 'failed';
      o.error = 'The download stopped unexpectedly';
    }
  }
  return o;
}
function working() { var o = job(); return !!o && WORKING.indexOf(o.state) >= 0; }
// Only one ctl invocation can claim a new download while its worker is starting.
function claimStart() {
  try { fs.mkdirSync(START_LOCK); return true; }
  catch (e) {
    // A ctl process interrupted during startup can have left the lock behind.
    try {
      if (Date.now() - fs.statSync(START_LOCK).mtime.getTime() < 10000 || working()) return false;
      fs.rmdirSync(START_LOCK);
      fs.mkdirSync(START_LOCK);
      return true;
    } catch (e) { return false; }
  }
}
function report(o) {
  var temp = JOB + '.' + process.pid + '.new';
  fs.writeFileSync(temp, JSON.stringify(o));
  fs.renameSync(temp, JOB);
}
// The service restarts the engine on this signal, picking up the chosen model.
function tellService() {
  var pid = Number(read(SERVICE));
  if (!alive(pid)) return;
  var args = read('/proc/' + pid + '/cmdline').split('\0');
  if (args.indexOf(path.join(__dirname, 'standin.js')) < 0) return;
  try { process.kill(pid, 'SIGUSR2'); } catch (e) {}
}

// Store the choices with the downloaded pack. A fresh install uses all
// languages, and removing the pack also removes its preferences.
function languageFile(m) { return path.join(INSTALLED, m.id, 'disabled-languages'); }
function disabledLanguages(m) {
  if (m.engine !== 'tinyasr' || m.languages.length < 2) return [];
  var codes = read(languageFile(m)).toLowerCase().split(/\s+/);
  var off = m.languages.filter(function (code) { return codes.indexOf(code) >= 0; });
  return off.length === m.languages.length ? [] : off;
}
// The webOS keyboard asks for a mapping from its own locale tags to
// recognition locales. An empty map leaves the mic waiting indefinitely.
function voiceLanguages(id, codes) {
  var m = find(id), disabled = m ? disabledLanguages(m) : [];
  var locales = Object.create(null);
  if (!Array.isArray(codes)) return locales;
  codes.forEach(function (tag) {
    if (typeof tag !== 'string' || !/^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(tag)) return;
    var code = tag.toLowerCase().split(/[-_]/)[0];
    if (code === 'cmn') code = 'zh';
    if (/^zh[-_]hant[-_]hk$/i.test(tag)) code = 'yue';
    var allowed = m && m.languages.indexOf(code) >= 0 && disabled.indexOf(code) < 0;
    locales[tag] = allowed ? tag.replace(/_/g, '-') : 'notSupported';
  });
  return locales;
}
function language(id, code, mode) {
  var m = find(id);
  if (!m || m.engine !== 'tinyasr' || !installed(id)) return {error: 'Download this TinyASR pack first'};
  if (m.languages.indexOf(code) < 0 || (mode !== 'on' && mode !== 'off')) return {error: 'Invalid language setting'};
  var off = disabledLanguages(m);
  if ((off.indexOf(code) >= 0) === (mode === 'off')) return {ok: true, disabledLanguages: off};
  if (mode === 'off') off.push(code);
  else off.splice(off.indexOf(code), 1);
  if (off.length === m.languages.length) return {error: 'Keep at least one language enabled'};
  var file = languageFile(m), temp = file + '.' + process.pid;
  try {
    fs.writeFileSync(temp, off.join(' ') + '\n');
    fs.renameSync(temp, file);
  } catch (e) {
    try { fs.unlinkSync(temp); } catch (ignored) {}
    return {error: 'Could not save the language setting'};
  }
  if (read(ENGINE_MODEL) === id || read(CHOSEN) === id) tellService();
  return {ok: true, disabledLanguages: off};
}

function status() {
  var free = freeMB();
  return {free: free, chosen: chosen(), running: read(ENGINE_MODEL), job: job(), models: LIST.filter(supported).map(function (m) {
    return {id: m.id, name: m.name, url: m.url, bytes: m.bytes, diskMB: m.diskMB, memoryMB: m.memoryMB,
      headroomMB: m.headroomMB || 0, speed: m.speed, recommended: !!m.recommended,
      languages: m.languages, disabledLanguages: disabledLanguages(m), description: m.description, engine: m.engine,
      installed: installed(m.id), needMB: needMB(m), room: free >= needMB(m)};
  })};
}
function get(id) {
  var m = find(id);
  if (!m) return {error: 'Unknown model'};
  if (!supported(m)) return {error: 'That model is unavailable on this TV'};
  if (!claimStart()) return {error: 'A download is already starting'};
  try {
    if (working()) return {error: 'A download is already running'};
    if (installed(id)) return {error: 'That model is already downloaded'};
    var free = freeMB();
    if (free < needMB(m)) return {error: 'Needs ' + needMB(m) + ' MB of free space, and there is ' + free + ' MB'};
    if (fs.existsSync(CANCEL)) fs.unlinkSync(CANCEL);
    var c = cp.spawn(process.execPath, [__filename, 'worker', id], {detached: true, stdio: 'ignore'});
    c.on('error', function () {});
    if (!c.pid) return {error: 'Could not start the download'};
    c.unref();
    report({id: id, state: 'downloading', done: 0, total: m.bytes, rate: 0, pid: c.pid});
    return {ok: true};
  } finally { fs.rmdirSync(START_LOCK); }
}
function cancel() {
  var o = job();
  if (o && WORKING.indexOf(o.state) >= 0) {
    fs.writeFileSync(CANCEL, cancelToken(o));
    try { process.kill(o.pid, 'SIGTERM'); } catch (e) {}
  }
  return {ok: true};
}
function saveChoice(id) {
  var temp = CHOSEN + '.' + process.pid;
  try {
    if (!id) { if (fs.existsSync(CHOSEN)) fs.unlinkSync(CHOSEN); }
    else {
      fs.writeFileSync(temp, id + '\n');
      fs.renameSync(temp, CHOSEN);
    }
    return true;
  } catch (e) {
    try { fs.unlinkSync(temp); } catch (ignored) {}
    return false;
  }
}
function use(id) {
  var m = find(id);
  if (!m || !installed(id)) return {error: 'That model is not downloaded'};
  if (!supported(m)) return {error: 'That model is unavailable on this TV'};
  if (!saveChoice(id)) return {error: 'Could not save the selected model'};
  tellService();
  return {ok: true};
}
function del(id) {
  if (!find(id)) return {error: 'Unknown model'};
  var o = job();
  if (o && o.id === id && working()) return {error: 'That model is downloading'};
  var wasChosen = read(CHOSEN) === id;
  var wasRunning = read(ENGINE_MODEL) === id;
  var dir = path.join(INSTALLED, id);
  remove(dir);
  if (fs.existsSync(dir)) return {error: 'Could not remove the model'};
  var saved = true;
  if (wasChosen) {
    var other = LIST.filter(function (m) { return supported(m) && installed(m.id); })[0];
    saved = saveChoice(other ? other.id : '');
  }
  if (wasChosen || wasRunning) tellService();
  if (!saved) return {error: 'Could not save the selected model'};
  return {ok: true};
}
function migrate() {
  var old = ROOT + '/base', id = 'moonshine-base-en';
  if (fs.existsSync(old + '/encoder_model.ort') && !installed(id)) {
    mkdirs(INSTALLED);
    fs.renameSync(old, path.join(INSTALLED, id));
  }
  if (read(CHOSEN) === 'base') fs.writeFileSync(CHOSEN, id + '\n');
  return {ok: true};
}

function curlError(code, stderr) {
  var http = /returned error: (\d+)/.exec(stderr);
  if (http) return 'The server answered ' + http[1] + ', so the file could not be fetched';
  if (code === 6 || code === 7) return 'Could not reach the server. Check the TV\'s connection';
  if (code === 28) return 'The download stalled';
  if (code === 23) return 'The TV ran out of disk space';
  return 'The download failed (curl error ' + code + ')';
}
// The background half of get. Only this process removes what it leaves in NEW.
function worker(id, retries) {
  var claim = job();
  if (!claim || claim.pid !== process.pid || claim.id !== id) {
    // The parent records the child PID immediately after spawning it. Wait for that claim if
    // this process starts before the parent finishes writing the job.
    if ((retries || 0) < 20) setTimeout(function () { worker(id, (retries || 0) + 1); }, 100);
    return;
  }
  var m = find(id), archive = NEW + '/model.tar', unpacked = NEW + '/unpacked';
  if (!m || !supported(m)) return;
  var state = {id: id, state: 'downloading', done: 0, total: m.bytes, rate: 0, pid: process.pid};
  var child = null, timer = null, cancelled = false;
  function finish(update) {
    clearInterval(timer);
    remove(NEW);
    Object.keys(update).forEach(function (k) { state[k] = update[k]; });
    report(state);
    process.exit(0);
  }
  function fail(error) { finish({state: 'failed', error: error}); }
  process.on('SIGTERM', function () {
    cancelled = true;
    if (child) child.kill();
    else finish({state: 'cancelled'});
  });
  function step(name, command, args, next, outputFile) {
    state.state = name;
    report(state);
    var err = '';
    var outputFd;
    try {
      if (outputFile) outputFd = fs.openSync(outputFile, 'w');
      child = cp.spawn(command, args, {stdio: ['ignore', outputFile ? outputFd : 'pipe', 'pipe']});
    } catch (e) { return fail('Could not run ' + command + ': ' + e.message); }
    finally { if (outputFd !== undefined) fs.closeSync(outputFd); }
    var out = '';
    if (child.stdout) child.stdout.on('data', function (d) { out += d; });
    child.stderr.on('data', function (d) { err += d; });
    child.on('error', function (e) { fail('Could not run ' + command + ': ' + e.message); });
    child.on('close', function (code) {
      child = null;
      if (cancelled) return finish({state: 'cancelled'});
      next(code, out, err);
    });
  }
  function done() {
    if (!complete(m, unpacked)) return fail('The model is incomplete');
    mkdirs(INSTALLED);
    remove(path.join(INSTALLED, id));
    try { fs.renameSync(unpacked, path.join(INSTALLED, id)); }
    catch (e) { return fail('Could not install the model: ' + e.message); }
    if (!chosen()) use(id);
    finish({state: 'done', done: m.bytes, total: m.bytes});
  }
  function unpack() {
    mkdirs(unpacked);
    if (m.unpackedBytes) {
      var file = path.join(unpacked, m.files[0]);
      return step('unpacking', 'gzip', ['-dc', archive], function (code) {
        if (code !== 0 || fs.statSync(file).size !== m.unpackedBytes) return fail('The file could not be unpacked');
        done();
      }, file);
    }
    // folder is the archive's top folder as tar lists it, "./" included where the archive has it.
    var strip = '--strip-components=' + m.folder.split('/').length;
    step('unpacking', 'tar', [m.gzip ? '-xzf' : '-xjf', archive, '-C', unpacked, strip].concat(m.files.map(function (f) { return m.folder + '/' + f; })), function (code) {
      if (code !== 0) return fail('The file could not be unpacked');
      done();
    });
  }
  remove(NEW);
  mkdirs(NEW);
  var last = 0, lastAt = Date.now();
  timer = setInterval(function () {
    // Unpacking counts from nothing again, up to the model's size on disk.
    if (state.state === 'unpacking') {
      state.total = m.unpackedBytes || m.diskMB * 1048576;
      state.done = m.files.reduce(function (sum, f) {
        try { return sum + fs.statSync(path.join(unpacked, f)).size; } catch (e) { return sum; }
      }, 0);
      return report(state);
    }
    if (state.state !== 'downloading') return;
    try { state.done = fs.statSync(archive).size; } catch (e) {}
    var now = Date.now();
    state.rate = Math.max(0, Math.round((state.done - last) * 1000 / (now - lastAt)));
    last = state.done;
    lastAt = now;
    report(state);
  }, PROGRESS);
  step('downloading', 'curl', ['-fsSL', '--connect-timeout', '20', '--speed-time', STALL_SECONDS, '--speed-limit', STALL_RATE, '-o', archive, m.url], function (code, out, err) {
    if (code !== 0) return fail(curlError(code, err));
    step('checking', 'sha256sum', [archive], function (code2, sum) {
      if (code2 !== 0 || sum.split(' ')[0] !== m.sha256) return fail('The file failed its checksum, so it was thrown away');
      unpack();
    });
  });
}

function main() {
  var command = process.argv[2], id = process.argv[3];
  mkdirs(RUN);
  if (command === 'worker') return worker(id);
  if (command === 'language') return console.log(JSON.stringify(language(id, process.argv[4], process.argv[5])));
  var commands = {status: status, get: get, cancel: cancel, use: use, delete: del, migrate: migrate};
  if (!commands[command]) return console.log(JSON.stringify({error: 'Unknown command'}));
  console.log(JSON.stringify(commands[command](id)));
}
if (require.main === module) main();
module.exports = {curlError: curlError, needMB: needMB, find: find, installed: installed, supported: supported,
  voiceLanguages: voiceLanguages,
  enginePath: enginePath, status: status, language: language, get: get, use: use, del: del, migrate: migrate, LIST: LIST};
