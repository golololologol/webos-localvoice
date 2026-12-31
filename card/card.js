// Shows what voice is doing, over whatever app is open. The service launches this with a state,
// and again for each new state. A floating window that sets needFocus to false as it loads leaves
// focus with the app beneath, and the input region lets the pointer through to that app too.
// Plain ES5, for the older web engines of webOS 5 and 6.
(function () {
  'use strict';
  var CTL = '/media/developer/apps/usr/palm/applications/com.haywire.localvoice/init/ctl.sh';
  var EXEC = 'luna://org.webosbrew.hbchannel.service/exec';
  var FOR_SHOW = 3500;    // a finished card stays this long
  var FOR_LISTEN = 30000;
  var FOR_DECODE = 60000; // allow for a cold model load (30 s) plus decoding (25 s)
  var FOR_NOTHING = 1200; // the orb's noInput, when nothing was heard, stays only this long
  var FOR_CAPTION = 1800;
  var FOR_REPEAT = 4000; // keep the same TopUI window for a follow-up
  var METER = 'luna://com.webos.service.voiceconductor/getVoiceUiEvents';
  // How far each bar moves with the voice, as in the icon: the second and second-to-last bars reach
  // high and rise early (a lower RISE lifts a soft voice more), and each bar trembles on its own by
  // up to its share of SPREAD, so that the bars move apart rather than as one.
  var SHAPE = [.45, .95, .7, 1, .7, .95, .45];
  var RISE = [1, .6, .9, .8, .9, .6, 1];
  var SPREAD = [.3, .2, .45, .25, .45, .2, .3];
  var REST = .1;
  var GLIDE = 450;        // ms the bars take to move to a new stage's shape
  var SCROLL = 160;       // px a second, for words longer than the card
  var SCROLL_WAIT = 900;  // ms before they start to scroll
  // The orb (orb/, from the AI-Orb project) is the default look: one shape for every stage, with no
  // words. Its look is orb/orb.config.json, and a stage maps onto one of its states. The pill above is the other look, chosen with look: 'pill'.
  // Listening opens at rest and turns to listening once the voice reaches the speech level. An
  // error that is only silence (nothing heard or recognised) shows as noInput, any other as error.
  var ORB_STATES = {listening: 'idle', recognising: 'thinking', heard: 'speaking', error: 'error'};
  var ORB_SHRINK = 350;   // ms the orb takes to shrink away before the window closes
  // In the app's demo mode the card is a frame on the app's page, which plays the service's part.
  var demo = window.parent !== window && window.parent.LV_DEMO;
  var Bridge = demo ? demo.Bridge : window.PalmServiceBridge;
  var box = document.getElementById('card');
  var bars = document.getElementById('bars').children;
  var line = document.getElementById('line'), text = document.getElementById('text');
  var timer = null, glide = null, scroller = null, bridge = null, feed = null, state = '', look = '';
  var closing = null;
  var orb = null, orbConfig = null, orbLevel = 0, speaking = false, note = null;
  var waitingForMic = '', readyMic = '';
  var selectUntil = 0, fadeCaption = null;
  var channel = null, resident = false, onDemand = false;

  function params() {
    if (demo) return demo.card();
    try { return JSON.parse(window.PalmSystem.launchParams || '{}').card || {}; } catch (e) { return {}; }
  }
  function height(i, value) {
    var scale = 'scaleY(' + value.toFixed(3) + ')';
    bars[i].style.webkitTransform = scale;
    bars[i].style.transform = scale;
  }
  function paint(extra) {
    box.className = 'on ' + state + (look ? ' ' + look : '') + (extra ? ' ' + extra : '') + (glide ? ' morph' : '');
  }
  // Levels arrive ten times a second, and the transition in the stylesheet fills the gaps.
  function level(o) {
    if (selectUntil && o.selectUntil !== undefined && o.selectUntil !== selectUntil) return close();
    if (o.micReady) {
      readyMic = o.micReady;
      if (waitingForMic === readyMic) document.body.style.visibility = '';
    }
    if (orb) orbLevel = state === 'listening' && typeof o.mean === 'number' ? window.VoiceLevel.height(o.mean) : 0;
    if (orb && state === 'listening' && !speaking && o.mean >= o.speechLevel) {
      speaking = true;
      orb.setState('listening');
    }
    if (orb || state !== 'listening' || typeof o.mean !== 'number') return;
    var full = window.VoiceLevel.height(o.mean);
    for (var i = 0; i < bars.length; i++) {
      var wobble = 1 - SPREAD[i] * Math.random();
      height(i, Math.max(REST, SHAPE[i] * Math.pow(full, RISE[i]) * wobble));
    }
    paint(window.VoiceLevel.colour(o.mean, o.speechLevel));
  }
  // The other stages draw themselves: a wave across the bars while recognising, the icon's shape
  // once heard, and low bars for a problem.
  function tick() {
    if (orb || !state || state === 'listening') return;
    var t = Date.now() / 1000;
    for (var i = 0; i < bars.length; i++) {
      var v = state === 'recognising' ? SHAPE[i] * (.3 + .7 * (.5 + .5 * Math.sin(t * 7 - i * .8)))
            : state === 'heard' ? SHAPE[i] * .75 : .12 + SHAPE[i] * .12;
      height(i, Math.max(REST, v));
    }
  }
  function cancel(bridge) {
    if (bridge) { try { bridge.cancel(); } catch (e) {} }
  }
  function reset() {
    selectUntil = 0;
    clearTimeout(fadeCaption);
    clearTimeout(closing);
    clearTimeout(glide);
    clearTimeout(timer);
    clearTimeout(scroller);
    glide = null;
    var oldFeed = feed, oldBridge = bridge;
    feed = bridge = null;
    cancel(oldFeed);
    cancel(oldBridge);
  }
  function listen() {
    var active = feed = new Bridge();
    active.onservicecallback = function (msg) {
      if (active !== feed) return;
      var reading;
      try { reading = JSON.parse(msg); } catch (e) { return; }
      if (reading.returnValue === false) {
        feed = null;
        cancel(active);
        document.body.style.visibility = '';
        return;
      }
      level(reading);
    };
    try { active.call(METER, '{"subscribe":true}'); }
    catch (e) { document.body.style.visibility = ''; }
  }
  function duration(finished) {
    if (state === 'listening') return FOR_LISTEN;
    return state === 'recognising' ? FOR_DECODE : finished;
  }
  // The words sit on one line; longer ones scroll to their end once, after a moment.
  function scroll(words) {
    clearTimeout(scroller);
    text.style.webkitTransition = text.style.transition = 'none';
    text.style.webkitTransform = text.style.transform = '';
    text.textContent = words;
    var over = text.offsetWidth - line.clientWidth;
    if (over <= 0) return 0;
    var time = over / SCROLL;
    scroller = setTimeout(function () {
      text.style.webkitTransition = '-webkit-transform ' + time + 's linear';
      text.style.transition = 'transform ' + time + 's linear';
      text.style.webkitTransform = text.style.transform = 'translateX(' + -over + 'px)';
    }, SCROLL_WAIT);
    return SCROLL_WAIT + time * 1000;
  }
  function fill(c, title, words) {
    look = c.words === false ? 'plain' : '';
    document.getElementById('message').textContent = title;
    if (c.state !== state) {
      clearTimeout(glide);
      glide = setTimeout(function () { glide = null; paint(); }, GLIDE);
    }
    state = c.state;
    paint();
    var extra = look ? 0 : scroll(words || '');
    tick();
    if (state === 'listening') listen();
    clearTimeout(timer);
    if (c.hold) return;   // the app's demo, keeping one stage on screen
    timer = setTimeout(close, duration(FOR_SHOW + extra));
  }
  // The look, read once and kept in the package. A synchronous request also reads a file:// page.
  function loadOrbConfig() {
    if (orbConfig) return orbConfig;
    orbConfig = {};
    try {
      var r = new XMLHttpRequest();
      r.open('GET', 'orb/orb.config.json', false);
      r.send();
      orbConfig = JSON.parse(r.responseText) || {};
    } catch (e) {}
    return orbConfig;
  }
  function showSelection(c) {
    selectUntil = c.selectUntil;
    var left = Math.max(0, selectUntil - Date.now());
    orb.hide();
    note.textContent = c.hint;
    var cancelHint = document.createElement('span');
    cancelHint.textContent = 'Tap mic to cancel';
    note.appendChild(cancelHint);
    note.className = 'selectField';
    var progress = document.createElement('i');
    progress.style.animationDuration = left + 'ms';
    note.appendChild(progress);
    fadeCaption = setTimeout(window.LiveCaptions.hide, FOR_CAPTION);
    timer = setTimeout(close, left);
    listen();
  }
  function orbFill(c) {
    var config = loadOrbConfig();
    box.className = '';
    if (!orb) {
      orb = window.AIOrb.createOrb(document.getElementById('orb'), Object.assign({field: 'dark'}, config, {
        state: 'idle', visible: false, inputLevel: function () { return orbLevel; }
      }));
      if (demo) window.orb = orb;   // for looking at from the developer tools
      note = document.createElement('div');
      note.id = 'orbNote';
      document.getElementById('orb').appendChild(note);
    }
    // Keep holding, or Please wait, while the model loads.
    note.textContent = c.note || '';
    if (c.state !== state) speaking = false;
    state = c.state;
    if (state !== 'listening') orbLevel = 0;
    orb.setState(speaking ? 'listening' : c.state === 'error' && c.nothing ? 'noInput' : ORB_STATES[state] || 'idle');
    if (!orb.visible && state !== 'heard') orb.show();
    if (state === 'listening') listen();
    clearTimeout(timer);
    if (c.hold) return;
    // Heard: the orb turns to speaking as it shrinks away, rather than resting in a state close
    // to idle, which can look as if it is still listening.
    if (state === 'heard') {
      if (c.selectUntil) return showSelection(c);
      if (!c.captionSession) return close();
      // Make room for a simultaneous webOS toast while the final words stay visible.
      orb.hide();
      timer = setTimeout(close, FOR_CAPTION);
      return;
    }
    timer = setTimeout(close, duration(c.nothing ? FOR_NOTHING : FOR_SHOW));
  }
  // The words stay out of the launch parameters, which the app manager writes to the system log.
  function heard(c) {
    var active = bridge = new Bridge();
    timer = setTimeout(close, FOR_SHOW);
    active.onservicecallback = function (msg) {
      if (active !== bridge) return;
      bridge = null;
      var text = '';
      try {
        var lines = String(JSON.parse(msg).stdoutString || '').trim().split('\n');
        text = JSON.parse(lines[lines.length - 1]).text || '';
      } catch (e) {}
      fill(c, c.hint || (c.words === false ? 'Done' : 'Heard'), text);
    };
    bridge.call(EXEC, JSON.stringify({command: 'sh ' + CTL + ' heard'}));
  }
  function display(c) {
    if (c.state === 'quit') return window.close();
    if (c.state === 'idle') return;
    if (c.state === 'close') return close();
    reset();
    if (typeof c.keyboard === 'boolean') document.body.classList.toggle('keyboard', c.keyboard);
    if (note) note.className = '';
    speaking = false;
    orbLevel = 0;
    // Prepare the card during capture startup and reveal it as soon as the stream supplies audio.
    waitingForMic = c.waitForMic || '';
    document.body.style.visibility = waitingForMic && waitingForMic !== readyMic ? 'hidden' : '';
    window.LiveCaptions.show(c.look !== 'pill' && c.captionSession, Bridge, METER);
    if (c.look !== 'pill' && window.AIOrb) return orbFill(c);
    if (orb) { orb.destroy(); orb = null; }
    if (c.selectUntil) {
      selectUntil = c.selectUntil;
      fill(c, c.hint, 'Tap mic to cancel');
      clearTimeout(timer);
      timer = setTimeout(close, Math.max(0, selectUntil - Date.now()));
      return listen();
    }
    if (c.state === 'heard') return heard(c);
    fill(c, c.message || '', c.note || c.hint || '');
  }
  function show() { display(params()); }
  function idle() {
    if (!resident) return window.close();
    document.body.style.visibility = 'hidden';
    window.LiveCaptions.clear();
    text.textContent = '';
    if (onDemand) {
      closing = setTimeout(function () { window.close(); }, FOR_REPEAT);
      return;
    }
    if (orb) {
      orb.destroy();
      orb = null;
      note.parentNode.removeChild(note);
      note = null;
    }
  }
  function close() {
    reset();
    window.LiveCaptions.hide();
    state = '';
    waitingForMic = '';
    box.className = '';
    if (orb) {
      note.textContent = '';
      if (orb.visible) orb.hide();
      if (!demo) closing = setTimeout(idle, ORB_SHRINK);
      return;
    }
    if (!demo) idle();
  }
  function connect() {
    channel = new Bridge();
    channel.onservicecallback = function (msg) {
      var update;
      try { update = JSON.parse(msg); } catch (e) { return; }
      if (update.returnValue !== true) {
        resident = false;
        if (!state) window.close();
        return;
      }
      resident = true;
      onDemand = !!update.onDemand;
      document.body.classList.toggle('keyboard', !!update.keyboard);
      if (update.card) display(update.card);
    };
    channel.call(METER, '{"subscribe":true,"overlay":true}');
  }
  // Only the optional bar display needs a timer. The orb owns its animation.
  if (!window.AIOrb || params().look === 'pill') setInterval(tick, 50);
  // Laid out for 1920x1080; in a demo frame, scaled to the frame.
  if (demo) document.documentElement.style.zoom = window.innerWidth / 1920;
  if (!demo) {
    try {
      window.PalmSystem.setWindowProperty('needFocus', 'false');
      window.PalmSystem.setInputRegion(JSON.stringify([{x: 0, y: 0, width: 1, height: 1}]));
    } catch (e) {}
    try { connect(); } catch (e) { if (params().state === 'idle') window.close(); }
  }
  document.addEventListener('webOSRelaunch', show);
  show();
})();
