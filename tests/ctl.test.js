// Run with: node tests/ctl.test.js
// Runs the mount handling of app/init/ctl.sh against a fake mount table, so that it can be tested
// off the TV. As in mountinfo, the last line for a path is the mount on top.
'use strict';
var assert = require('assert'), cp = require('child_process'), fs = require('fs');
var os = require('os'), path = require('path');

var CTL = fs.readFileSync(path.join(__dirname, '../app/init/ctl.sh'), 'utf8');
var FUNCTIONS = CTL.slice(0, CTL.indexOf('case "$1" in\n    status)'));
var OURS = '/localvoice/stub', THEIRS = '/var/lib/webosbrew/lifesgoodwithoutspying.stub';
var EXE = '/usr/sbin/voiceconductor';

var FAKES = [
  'umount() {',
  '  awk -v p="$1" \'{ l[NR] = $0; if ($5 == p) last = NR }',
  '    END { for (i = 1; i <= NR; i++) if (i != last) print l[i] }\' "$MOUNTS" > "$MOUNTS.new"',
  '  mv "$MOUNTS.new" "$MOUNTS"',
  '}',
  'mount() { echo "9 1 0:1 /localvoice/stub $3 rw - tmpfs tmpfs rw" >> "$MOUNTS"; echo mount >> "$T/calls"; }',
  'systemctl() { echo "$2" >> "$T/calls"; }',
  'pidof() { return 1; }',
  'sleep() { :; }',
  'chmod() { :; }'
].join('\n');

function run(script, roots, functions) {
  var t = fs.mkdtempSync(path.join(os.tmpdir(), 'lv')).split(path.sep).join('/');
  fs.writeFileSync(t + '/mounts', roots.map(function (root, i) {
    return (100 + i) + ' 47 0:1 ' + root + ' ' + EXE + ' rw - ext4 /dev/x rw\n';
  }).join(''));
  fs.writeFileSync(t + '/calls', '');
  var r = cp.spawnSync('sh', ['-s'], {
    input: [functions || FUNCTIONS, FAKES, 'MOUNTS="$T/mounts"', 'RUN="$T"', 'CONF="$T/conf"', 'HIDRAW_SERVICE="$T/hidraw.service"',
      'CLAIM="$T/claim"', 'STANDIN="$T/standin"', 'LGWS_APPLIED="$T/applied"', 'LGWS_CONF="$T/saved"',
      'LGWS_EXCEPT="$T/exceptions"', 'LGWS_OLD_KEEP="$T/old-keep"', 'LGWS_LINK="$T/lgws-hook"', 'LGWS_CTL="$T/lgws-ctl"',
      'LINK="$T/60-localvoice"', 'EARLY_LINK="$T/39-localvoice"', 'HERE="$T/init"', 'mkdir -p "$HERE"', 'touch "$HERE/boot.sh"',
      'MODEL="$T/model"', 'LV_MODELS="$T/models"', 'LV_CHOSEN="$MODEL"', script, ''].join('\n'),
    encoding: 'utf8',
    timeout: 10000,
    env: Object.assign({}, process.env, {T: t})
  });
  function lines(file) { return fs.readFileSync(t + '/' + file, 'utf8').split('\n').filter(Boolean); }
  var result = {out: r.stdout.trim(), calls: lines('calls'), left: lines('mounts').map(function (l) { return l.split(' ')[3]; })};
  fs.rmSync(t, {recursive: true});
  if (r.error) throw r.error;
  return result;
}
function started(r) { return r.calls.indexOf('start') >= 0; }

var tests = {
  'distinguish loading memory, resident and swapped pages, and stale PIDs': function () {
    var mem = run([
      'echo 42 > "$RUN/engine-loading"; mkdir "$T/42"',
      'echo lvengine > "$T/42/cmdline"',
      'printf "VmRSS: 3072 kB\\n" > "$T/42/status"',
      'engine_memory; echo',
      'mv "$RUN/engine-loading" "$RUN/engine.pid"',
      'echo "VmSwap: 55296 kB" >> "$T/42/status"',
      'engine_memory; echo',
      'echo another-app > "$T/42/cmdline"; engine_memory'
    ].join('\n'), [], FUNCTIONS.replace(/\/proc\/\$p\//g, '$T/$p/'));
    var states = mem.out.split('\n').map(function (line) { return JSON.parse('{' + line + '}'); });
    assert.deepStrictEqual(states[0], {loaded: false, loading: true, engine_mb: 0, engine_swap_mb: 0, loading_mb: 3});
    assert.deepStrictEqual(states[1], {loaded: true, loading: false, engine_mb: 3, engine_swap_mb: 54, loading_mb: 0});
    assert.deepStrictEqual(states[2], {loaded: false, loading: false, engine_mb: 0, engine_swap_mb: 0, loading_mb: 0});
  },
  'install the correct companion for each OS and fall back after a rejected TopUI install': function () {
    var r = run([
      'APP="$T/app"; mkdir -p "$APP/card" "$APP.card"',
      'echo version > "$APP/card/version"; touch "$APP/card/topui.ipk"',
      'nyx_mock() { echo "$os"; }',
      'card_call() { case "$2" in *topui.ipk*) echo topui;; *) echo floating;; esac;',
      '  if [ "$os" = 10.3 ]; then echo version > "$APP.card/appinfo.json"; fi; }',
      'for os in 5.4 6.0 7.3 8.0 9.2 unknown 11.0 10.3; do install_card; done',
      'install_card'
    ].join('\n'), [], FUNCTIONS.replace(/nyx-cmd/g, 'nyx_mock'));
    assert.deepStrictEqual(r.out.split('\n'), Array(6).fill('floating').concat(['topui', 'floating', 'topui']));
  },
  'captions default off and toggle independently of toasts': function () {
    var command = CTL.slice(CTL.indexOf('\n    captions)'), CTL.indexOf('\n    words)'));
    var r = run([
      'CAPTIONS="$T/captions"; TOASTS="$T/toasts"',
      'json() { printf "%s %s %s\\n" "$1" "$(captions_json)" "$(toasts_json)"; }',
      'change() { case "$1" in ' + command + '\n esac; }',
      'json true; change captions on; touch "$TOASTS"; change captions off; change captions invalid'
    ].join('\n'), []);
    assert.deepStrictEqual(r.out.split('\n'), ['true false false', 'true true false', 'true false true', 'false false true']);
  },
  'give_back takes off our stub and starts LG\'s service': function () {
    var r = run('give_back', [OURS]);
    assert.deepStrictEqual(r.left, []);
    assert(started(r));
  },
  'give_back never removes their stub or starts LG\'s service': function () {
    var r = run('give_back', [THEIRS]);
    assert.deepStrictEqual(r.left, [THEIRS]);
    assert(!started(r));
  },
  'give_back leaves their stub on top of ours': function () {
    var r = run('give_back', [OURS, THEIRS]);
    assert.deepStrictEqual(r.left, [OURS, THEIRS]);
    assert(!started(r));
  },
  'give_back keeps LG\'s service off when their stub is under ours': function () {
    var r = run('give_back', [THEIRS, OURS]);
    assert.deepStrictEqual(r.left, [THEIRS]);
    assert(!started(r));
  },
  'stop waits while their stub covers ours': function () {
    assert.strictEqual(run('ours_below && echo below', [OURS, THEIRS]).out, 'below');
  },
  'stop does not wait for a stub that is not over ours': function () {
    [[THEIRS], [OURS], []].forEach(function (roots) {
      assert.strictEqual(run('ours_below && echo below', roots).out, '');
    });
  },
  'hide_lg uses a stub that is already there': function () {
    var r = run('hide_lg', [THEIRS]);
    assert.deepStrictEqual(r.left, [THEIRS]);
    assert.deepStrictEqual(r.calls, []);
  },
  'hide_lg binds when nothing hides LG\'s program': function () {
    assert.deepStrictEqual(run('hide_lg', []).left, [OURS]);
  },
  'claim_name writes the pid, its start time and the app, and spares a pid that is not the stand-in': function () {
    var out = run('echo "exception.$ID:claim:$NAME=on" > "$LGWS_APPLIED"; echo $$ > "$STANDIN"; ' +
      'claim_name $$; echo alive; cat "$CLAIM"; echo "$$ $(start_time $$)"', []).out.split('\n');
    assert.strictEqual(out[0], 'alive');
    assert.strictEqual(out[1], out[2] + ' com.haywire.localvoice');
    assert(/^\d+ \d+$/.test(out[2]), out[2]);
  },
  'lgws_allows reads the last applied setting for this app': function () {
    function allows(applied) {
      return run('printf "' + applied + '" > "$LGWS_APPLIED"; lgws_allows keep:voiceinput && echo yes || echo no', []).out;
    }
    var key = 'exception.com.haywire.localvoice:keep:voiceinput';
    assert.strictEqual(allows(key + '=on\\n'), 'yes');
    assert.strictEqual(allows(key + '=off\\n'), 'no');
    assert.strictEqual(allows(key + '=on\\n' + key + '=off\\n'), 'no');
    assert.strictEqual(allows('exception.com.other:keep:voiceinput=on\\n'), 'no');
    assert.strictEqual(allows(''), 'no');
  },
  'boot can start immediately when LGWS is not enabled': function () {
    assert.strictEqual(run('boot_allowed boot-early && echo yes', []).out, 'yes');
  },
  'early boot respects saved and applied LGWS settings, even before there are stubs': function () {
    var lines = run([
      'ln -s "$T/unused" "$LGWS_LINK"',
      'check() { boot_allowed boot-early && echo yes || echo no; }',
      'check',
      'echo voice.stop=off > "$LGWS_CONF"',
      'check',
      'cp "$LGWS_CONF" "$LGWS_APPLIED"',
      'check',
      'echo voice.stop=on > "$LGWS_CONF"',
      'check',
      'printf "keep voiceinput\nclaim %s\n" "$NAME" > "$LGWS_EXCEPT"',
      'printf "exception.%s:keep:voiceinput=on\nexception.%s:claim:%s=on\n" "$ID" "$ID" "$NAME" >> "$LGWS_CONF"',
      'check',
      'cp "$LGWS_CONF" "$LGWS_APPLIED"',
      'check',
      'touch "$HIDRAW_SERVICE"',
      'check',
      'echo "exception.$ID:keep:voiceinput_hidraw=on" >> "$LGWS_CONF"',
      'cp "$LGWS_CONF" "$LGWS_APPLIED"',
      'check',
      'echo "keep voiceinput_hidraw" >> "$LGWS_EXCEPT"',
      'check',
      'echo "exception.$ID:claim:$NAME=off" >> "$LGWS_CONF"',
      'check',
      'boot_allowed boot-late && echo yes || echo no',
      'cp "$LGWS_CONF" "$LGWS_APPLIED"',
      'boot_allowed boot-late && echo yes || echo no'
    ].join('\n'), []).out.split('\n');
    assert.deepStrictEqual(lines, ['no', 'no', 'yes', 'no', 'yes', 'yes', 'no', 'no', 'yes', 'no', 'yes', 'no']);
  },
  'late boot does not claim voice before an unapproved LGWS stand-in has started': function () {
    var r = run([
      'touch "$LGWS_LINK"',
      'echo enabled=1 > "$CONF"',
      'start() { echo starting; }',
      'boot_start boot-late',
      'echo voice.stop=off > "$LGWS_APPLIED"',
      'boot_start boot-late'
    ].join('\n'), []);
    assert.strictEqual(r.out, 'starting');
  },
  'boot hooks do not start a disabled or explicitly stopped service': function () {
    var r = run([
      'start() { echo starting "$1"; }',
      'boot_start boot-early',
      'echo enabled=1 > "$CONF"',
      'boot_start boot-early',
      'touch "$RUN/boot-stopped"',
      'boot_start boot-late'
    ].join('\n'), []);
    assert.strictEqual(r.out, 'starting');
  },
  'start installs the new hook on an enabled upgrade without duplicating an existing worker': function () {
    var r = run([
      'echo enabled=1 > "$CONF"',
      'ln -sf "$HERE/boot.sh" "$LINK"',
      'supervisor_running() { return 0; }',
      'json() { :; }',
      'sync_card() { :; }',
      'start',
      '[ -L "$EARLY_LINK" ] && [ -L "$LINK" ] && echo installed'
    ].join('\n'), []);
    assert.strictEqual(r.out, 'installed');
    assert.deepStrictEqual(r.calls, []);
  },
  'model migration is needed only for a legacy layout or selection': function () {
    var lines = run([
      'check() { needs_migration && echo yes || echo no; }',
      'check',
      'echo tinyasr-en-ru > "$MODEL"',
      'check',
      'echo " base " > "$MODEL"',
      'check',
      'echo moonshine-base-en > "$MODEL"',
      'mkdir -p "$LV_MODELS/base"; touch "$LV_MODELS/base/encoder_model.ort"',
      'check'
    ].join('\n'), []).out.split('\n');
    assert.deepStrictEqual(lines, ['no', 'no', 'yes', 'yes']);
  },
  'a mounted HID capture stub blocks only TVs with the split service': function () {
    var lines = run([
      'echo "9 1 0:1 /stub /var/palm/jail/test/usr/bin/voiceinput_hidraw rw - tmpfs tmpfs rw" >> "$MOUNTS"',
      'blocked_json',
      'touch "$HIDRAW_SERVICE"',
      'blocked_json',
      'echo "10 1 0:1 /stub /usr/sbin/voiceinput rw - tmpfs tmpfs rw" >> "$MOUNTS"',
      'blocked_process'
    ].join('\n'), []).out.split('\n');
    assert.deepStrictEqual(lines, ['false', 'true', 'voiceinput']);
  },
  'a jailed service override blocks the matching microphone': function () {
    var lines = run([
      'touch "$HIDRAW_SERVICE"',
      'echo "9 1 0:1 /lifesgoodwithoutspying.services/com.webos.service.voiceinput.sound.service /foo rw - tmpfs tmpfs rw" >> "$MOUNTS"',
      'blocked_json',
      'echo "10 1 0:1 /lifesgoodwithoutspying.services/com.webos.service.voiceinput.hidraw.service /foo rw - tmpfs tmpfs rw" >> "$MOUNTS"',
      'blocked_process',
      'echo "11 1 0:1 /lifesgoodwithoutspying.services/com.webos.service.voiceinput.service /foo rw - tmpfs tmpfs rw" >> "$MOUNTS"',
      'blocked_process'
    ].join('\n'), []).out.split('\n');
    assert.deepStrictEqual(lines, ['false', 'voiceinput_hidraw', 'voiceinput']);
  },
  'only the current service can report a registration failure': function () {
    var result = run([
      'echo 42 > "$RUN/registration-failed"',
      'node_pid() { echo 43; }; registration_error',
      'node_pid() { echo 42; }; registration_error',
      'node_pid() { return 1; }; registration_error',
      'rm "$RUN/registration-failed"; node_pid() { echo 42; }; registration_error'
    ].join('\n'), []);
    assert.strictEqual(result.out, 'Waiting for the webOS voice service. Check whether another voice app is using it.');
  },
  'a delayed start checks the enabled setting': function () {
    var r = run('json() { echo "$*"; }; start', []);
    assert.strictEqual(r.out, 'false not enabled');
    assert.deepStrictEqual(r.calls, []);
  },
  'a revoked supervisor cannot regain ownership after re-enabling': function () {
    var r = run([
      'echo enabled=1 > "$CONF"',
      'old=$(start_time $$)',
      'echo "$$ $old" > "$RUN/supervisor"',
      'supervisor_running && supervisor_owns $$ "$old" && echo owner',
      'rm -f "$RUN/supervisor"',
      'fresh=$((old + 1))',
      'echo "$$ $fresh" > "$RUN/supervisor"',
      'supervisor_owns $$ "$old" || echo revoked',
      'supervisor_owns $$ "$fresh" && echo owner',
      'rm -f "$CONF"',
      'supervisor_owns $$ "$fresh" || echo disabled'
    ].join('\n'), []);
    assert.deepStrictEqual(r.out.split('\n'), ['owner', 'revoked', 'owner', 'disabled']);
  },
  'concurrent starts use one supervisor during the gap before node launches': function () {
    var script = [
      'echo enabled=1 > "$CONF"',
      'echo base > "$MODEL"',
      'node() { echo migrate >> "$T/calls"; }',
      'sync_card() { :; }',
      'json() { echo "$*"; }',
      'supervise() {',
      '  control_lock || return',
      '  read -r self_id ignored < /proc/self/stat',
      '  supervisor_owns "$self_id" "$(start_time "$self_id")" && echo worker >> "$T/calls"',
      '  control_unlock',
      '  command sleep 1',
      '}',
      '(control_lock && start) & first=$!',
      '(control_lock && start) & second=$!',
      'wait "$first"; wait "$second"',
      'control_lock && stop'
    ].join('\n');
    var r = run(script, []);
    assert.strictEqual(r.calls.filter(function (c) { return c === 'mount'; }).length, 1);
    assert.strictEqual(r.calls.filter(function (c) { return c === 'migrate'; }).length, 1);
    assert.strictEqual(r.calls.filter(function (c) { return c === 'worker'; }).length, 1);
  },
  'supervisor restarts an exited child and a stopped worker cannot restart over a new service': function () {
    var r = run([
      'echo enabled=1 > "$CONF"',
      'APP="$T/app"; mkdir -p "$APP/service"',
      'echo "// no migration needed" > "$APP/service/models.js"',
      "printf '%s\n' 'require(\"fs\").appendFileSync(process.env.T + \"/calls\", \"worker\\n\"); setInterval(function () {}, 1000);' > \"$APP/service/standin.js\"",
      'sync_card() { :; }',
      'json() { :; }',
      'sleep() { command sleep 0.1; }',
      'wait_workers() {',
      '  attempts=0',
      '  while [ "$(grep -c ^worker "$T/calls")" -lt "$1" ] && [ "$attempts" -lt 50 ]; do',
      '      command sleep 0.02; attempts=$((attempts + 1))',
      '  done',
      '}',
      '(control_lock && start)',
      'wait_workers 1',
      'first=$(node_pid); owner=$(cat "$RUN/supervisor")',
      '[ -n "$first" ] && kill "$first"',
      'wait_workers 2',
      'second=$(node_pid)',
      '[ -n "$second" ] && [ "$first" != "$second" ] && [ "$owner" = "$(cat "$RUN/supervisor")" ] && echo restarted',
      '(control_lock && stop)',
      '(control_lock && start)',
      'wait_workers 3',
      'command sleep 0.4',
      '[ "$owner" != "$(cat "$RUN/supervisor")" ] && pid_running && echo new-owner',
      '(control_lock && stop)',
      'command sleep 0.2',
      'pid_running || echo stopped'
    ].join('\n'), []);
    assert.deepStrictEqual(r.out.split('\n'), ['restarted', 'new-owner', 'stopped']);
    assert.strictEqual(r.calls.filter(function (c) { return c === 'worker'; }).length, 3);
    assert.deepStrictEqual(r.left, []);
  },
  'modelstate permits retry after a stale download, and remembers cancellation': function () {
    var r = run([
      "echo '{\"id\":\"tinyasr-en-ru-uk\",\"state\":\"downloading\",\"pid\":1}' > \"$RUN/model-job\"",
      'model_job_json; echo',
      'echo "1 tinyasr-en-ru-uk" > "$RUN/model-job.cancel"',
      'model_job_json; echo',
      "echo '{\"id\":\"tinyasr-en-ru-uk\",\"state\":\"installed\",\"pid\":1}' > \"$RUN/model-job\"",
      'model_job_json; echo',
      "echo '{\"id\":\"phonon-2.5\",\"state\":\"checking\",\"pid\":1}' > \"$RUN/model-job\"",
      'model_job_json'
    ].join('\n'), []);
    var jobs = r.out.split('\n').map(JSON.parse);
    assert.strictEqual(jobs[0].state, 'failed');
    assert.strictEqual(jobs[1].state, 'cancelled');
    assert.strictEqual(jobs[2].state, 'installed');
    assert.strictEqual(jobs[3].id, 'phonon-2.5');
    assert.strictEqual(jobs[3].state, 'failed');
  },
  'a live model worker reports progress, while a reused PID is stale': function () {
    var r = run([
      'APP="$T/app"; mkdir -p "$APP/service"',
      'echo "setInterval(function () {}, 1000);" > "$APP/service/models.js"',
      'node "$APP/service/models.js" worker phonon-2.5 >/dev/null 2>&1 & live=$!',
      'command sleep 0.1',
      'printf \'{"id":"phonon-2.5","state":"downloading","pid":%s,"done":100}\' "$live" > "$RUN/model-job"',
      'model_job_json; echo',
      'kill "$live"; wait "$live" 2>/dev/null',
      'printf \'{"id":"phonon-2.5","state":"downloading","pid":%s,"done":100}\' "$$" > "$RUN/model-job"',
      'model_job_json'
    ].join('\n'), []);
    var jobs = r.out.split('\n').map(JSON.parse);
    assert.strictEqual(jobs[0].state, 'downloading');
    assert.strictEqual(jobs[0].done, 100);
    assert.strictEqual(jobs[1].state, 'failed');
  }
};

var failed = 0;
Object.keys(tests).forEach(function (name) {
  try {
    tests[name]();
    console.log('ok   ' + name);
  } catch (e) {
    failed++;
    console.log('FAIL ' + name + ': ' + e.message);
  }
});
process.exit(failed ? 1 : 0);
