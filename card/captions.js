// One subscription per phrase, kept across listening, thinking and result
// relaunches. Only the changing end of the phrase is animated.
window.LiveCaptions = (function () {
  'use strict';
  var layer = document.getElementById('captions');
  var surface = document.getElementById('captionSurface');
  var clip = document.getElementById('phraseClip');
  var phrase = document.getElementById('phrase');
  var settled = document.getElementById('settled');
  var draft = document.getElementById('draft');
  var lastWord = document.getElementById('lastWord');
  var last = '', session = null, feed = null, final = false;
  var motion = [];
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  function hide() {
    var old = feed;
    session = feed = null;
    layer.className = '';
    if (old) { try { old.cancel(); } catch (e) {} }
  }
  function clear() {
    hide();
    stopMotion();
    final = false;
    last = '';
    settled.textContent = draft.textContent = lastWord.textContent = '';
  }
  // Recognizers revise previous words, spacing and punctuation. Compare with
  // the previous hypothesis, keeping only the shared whole words bright.
  function sharedWords(a, b) {
    if (b.indexOf(a + ' ') === 0) return a.length + 1;
    var end = 0;
    for (var i = 0; i < a.length && a[i] === b[i]; i++) {
      if (/\s/.test(a[i])) end = i + 1;
    }
    return end;
  }
  function stopMotion() {
    while (motion.length) motion.pop().cancel();
  }
  function grow(before, after, direction) {
    if (!(after > before + 6)) return;
    // Scale only the background. Move the faded edge with it while the
    // text stays at its final line width and follows the opposite edge.
    // No layout or gradient repaint is needed on animation frames.
    var delta = (after - before) * (direction === 'rtl' ? -1 : 1);
    var timing = {duration: 125, easing: 'cubic-bezier(.2,.7,.25,1)'};
    function move(node, from) {
      motion.push(node.animate([{transform: from}, {transform: 'none'}], timing));
    }
    move(surface, 'scaleX(' + before / after + ')');
    move(clip, 'translateX(' + -delta / 2 + 'px)');
    move(phrase, 'translateX(' + delta + 'px)');
  }
  function render(text, complete) {
    if (!complete) text = text.replace(/[.,!?…]+$/, '');
    if (final || !text || (last === text && !complete)) return;
    var split = complete ? text.length : sharedWords(last, text);
    var animate = surface.animate && !(reduce && reduce.matches);
    var before = last && animate && parseFloat(getComputedStyle(surface).width);
    stopMotion();
    final = complete;
    last = text;
    // Keep the dots with the final word, limiting the unbreakable part for
    // scripts without spaces and very long tokens.
    var tail = complete ? text.length : Math.max(split, text.lastIndexOf(' ') + 1, text.length - 12);
    if (text.charCodeAt(tail) >= 0xdc00 && text.charCodeAt(tail) <= 0xdfff) tail--;
    settled.textContent = text.slice(0, split);
    draft.textContent = text.slice(split, tail);
    lastWord.textContent = text.slice(tail);
    draft.className = lastWord.className = '';
    layer.className = complete ? 'visible final' : 'visible';
    // Keep the most recent two lines visible even for scripts without spaces.
    var scrollHeight = phrase.scrollHeight;
    // Read geometry together, while layout is up to date. The animation
    // class and scroll position do not affect the measured logical width.
    var after = before && parseFloat(getComputedStyle(surface).width);
    var direction = after > before + 6 && getComputedStyle(clip).direction;
    phrase.scrollTop = scrollHeight;
    draft.className = lastWord.className = complete ? '' : 'new-words';
    if (before) grow(before, after, direction);
  }
  function show(id, Bridge, uri) {
    if (id && id === session && feed) return;
    clear();
    if (!id) return;
    session = id;
    var active = feed = new Bridge();
    active.onservicecallback = function (message) {
      if (active !== feed) return;
      var update;
      try { update = JSON.parse(message); } catch (e) { return; }
      if (!update || update.returnValue === false) return clear();
      if (update.captionSession !== session || typeof update.caption !== 'string') return;
      render(update.caption, update.final === true);
    };
    try { active.call(uri, JSON.stringify({subscribe: true, captions: true, captionSession: id})); }
    catch (e) { clear(); }
  }
  return {show: show, hide: hide, clear: clear};
})();
