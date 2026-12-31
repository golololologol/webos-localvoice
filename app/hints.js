// A short, local illustration of what changing an on-screen setting will do.
// No media is loaded until the pointer or remote focus rests on that setting.
window.SettingPreview = (function () {
  'use strict';
  var hints = {
    toasts: {name: 'Toasts', on: 'See status messages as brief notifications.', off: 'Voice works without status notifications.'},
    captions: {name: 'Live captions', on: 'TinyASR shows words while you speak. Other models show the final phrase.', off: 'The orb stays, but the transcript is hidden.'}
  };
  var timer = null, target = null, popup = null, video = null;
  var delay = 850;

  function close() {
    clearTimeout(timer);
    timer = null;
    target = null;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video = null;
    }
    if (popup) {
      popup.parentNode.removeChild(popup);
      popup = null;
    }
  }

  function text(parent, tag, value) {
    var child = document.createElement(tag);
    child.textContent = value;
    parent.appendChild(child);
  }

  function media(parent, path) {
    var poster = document.createElement('img');
    poster.alt = '';
    poster.src = path + '.png';
    parent.appendChild(poster);
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var player = document.createElement('video');
    if (!player.canPlayType || !player.canPlayType('video/webm; codecs="vp8"')) return;
    video = player;
    player.muted = player.loop = player.autoplay = true;
    player.setAttribute('playsinline', '');
    player.addEventListener('playing', function () { player.className = 'playing'; });
    player.src = path + '.webm';
    parent.appendChild(player);
    var started = player.play();
    if (started && started.catch) started.catch(function () {});
  }

  function position(button) {
    // Older TV browsers report unzoomed rectangles. Measure their units
    // independently of the zoom used to fit the page to the screen.
    var zoom = parseFloat(document.documentElement.style.zoom) || 1;
    var page = document.getElementById('main');
    var scale = page.getBoundingClientRect().width / page.offsetWidth || 1;
    var anchor = button.getBoundingClientRect();
    var left = (anchor.left + anchor.width / 2) / scale - popup.offsetWidth / 2;
    var right = window.innerWidth / zoom - popup.offsetWidth - 14;
    var top = anchor.bottom / scale + 10;
    if (top + popup.offsetHeight > window.innerHeight / zoom - 14) {
      top = anchor.top / scale - popup.offsetHeight - 10;
    }
    popup.style.left = Math.max(14, Math.min(left, right)) + 'px';
    popup.style.top = Math.max(14, top) + 'px';
  }

  function show(button) {
    timer = null;
    if (button !== target || button.disabled || document.hidden || !button.getClientRects().length) return close();
    var hint = hints[button.id], on = button.getAttribute('aria-pressed') !== 'true';
    popup = document.createElement('aside');
    popup.className = 'setting-preview';
    popup.setAttribute('aria-hidden', 'true');
    text(popup, 'strong', hint.name + (on ? ' on' : ' off'));
    var frame = document.createElement('div');
    frame.className = 'preview-media';
    popup.appendChild(frame);
    media(frame, 'hints/' + button.id + (on ? '-on' : '-off'));
    text(popup, 'p', on ? hint.on : hint.off);
    document.body.appendChild(popup);
    position(button);
  }

  function schedule(button) {
    if (target === button) return;
    close();
    target = button;
    timer = setTimeout(function () { show(button); }, delay);
  }

  Object.keys(hints).forEach(function (id) {
    var button = document.getElementById(id);
    button.addEventListener('mouseenter', function () { schedule(button); });
    button.addEventListener('focus', function () { schedule(button); });
    button.addEventListener('mouseleave', close);
    button.addEventListener('blur', close);
  });
  document.addEventListener('click', close, true);
  document.addEventListener('keydown', close, true);
  document.addEventListener('visibilitychange', close);
  document.addEventListener('webOSRelaunch', close);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  return {close: close};
})();
