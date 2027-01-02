// The settings screen: a top line with the status and the switch, and a card for each part. Root work goes through the Homebrew Channel's exec to ctl.sh.
// Plain ES5, for the older web engines of webOS 5 and 6.
(function () {
  'use strict';
  var CTL = '/media/developer/apps/usr/palm/applications/com.haywire.localvoice/init/ctl.sh';
  var EXEC = 'luna://org.webosbrew.hbchannel.service/exec';
  var METER = 'luna://com.webos.service.voiceconductor/getVoiceUiEvents';
  var button = document.getElementById('toggle');
  var status = document.getElementById('status');
  // The test box only displays the result, so it doesn't open the keyboard.
  var test = document.getElementById('test');
  var meter = document.getElementById('meter');
  var fill = document.getElementById('fill');
  var tune = document.getElementById('tune');
  var speech = document.getElementById('speech');
  var note = document.getElementById('tuneNote');
  var mark = document.getElementById('mark');
  var mode = document.getElementById('mode');
  var less = document.getElementById('less');
  var more = document.getElementById('more');
  var model = document.getElementById('model');
  var modelNote = document.getElementById('modelNote');
  var debugButton = document.getElementById('debug');
  var toastsButton = document.getElementById('toasts');
  var captionsButton = document.getElementById('captions');
  var engineButton = document.getElementById('engine'), engineNote = document.getElementById('engineNote');
  var modeNote = document.getElementById('modeNote');
  var pill = document.getElementById('pill');
  var pillText = document.getElementById('pillText');
  var banner = document.getElementById('banner');
  var MODES = ['hold', 'click', 'none'];
  var MODE_NAMES = {none: 'None', hold: 'Hold', click: 'Click or Hold'};
  var MODE_NOTES = {
    hold: 'Hold the button and speak; letting go ends the phrase.',
    click: 'Hold as above, or press once: it listens until you pause.',
    none: 'The button does nothing here. Apps\' own microphone buttons still work.'
  };
  var TUNE_WAIT = 60000;   // as the service: an unused request to tune lapses
  var CTL_WAIT = 20000, FEED_IDLE = 20000;
  var state = null, busy = false, feed = null, feedAt = 0, speechLevel = 150, tuneEnds = 0, modeNow = 'hold';
  var readingTyped = false, readingTuned = false;
  var directResults = false;
  var changingCaptions = false;
  // Older engines can collect a bridge while its call is in flight, so hold each until it answers.
  var bridges = [];

  function ctl(command, done) {
    var bridge = new window.PalmServiceBridge();
    bridges.push(bridge);
    function finish(msg) {
      var index = bridges.indexOf(bridge);
      if (index < 0) return;
      bridges.splice(index, 1);
      clearTimeout(timeout);
      if (!msg) { try { bridge.cancel(); } catch (e) {} }
      var reply = {}, answer = null;
      try { reply = JSON.parse(msg); } catch (e) {}
      try {
        var lines = String(reply.stdoutString || '').trim().split('\n');
        answer = JSON.parse(lines[lines.length - 1]);
      } catch (e) {}
      done(answer, reply);
    }
    var timeout = setTimeout(finish, CTL_WAIT);
    bridge.onservicecallback = finish;
    try { bridge.call(EXEC, JSON.stringify({command: 'sh ' + CTL + ' ' + command})); }
    catch (e) { finish(); }
  }
  function showMode(value) {
    modeNow = value;
    mode.textContent = MODE_NAMES[value];
    modeNote.textContent = MODE_NOTES[value] + ' Press to change.';
  }
  function nextMode() {
    var next = MODES[(MODES.indexOf(modeNow) + 1) % MODES.length];
    showMode(next);
    ctl('button ' + next, function () {});
  }
  function showModel(a) {
    modelNote.textContent = a.model ? 'Using ' + modelName(a.model) + '. Download, switch or delete models here.' : 'No speech model is loaded. Open Speech models to download one.';
    modelNote.className = a.model ? 'note' : 'note error';
  }
  function modelName(id) {
    return id.indexOf('tinyasr-') === 0 ? 'TinyASR (' + id.slice(8).split('-').join(', ').toUpperCase() + ' pack)' : id;
  }
  function showSpeech(value) {
    speechLevel = value;
    speech.textContent = 'Speech level: ' + value;
    mark.style.left = (100 * window.VoiceLevel.height(value)).toFixed(1) + '%';
  }
  function showResult(text) {
    window.SettingPreview.close();
    test.textContent = text;
    test.className = 'result';
  }
  // How loud the voice is, ten times a second, with a mark at the level that counts as speech.
  function level(o) {
    // The remote's microphone can bypass page key events.
    if (o.micReady || (!window.LV_DEMO && o.mean > 0)) window.SettingPreview.close();
    if (o.micReady && state && state.captions) {
      test.textContent = '';
      test.className = '';
    }
    if (typeof o.mean !== 'number') return;
    var scale = 'scaleX(' + window.VoiceLevel.height(o.mean).toFixed(3) + ')';
    fill.style.webkitTransform = scale;
    fill.style.transform = scale;
    meter.className = window.VoiceLevel.colour(o.mean, speechLevel);
    if (o.speechLevel && o.speechLevel !== speechLevel) showSpeech(o.speechLevel);
  }
  function stopLevel() {
    directResults = false;
    var previous = feed;
    feed = null;
    if (previous) { try { previous.cancel(); } catch (e) {} }
  }
  function watchLevel(running) {
    if (!running || document.hidden || window.ModelView.isOpen()) {
      stopLevel();
      return level({mean: 0});
    }
    // On idle we get no meter events. Renew an idle subscription periodically to recover even
    // if webOS dropped it silently when the microphone service restarted.
    if (feed && Date.now() - feedAt < FEED_IDLE) return;
    stopLevel();
    var b = feed = new window.PalmServiceBridge();
    feedAt = Date.now();
    b.onservicecallback = function (msg) {
      if (b !== feed) return;
      var o;
      try { o = JSON.parse(msg); } catch (e) { return; }
      if (o.returnValue === false) return stopLevel();
      feedAt = Date.now();
      if (o.results) directResults = true;
      if (o.result) showResult(o.result);
      level(o);
    };
    try { b.call(METER, '{"subscribe":true,"results":true}'); } catch (e) { stopLevel(); }
  }
  // The pill and the line under the name say how things are; a problem gets a banner.
  function state3(text, pillClass, line, problem) {
    pillText.textContent = text;
    pill.className = 'state-pill ' + pillClass;
    status.textContent = line;
    status.className = 'meta-line';
    banner.hidden = !problem;
    banner.className = 'banner bad';
    banner.textContent = problem || '';
  }
  // Toasts include a listening cue if the floating card is unavailable while typing.
  // Performance: whether the speech model stays loaded or loads when the button is pressed.
  function showEngine(a) {
    var demand = a.engine === 'demand', low = !a.loaded && a.need_mb > 0;
    var memory = a.engine_mb ? a.engine_mb + ' MiB in RAM' : '';
    if (a.engine_swap_mb) memory += (memory ? ', ' : '') + a.engine_swap_mb + ' MiB swapped';
    var detail = '';
    if (a.loaded && memory) detail = ' Voice engine uses ' + memory + '.';
    else if (a.loading || a.loading_mb) detail = ' Loading model' + (a.loading_mb ? ' (' + a.loading_mb + ' MiB in RAM)' : '') + '.';
    else if (!demand && a.enabled && a.model && a.loaded === false && !low) detail = ' Waiting for the model to load.';
    engineButton.textContent = demand ? 'On demand' : 'Always loaded';
    engineNote.textContent = (demand ?
      'Slower start, less idle memory. Loads on the first press and unloads after 5 minutes unused.' :
      'Faster start, more idle memory. Keeps the model loaded for a quicker response.') +
      detail + (low ? ' It needs ' + a.need_mb + ' MiB to load, with ' + a.free_mb + ' MiB free. Close an app to make room.' : '') +
      ' Press to change.';
    engineNote.className = low ? 'note error' : 'note';
  }
  function showToasts(on) {
    toastsButton.textContent = 'Toasts: ' + (on ? 'on' : 'off');
    toastsButton.className = 'ctl' + (on ? ' on' : '');
    toastsButton.setAttribute('aria-pressed', String(on));
  }
  function showCaptions(on) {
    captionsButton.textContent = 'Live captions: ' + (on ? 'on' : 'off');
    captionsButton.className = 'ctl' + (on ? ' on' : '');
    captionsButton.setAttribute('aria-pressed', String(on));
    captionsButton.setAttribute('aria-busy', String(changingCaptions));
  }
  function show(a) {
    state = a;
    watchLevel(a && a.running && !a.error);
    if (a && a.speech) showSpeech(a.speech);
    if (a && MODES.indexOf(a.button) >= 0) showMode(a.button);
    if (a) showModel(a);
    if (a) {
      debugButton.textContent = 'Debug log: ' + (a.debug ? 'on' : 'off');
      debugButton.className = 'ctl wide' + (a.debug ? ' on' : '');
      showToasts(!!a.toasts);
      showCaptions(!!a.captions);
      showEngine(a);
    }
    busy = false;
    button.disabled = false;
    button.textContent = !a ? 'Try again' : a.enabled ? 'Turn off' : 'Turn on';
    button.className = 'ctl primary' + (a && a.enabled ? ' is-on' : '');
    if (!a) {
      state3('no answer', 'bad', 'No answer from the Homebrew Channel.', 'No answer from the Homebrew Channel. Local Voice needs root and the Homebrew Channel.');
    } else if (a.blocked) {
      state3('blocked', 'bad', a.enabled ? 'On, waiting for the microphone service' : 'Off, and the microphone service is off',
        'The TV’s microphone service is off. If you use Life’s Good Without Spying, enable all Local Voice exceptions and choose Apply changes. Use 0.12.4 or later on TVs with a separate HID service.' +
        (a.enabled ? ' Local Voice will resume automatically.' : ''));
    } else if (a.error) {
      state3('problem', 'bad', a.enabled ? 'On, with a problem' : 'Off', a.error);
    } else if (a.running) {
      state3('on', '', 'LG\'s voice service is replaced until you turn this off.' + (a.model ? ' Model: ' + modelName(a.model) + '.' : ''), '');
    } else if (a.enabled) {
      state3('starting', 'unknown', 'Starting…', '');
    } else {
      state3('off', 'off', 'LG\'s voice service is in place.', '');
    }
    if (!document.activeElement || document.activeElement === document.body) button.focus();
  }
  function run(command) {
    busy = true;
    button.disabled = true;
    status.textContent = 'Working…';
    pillText.textContent = 'working';
    pill.className = 'state-pill unknown';
    ctl(command, function (a) { show(a); });
  }
  // Another app can change things while this one is away, so look again whenever it comes back,
  // and every few seconds while it shows. Starts what a cleared block or a late boot left stopped.
  function refresh() {
    if (document.hidden) return stopLevel();
    if (busy || window.ModelView.isOpen()) return;
    busy = true;
    ctl('status', function (a) {
      if (a && a.enabled && !a.running && !a.blocked) return run('start');
      // Free memory fluctuates on every poll. It only appears in a low-memory warning.
      if (a && state && !a.need_mb) state.free_mb = a.free_mb;
      var same = JSON.stringify(a) === JSON.stringify(state);
      busy = false;
      if (!same) show(a);
      else watchLevel(a && a.running && !a.error);
    });
  }
  // The arrow keys move to the nearest button that way, on the main page or the models panel.
  function buttons() {
    var root = document.getElementById(window.ModelView.isOpen() ? 'panel' : 'main');
    return Array.prototype.filter.call(root.getElementsByTagName('button'), function (b) {
      return !b.disabled && b.getClientRects().length > 0;
    });
  }
  function move(dx, dy) {
    var all = buttons(), at = document.activeElement;
    if (all.indexOf(at) < 0) return all.length && all[0].focus();
    // Language tags are accessible by Tab and the pointer. The remote's arrow
    // keys move between model actions and pack controls, including when leaving a tag.
    all = all.filter(function (b) { return !b.classList.contains('language-tag'); });
    var a = at.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    var inLine = null, lineScore = Infinity, near = null, nearScore = Infinity, any = null, anyScore = Infinity;
    all.forEach(function (b) {
      if (b === at) return;
      var r = b.getBoundingClientRect();
      // How far the way the key points, and how far off to the side, between nearest edges.
      var along = dx ? (dx > 0 ? r.left - a.right : a.left - r.right) : (dy > 0 ? r.top - a.bottom : a.top - r.bottom);
      if (along < -2) return;
      var side = dx ? Math.max(0, r.top - a.bottom, a.top - r.bottom) : Math.max(0, r.left - a.right, a.left - r.right);
      var off = dx ? Math.abs(r.top + r.height / 2 - ay) : Math.abs(r.left + r.width / 2 - ax);
      var s = along + off * 0.1;
      if (!side && s < lineScore) { lineScore = s; inLine = b; }
      if (along + side < anyScore) { anyScore = along + side; any = b; }
      // Up and down only reach a button that is nearly in line, not one across the page.
      if (dy && side > 150) return;
      if (along + side * 3 < nearScore) { nearScore = along + side * 3; near = b; }
    });
    // A button in line wins. Otherwise the nearest that way: up and down too, as from the speech
    // level's - and + to the cards below them. Up with nothing above goes to the top line, down from
    // the top line goes to the nearest button below wherever it is, and down stops at the bottom.
    var top = all.filter(function (b) { return b.parentNode.className === 'topline'; });
    var best = inLine;
    if (!best && dy && top.indexOf(at) < 0) best = near;
    if (!best && dy < 0 && top.indexOf(at) < 0) best = top[0];
    if (!best && dy > 0 && top.indexOf(at) >= 0) best = any;
    if (!best && dx && top.indexOf(at) < 0) best = near;
    if (best) best.focus();
  }
  function place() { return buttons().indexOf(document.activeElement) >= 0; }
  // Steps of a tenth, to the nearest ten, and of ten below 100, within what the service accepts.
  function nudge(direction) {
    var next = speechLevel < 100 || (speechLevel === 100 && direction < 0) ? speechLevel + direction * 10 :
      Math.round(speechLevel * (direction > 0 ? 1.1 : 1 / 1.1) / 10) * 10;
    next = Math.max(10, Math.min(3000, next));
    showSpeech(next);
    ctl('speech ' + next, function () {});
  }
  // Set up: while it waits for the test phrase the button is Cancel, the arrow keys stay on it,
  // Back cancels, and the instructions are green.
  function tuning(on, text) {
    tune.textContent = on ? 'Cancel' : 'Set up microphone';
    tune.className = 'ctl' + (on ? ' active' : '');
    note.className = 'note' + (on ? ' go' : '');
    if (text) note.textContent = text;
    if (on) tune.focus();
  }
  function tuned(a) {
    if (a && (a.level || a.error)) {
      tuneEnds = 0;
      if (a.level) showSpeech(a.level);
      stopListening();
      tuning(false, a.level ? 'Done. Room ' + a.quiet + ', voice ' + a.voice + ', so the speech level is ' + a.level + '.' : a.error + '. Try again.');
    } else if (Date.now() > tuneEnds) {
      tuneEnds = 0;
      stopListening();
      tuning(false, 'Nothing heard. Try again.');
    }
  }
  function cancelTune() {
    tuneEnds = 0;
    tuning(false, 'Cancelled. Set up listens to a test phrase and picks a speech level.');
    stopListening();
    ctl('untune', function () {});
  }
  // Set up listens as YouTube's microphone button does, with no orb, so the remote's button is not
  // needed. If the voice service will not take the request, the button still works.
  var VOICE = 'luna://com.webos.service.voiceconductor/';
  var listener = null;
  function listen() {
    stopListening();
    var b = listener = new window.PalmServiceBridge();
    b.onservicecallback = function (msg) {
      if (listener !== b) return;
      var o = {};
      try { o = JSON.parse(msg); } catch (e) {}
      if (o.event === 'sessionEnd') stopListening();
      else if (o.returnValue === false && tuneEnds) {
        stopListening();
        note.textContent = 'Hold the microphone button, wait two seconds, say a sentence in your normal voice, then let go.';
      }
    };
    b.call(VOICE + 'recognizeVoiceWithDetails', JSON.stringify({subscribe: true, autoEndDetection: true, localvoice: {quiet: true}}));
  }
  function stopListening() {
    if (!listener) return;
    var previous = listener;
    listener = null;
    try { previous.cancel(); } catch (e) {}
  }
  button.addEventListener('click', function () {
    run(state && state.enabled ? 'disable' : state ? 'enable' : 'status');
  });
  mode.addEventListener('click', nextMode);
  debugButton.addEventListener('click', function () {
    if (!state) return;
    debugButton.textContent = 'Debug log: ' + (state.debug ? 'off' : 'on');
    ctl('debug ' + (state.debug ? 'off' : 'on'), function (a) { if (a) show(a); });
  });
  engineButton.addEventListener('click', function () {
    if (!state) return;
    var next = state.engine === 'demand' ? 'always' : 'demand';
    showEngine({engine: next});
    ctl('engine ' + next, function (a) { if (a) show(a); });
  });
  toastsButton.addEventListener('click', function () {
    if (!state) return;
    showToasts(!state.toasts);
    ctl('toasts ' + (state.toasts ? 'off' : 'on'), function (a) { if (a) show(a); });
  });
  captionsButton.addEventListener('click', function () {
    if (!state || changingCaptions) return;
    changingCaptions = true;
    var on = !state.captions;
    showCaptions(on);
    ctl('captions ' + (on ? 'on' : 'off'), function (a) {
      changingCaptions = false;
      if (a) show(a);
      else { showCaptions(!!(state && state.captions)); refresh(); }
    });
  });
  model.addEventListener('click', function () {
    stopLevel();
    window.ModelView.open(ctl, function () {
      model.focus();
      refresh();
    });
  });
  less.addEventListener('click', function () { nudge(-1); });
  more.addEventListener('click', function () { nudge(1); });
  tune.addEventListener('click', function () {
    if (tuneEnds) return cancelTune();
    tuneEnds = Date.now() + TUNE_WAIT;
    tuning(true, 'Listening: say a sentence in your normal voice, then stop.');
    ctl('tune', function () { if (tuneEnds) listen(); });
  });
  document.addEventListener('keydown', function (e) {
    // During set up, only its Cancel button: Back cancels, and the arrow keys stay put.
    if (tuneEnds) {
      if (e.keyCode === 461 || e.keyCode === 27) cancelTune();
      else if (e.keyCode >= 37 && e.keyCode <= 40) tune.focus();
      return;
    }
    if (e.keyCode === 461 || e.keyCode === 27) {
      if (window.ModelView.isOpen()) window.ModelView.close();
      else window.close();
    }
    else if (e.keyCode === 37) move(-1, 0);
    else if (e.keyCode === 39) move(1, 0);
    else if (e.keyCode === 38) move(0, -1);
    else if (e.keyCode === 40) move(0, 1);
    else if (!place() && buttons().length) buttons()[0].focus();
    if (window.ModelView.isOpen() && e.keyCode >= 37 && e.keyCode <= 40) e.preventDefault();
  });
  // Laid out at 1200x675; zoom to fill the window (1.6 on the TV).
  function fit() {
    var z = Math.min(window.innerWidth / 1200, window.innerHeight / 675);
    if (z > 0) document.documentElement.style.zoom = z;
  }
  window.addEventListener('resize', fit);
  fit();
  document.addEventListener('visibilitychange', refresh);
  document.addEventListener('webOSRelaunch', refresh);
  window.addEventListener('focus', refresh);
  setInterval(refresh, 5000);
  setInterval(function () {
    if (document.hidden || window.ModelView.isOpen()) return;
    if (!directResults && !readingTyped) {
      readingTyped = true;
      ctl('typed', function (a) {
        readingTyped = false;
        if (a && a.text && !directResults) showResult(a.text);
      });
    }
    if (tuneEnds && !readingTuned) {
      readingTuned = true;
      var expected = tuneEnds;
      ctl('tuned', function (a) {
        readingTuned = false;
        if (tuneEnds === expected) tuned(a);
      });
    }
  }, 1000);
  run('status');
})();
