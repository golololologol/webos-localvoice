// The Speech models panel: what can be downloaded, what is on the TV, and any download under way.
// Rows are kept between polls, so that the focus stays put. Plain ES5, for webOS 5 and 6.
window.ModelView = (function () {
  'use strict';
  var POLL = 1000;
  var panel = document.getElementById('panel');
  var list = document.getElementById('list');
  var space = document.getElementById('space');
  var closeButton = document.getElementById('closePanel');
  var loading = document.getElementById('loading');
  var gauges = document.getElementById('gauges');
  var diskText = document.getElementById('diskText'), diskFill = document.getElementById('diskFill');
  var memText = document.getElementById('memText'), memFill = document.getElementById('memFill');
  var BUSY_LABELS = {get: 'Starting', cancel: 'Cancelling', use: 'Switching', delete: 'Deleting', language: 'Saving'};
  var LANGUAGES = {
    af: 'Afrikaans', am: 'Amharic', ar: 'Arabic', as: 'Assamese', az: 'Azerbaijani', ba: 'Bashkir',
    be: 'Belarusian', bn: 'Bengali', bs: 'Bosnian', bg: 'Bulgarian', yue: 'Cantonese', zh: 'Chinese',
    hr: 'Croatian', cs: 'Czech', da: 'Danish', nl: 'Dutch', en: 'English',
    et: 'Estonian', fi: 'Finnish', fr: 'French', de: 'German', el: 'Greek', hu: 'Hungarian',
    it: 'Italian', lv: 'Latvian', lt: 'Lithuanian', mt: 'Maltese', pl: 'Polish', pt: 'Portuguese',
    ro: 'Romanian', ru: 'Russian', sk: 'Slovak', sl: 'Slovenian', es: 'Spanish', sv: 'Swedish',
    uk: 'Ukrainian', fa: 'Persian', gu: 'Gujarati', he: 'Hebrew', hi: 'Hindi', hy: 'Armenian',
    id: 'Indonesian', is: 'Icelandic', ja: 'Japanese', ka: 'Georgian', kk: 'Kazakh', km: 'Khmer',
    kn: 'Kannada', ko: 'Korean', ku: 'Kurdish', ky: 'Kyrgyz', lo: 'Lao', mk: 'Macedonian',
    ml: 'Malayalam', mn: 'Mongolian', mr: 'Marathi', ms: 'Malay', my: 'Burmese', nb: 'Norwegian Bokmål',
    nn: 'Norwegian Nynorsk', no: 'Norwegian', or: 'Odia', pa: 'Punjabi', si: 'Sinhala', sq: 'Albanian',
    sr: 'Serbian', ta: 'Tamil', te: 'Telugu', tg: 'Tajik', th: 'Thai', tk: 'Turkmen', tr: 'Turkish',
    tt: 'Tatar', ur: 'Urdu', uz: 'Uzbek', vi: 'Vietnamese'
  };
  var ctl = null, onClose = null, timer = null, waiting = false, status = null, full = true, lastState = '';
  // The button pressed, shown as busy until a full read taken after its command has come back.
  // It keeps the focus, so it is ignored rather than disabled.
  var pressed = null, finished = 0, ticket = 0;
  var items = {};
  var dismissLanguages = null;
  var selectedPack = '';

  function el(tag, className, parent) {
    var e = document.createElement(tag);
    if (className) e.className = className;
    parent.appendChild(e);
    return e;
  }
  function mb(bytes) { return Math.round(bytes / 1000000); }
  function setText(element, value) { if (element.textContent !== value) element.textContent = value; }
  function languageName(code) { return LANGUAGES[code] || code; }
  function packNames(m) { return (m.languages || []).map(languageName).join(', '); }
  function isPack(m) { return m.id.indexOf('tinyasr-') === 0; }
  function act(button, command) {
    if (pressed) return;
    delete status.problem;
    pressed = button;
    button.className = 'ctl busy';
    button.innerHTML = BUSY_LABELS[command.split(' ')[0]] + '<span class="dots"><i>.</i><i>.</i><i>.</i></span>';
    draw(status);
    ctl('models ' + command, function (a) {
      if (!a || a.error) status.problem = a ? a.error : 'No answer from the model manager';
      full = true;
      finished = ++ticket;
      poll();
    });
  }
  function label(button, text) {
    if (button !== pressed) setText(button, text);
  }
  function allow(button, on) {
    if (button !== pressed) button.disabled = !on;
  }
  function languageTag(m, header) {
    var codes = m.languages || [];
    if (!codes.length) return null;
    var wrap = el('div', 'languages', header);
    var button = el('button', 'language-tag', wrap);
    var names = el('ul', 'language-list', wrap);
    var count = codes.length + (codes.length === 1 ? ' language' : ' languages');
    var pinned = false;
    button.type = 'button';
    button.textContent = codes.length > 3 ? count : codes.join(', ').toUpperCase();
    button.setAttribute('aria-label', 'Supported languages for ' + m.name + ', ' + count);
    button.setAttribute('aria-controls', names.id = 'languages-' + m.id);
    names.setAttribute('aria-label', 'Supported languages');
    codes.forEach(function (code) { el('li', '', names).textContent = languageName(code); });

    function hide() {
      pinned = false;
      names.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (dismissLanguages === hide) dismissLanguages = null;
    }
    function show() {
      if (dismissLanguages && dismissLanguages !== hide) dismissLanguages();
      dismissLanguages = hide;
      names.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      var below = list.parentNode.getBoundingClientRect().bottom - button.getBoundingClientRect().bottom;
      names.className = 'language-list' + (below < names.getBoundingClientRect().height ? ' above' : '');
    }
    hide();
    wrap.addEventListener('mouseenter', show);
    wrap.addEventListener('mouseleave', function () { if (!pinned) hide(); });
    button.addEventListener('click', function () {
      if (pinned) return hide();
      button.focus();
      pinned = true;
      show();
    });
    wrap.addEventListener('focusout', function (e) { if (!wrap.contains(e.relatedTarget)) hide(); });
    button.addEventListener('keydown', function (e) {
      if (names.hidden) return;
      if (e.keyCode === 27 || e.keyCode === 461) hide();
      else if (pinned && (e.keyCode === 38 || e.keyCode === 40) && names.scrollHeight > names.clientHeight) {
        names.scrollTop += e.keyCode === 38 ? -30 : 30;
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    return button;
  }
  function item(m, grouped) {
    if (items[m.id]) return items[m.id];
    var row = el('div', 'model', list), it = {row: row};
    var header = el('div', 'model-heading', row);
    var title = el('h2', '', header);
    title.textContent = m.name;
    if (m.recommended) el('span', 'tag', title).textContent = 'Recommended';
    it.language = languageTag(m, header);
    if (grouped) it.picker = window.PackPicker.create(row, packNames, function (id) {
      if (pressed) return;
      selectedPack = id;
      draw(status);
    }, languageName, function (button, id, code, on) {
      act(button, 'language ' + id + ' ' + code + ' ' + (on ? 'on' : 'off'));
    });
    it.facts = el('p', 'facts', row);
    it.description = el('p', 'model-description', row);
    it.url = el('p', 'url', row);
    it.bar = el('div', 'bar', row);
    it.fill = el('i', '', it.bar);
    it.message = el('p', 'progress', row);
    var buttons = el('div', 'row', row);
    it.primary = el('button', 'ctl', buttons);
    it.remove = el('button', 'ctl', buttons);
    it.primary.addEventListener('click', function () { act(it.primary, it.action); });
    it.remove.addEventListener('click', function () { act(it.remove, 'delete ' + it.model); });
    items[m.id] = it;
    return it;
  }
  function facts(it, m) {
    var memory = m.headroomMB ? m.memoryMB + ' MiB memory budget' : 'about ' + m.memoryMB + ' MiB of memory';
    setText(it.facts, mb(m.bytes) + ' MB download, ' + m.diskMB + ' MiB on disk, ' + memory +
      (m.speed ? ', ' + m.speed : ''));
    setText(it.description, isPack(m) && m.languages.length > 1 ?
      'Detects one main language per phrase. Words in another language may be missed.' : m.description || '');
    setText(it.url, m.url);
    it.model = m.id;
  }
  function choosePack(packs, s) {
    var ids = packs.map(function (m) { return m.id; });
    if (ids.indexOf(selectedPack) < 0) {
      selectedPack = [s.chosen, s.job && s.job.id, 'tinyasr-en-ru-uk', ids[0]].filter(function (id) {
        return ids.indexOf(id) >= 0;
      })[0];
    }
    return packs[ids.indexOf(selectedPack)];
  }
  function packItem(packs) {
    if (items.tinyasr) return items.tinyasr;
    var codes = [];
    packs.forEach(function (m) { (m.languages || []).forEach(function (code) {
      if (codes.indexOf(code) < 0) codes.push(code);
    }); });
    codes.sort(function (a, b) { return languageName(a).localeCompare(languageName(b)); });
    return item({id: 'tinyasr', name: 'TinyASR', languages: codes, recommended: true}, true);
  }
  function fill(bar, share) {
    var t = 'scaleX(' + Math.max(0, Math.min(1, share)).toFixed(3) + ')';
    bar.style.webkitTransform = t;
    bar.style.transform = t;
  }
  function used(text, bar, usedMB, totalMB, extra) {
    setText(text, usedMB + ' of ' + totalMB + ' MiB used (' + Math.round(usedMB * 100 / totalMB) + '%)' + (extra || ''));
    fill(bar, usedMB / totalMB);
  }
  // The disk models go on and the TV's memory, once the state has been read.
  function drawGauges(s) {
    if (!s.disk_total || !s.mem_total) return;
    gauges.style.display = 'flex';
    used(diskText, diskFill, s.disk_used, s.disk_total, ', ' + s.free + ' MiB free');
    var lv = (s.engine_mb || 0) + (s.loading_mb || 0);
    var voice = lv ? lv + ' MiB RAM' : '';
    if (s.engine_swap_mb) voice += (voice ? ' + ' : '') + s.engine_swap_mb + ' MiB swapped';
    if (s.loading || s.loading_mb) voice += (voice ? ' · ' : '') + 'loading';
    used(memText, memFill, s.mem_total - s.mem_free, s.mem_total, voice ? ', voice ' + voice : '');
  }
  function draw(s) {
    loading.style.display = 'none';
    drawGauges(s);
    var j = s.job;
    var busy = !!j && (j.state === 'downloading' || j.state === 'checking' || j.state === 'unpacking');
    setText(space, s.problem ? s.problem + '.' : 'Each model is checked against a pinned checksum.');
    var packs = s.models.filter(isPack);
    if (packs.length) {
      var pack = choosePack(packs, s), it = packItem(packs);
      it.picker.render(packs, s, pack, busy, pressed);
      drawModel(it, pack, s, j, busy);
    }
    s.models.filter(function (m) { return !isPack(m); }).forEach(function (m) {
      drawModel(item(m), m, s, j, busy);
    });
    var rows = focusRows();
    var has = rows.some(function (r) { return r.indexOf(document.activeElement) >= 0; });
    if (!has) {
      // When Use becomes disabled, another OK press must never land on Delete.
      if (items.tinyasr && !pressed) items.tinyasr.picker.focusable()[0].focus();
      else closeButton.focus();
    }
  }
  function modelButtons(it, m, state) {
    function primary(title, action) {
      label(it.primary, title);
      it.action = action || '';
      allow(it.primary, !!action);
    }
    it.remove.style.display = m.installed ? '' : 'none';
    label(it.remove, 'Delete');
    allow(it.remove, !state.downloading);
    if (state.downloading) return primary('Cancel', 'cancel');
    if (state.selected && !state.retry) return primary(state.running ? 'In use' : 'Loading…');
    if (m.installed) return primary(state.retry ? 'Retry' : 'Use', 'use ' + m.id);
    primary('Download', !state.busy && m.room && 'get ' + m.id);
  }
  function drawModel(it, m, s, j, busy) {
    facts(it, m);
    m.room = s.free >= m.needMB;
    var mine = !!j && j.id === m.id;
    var selected = m.installed && s.chosen === m.id;
    var running = m.installed && s.running === m.id;
    var retry = selected && !running && s.loading_mb === 0 && !s.loading;
    var text = '', bad = false, share = -1, wait = false;
    modelButtons(it, m, {running: running, selected: selected, retry: retry, downloading: mine && busy, busy: busy});
    if (mine && j.state === 'downloading') {
      share = j.done / j.total;
      text = 'Downloading ' + Math.round(share * 100) + '%: ' + mb(j.done) + ' of ' + mb(j.total) + ' MB' +
        (j.done ? ' at ' + (j.rate / 1000000).toFixed(1) + ' MB/s' : ', connecting…');
    } else if (mine && j.state === 'checking') {
      wait = true;
      text = 'Checking the file…';
    } else if (mine && j.state === 'unpacking') {
      share = j.total ? Math.min(1, j.done / j.total) : 0;
      text = 'Unpacking ' + Math.round(share * 100) + '%: ' + Math.round(j.done / 1048576) + ' of ' + Math.round(j.total / 1048576) + ' MB';
    } else if (mine && j.state === 'failed') {
      text = j.error + '.';
      bad = true;
    } else if (mine && j.state === 'cancelled') {
      text = 'Download cancelled.';
    } else if (!m.installed && !m.room) {
      text = 'Needs ' + m.needMB + ' MB of free space';
      bad = true;
    } else if (retry) {
      text = s.running ? 'A different model is active. Retry loading this one.' : 'Selected. Retry to load this model when Local Voice is running.';
    } else if (selected && !running) {
      // The resident footprint cannot tell how much loading work is left.
      wait = true;
      text = 'Loading…' + (s.loading_mb ? ' (' + s.loading_mb + ' MiB in RAM)' : '');
    }
    // A model that would not fit in the memory free now, counting what the one in use would give back.
    var spare = (s.mem_free || 0) + (s.running && s.running !== m.id ? s.engine_mb || 0 : 0);
    var needed = m.memoryMB + (m.headroomMB || 0);
    if (!text && !selected && running) text = 'In use. Choose this model to make it the selected one.';
    if ((!text || retry) && s.mem_total && s.running !== m.id && needed > spare) {
      text = 'Needs about ' + needed + ' MB of free memory, and ' + spare + ' MB is free now. Close an app before using it.';
      bad = true;
    }
    it.bar.style.display = share >= 0 || wait ? '' : 'none';
    it.bar.className = wait ? 'bar wait' : 'bar';
    if (share >= 0) fill(it.fill, share);
    setText(it.message, text);
    it.message.className = bad ? 'progress error' : 'progress';
  }
  function usable(b) { return !b.disabled && b.style.display !== 'none'; }
  function focusRows() {
    var rows = [];
    Object.keys(items).forEach(function (id) {
      var it = items[id];
      var r = [it.primary, it.remove].filter(usable);
      if (it.language) r.push(it.language);
      if (it.picker) r = r.concat(it.picker.focusable());
      if (r.length) rows.push(r);
    });
    rows.push([closeButton]);
    return rows;
  }
  function poll() {
    if (waiting || !timer || document.hidden) return;
    waiting = true;
    // The list needs node, which is slow to start, so between changes only the state is read.
    var whole = full || !status.models, taken = ticket;
    if (whole) full = false;
    ctl(whole ? 'models status' : 'modelstate', function (a) {
      waiting = false;
      if (!a || a.error || (whole && !Array.isArray(a.models))) {
        if (whole) full = true;
        if (timer) setText(space, status.problem || 'No answer from the model manager. Retrying…');
        return;
      }
      if (pressed && whole && finished && taken >= finished) {
        pressed.className = 'ctl';
        pressed = null;
        finished = 0;
      }
      Object.keys(a).forEach(function (k) { status[k] = a[k]; });
      var now = a.job ? a.job.id + a.job.state : '';
      if (now !== lastState) {
        lastState = now;
        full = true;
      }
      if (!timer) return;
      if (status.models) draw(status);
      else drawGauges(status);
    });
  }
  function close() {
    if (dismissLanguages) dismissLanguages();
    if (items.tinyasr) items.tinyasr.picker.close();
    clearInterval(timer);
    timer = null;
    panel.style.display = 'none';
    document.getElementById('main').style.display = '';
    if (onClose) onClose();
  }
  function open(run, closed) {
    ctl = run;
    onClose = closed;
    document.getElementById('main').style.display = 'none';
    panel.style.display = 'flex';
    closeButton.focus();
    status = status || {};
    delete status.problem;
    if (!status.models) loading.style.display = 'flex';
    selectedPack = '';
    full = true;
    timer = setInterval(poll, POLL);
    poll();
  }
  closeButton.addEventListener('click', close);
  return {open: open, close: close, rows: focusRows, isOpen: function () { return !!timer; }};
})();
