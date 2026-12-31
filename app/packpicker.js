// A language pack selector. Keep each option in place across status polls so the Magic Remote's
// focus and the scroll position survive updates. Plain ES5, with a bounded list for older TVs.
window.PackPicker = (function () {
  'use strict';
  function element(tag, parent, cls) {
    var child = document.createElement(tag);
    child.className = cls;
    parent.appendChild(child);
    return child;
  }
  function text(el, value) { if (el.textContent !== value) el.textContent = value; }
  function enabled(m) {
    var disabled = m.disabledLanguages || [];
    return (m.languages || []).filter(function (code) { return disabled.indexOf(code) < 0; });
  }
  function create(parent, name, choose, languageName, changeLanguage) {
    var root = element('div', parent, 'pack-picker');
    var caption = element('p', root, 'pack-caption');
    var button = element('button', root, 'ctl pack-select');
    var currentName = element('span', button, 'pack-name');
    var arrow = element('span', button, 'pack-arrow');
    var options = element('div', root, 'pack-options');
    var summary = element('p', root, 'pack-summary');
    var languages = element('div', root, 'pack-languages');
    var languageCaption = element('p', languages, 'pack-caption');
    var languageButtons = element('div', languages, 'pack-language-buttons');
    var languageHint = element('p', languages, 'pack-language-hint');
    var languagePack = '', switches = [];
    var entries = {}, order = [], selected = '', open = false, locked = false;
    caption.textContent = 'Language pack';
    languageCaption.textContent = 'Recognition languages';
    languageHint.textContent = 'Choose which languages TinyASR may recognise. Keep at least one enabled.';
    languages.hidden = true;
    arrow.setAttribute('aria-hidden', 'true');
    button.type = 'button';
    options.id = 'tinyasr-packs';
    options.setAttribute('role', 'listbox');
    options.setAttribute('aria-label', 'TinyASR language packs');
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-controls', options.id);

    function close(refocus) {
      open = false;
      options.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (refocus) button.focus();
    }
    function show() {
      if (locked) return;
      open = true;
      options.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      entries[selected].button.focus();
    }
    function add(m) {
      var option = element('button', options, 'pack-option');
      var label = element('span', option, 'pack-option-name');
      var detail = element('span', option, 'pack-option-state');
      option.type = 'button';
      option.setAttribute('role', 'option');
      label.textContent = name(m);
      option.addEventListener('click', function () {
        if (locked) return;
        close(true);
        choose(m.id);
      });
      var entry = {button: option, detail: detail};
      entries[m.id] = entry;
      order.push(option);
      return entry;
    }
    function packState(m, s, busy) {
      if (s.job && busy && s.job.id === m.id) return 'Downloading';
      if (!m.installed) return 'Get';
      if (s.running === m.id) return 'In use';
      if (s.chosen === m.id) return 'Selected';
      return 'Downloaded';
    }
    function renderLanguages(m, pending) {
      languages.hidden = !m.installed || m.languages.length < 2;
      if (languages.hidden) return;
      if (languagePack !== m.id) {
        languagePack = m.id;
        languageButtons.textContent = '';
        switches = m.languages.map(function (code) {
          var control = element('button', languageButtons, 'ctl pack-language');
          control.type = 'button';
          control.addEventListener('click', function () {
            if (locked) return;
            close(false);
            changeLanguage(control, m.id, code, control.getAttribute('aria-pressed') !== 'true');
          });
          return control;
        });
      }
      var codes = enabled(m);
      switches.forEach(function (control, i) {
        var title = languageName(m.languages[i]), on = codes.indexOf(m.languages[i]) >= 0;
        var saving = control === pending;
        control.className = 'ctl pack-language' + (saving ? ' busy' : on ? ' on' : '');
        text(control, title + ' · ' + (on ? 'On' : 'Off'));
        control.setAttribute('aria-pressed', String(on));
        control.setAttribute('aria-busy', String(saving));
        control.disabled = !saving && (locked || (on && codes.length === 1));
      });
    }
    function render(packs, s, picked, busy, pending) {
      selected = picked.id;
      locked = !!pending;
      // An in-flight command belongs to the pack it was sent for.
      button.disabled = locked;
      text(currentName, name(picked));
      button.setAttribute('aria-label', 'Language pack, ' + name(picked));
      var downloaded = 0, active = '', job = '';
      packs.forEach(function (m) {
        var entry = entries[m.id] || add(m);
        var state = packState(m, s, busy);
        if (m.installed) downloaded++;
        var codes = enabled(m);
        if (m.installed && s.chosen === m.id) active = codes.map(languageName).join(', ');
        if (busy && s.job.id === m.id) job = name(m);
        text(entry.detail, state + (m.installed && codes.length < m.languages.length ? ' · ' + codes.join(', ').toUpperCase() : ''));
        entry.detail.className = 'pack-option-state' + (state === 'In use' ? ' active-pack' : '');
        entry.button.setAttribute('aria-selected', m.id === selected ? 'true' : 'false');
      });
      text(summary, downloaded + ' of ' + packs.length + ' packs downloaded' +
        (active ? ' · Selected: ' + active : '') +
        (job && s.job.id !== picked.id ? ' · Downloading: ' + job : ''));
      renderLanguages(picked, pending);
    }
    close(false);
    button.addEventListener('click', function () { if (open) close(true); else show(); });
    root.addEventListener('focusout', function (e) { if (!root.contains(e.relatedTarget)) close(false); });
    root.addEventListener('keydown', function (e) {
      if (!open) return;
      var at = order.indexOf(document.activeElement);
      if (e.keyCode === 27 || e.keyCode === 461) close(true);
      else if (e.keyCode === 38 || e.keyCode === 40) {
        var next = Math.max(0, Math.min(order.length - 1, at + (e.keyCode === 38 ? -1 : 1)));
        order[next].focus();
      } else if (e.keyCode === 37 || e.keyCode === 39) close(true);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    return {
      render: render,
      close: close,
      focusable: function () {
        var controls = open ? [button].concat(order) : button.disabled ? [] : [button];
        return languages.hidden ? controls : controls.concat(switches.filter(function (control) { return !control.disabled; }));
      }
    };
  }
  return {create: create};
})();
