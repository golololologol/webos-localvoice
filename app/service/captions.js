// The regular voice level feed is public. Only the floating card may subscribe
// to text, for the current phrase. A late launch receives the newest revision.
'use strict';

function Captions(appId) {
  this.appId = appId;
  this.clear();
}

Captions.prototype.clear = function () {
  clearTimeout(this.timer);
  this.timer = null;
  this.session = null;
  this.listener = null;
  this.latest = null;
  this.previous = [];
  this.visible = [];
};

Captions.prototype.begin = function (session) {
  this.clear();
  this.session = session;
};

Captions.prototype.watch = function (m, h, session) {
  var appId;
  try { appId = m.applicationID(); } catch (e) {}
  if (!session || session !== this.session || appId !== this.appId) {
    return m.respond('{"returnValue":false,"subscribed":false}');
  }
  h.subscriptionAdd('captions', m);
  this.listener = m;
  m.respond(this.latest || '{"returnValue":true,"subscribed":true}');
};

Captions.prototype.cancel = function (token) {
  if (this.listener && this.listener.uniqueToken() === token) this.listener = null;
};

var JOINED_SCRIPT = /[\u0e00-\u0eff\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff]/;
var JOINED_MARK = /[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1\u0eb4-\u0ebc\u0ec8-\u0ecd\u17b4-\u17d3\u17dd\u3099-\u309a]/;

// These scripts often have no spaces. Keep their combining marks together
// and group embedded names in other scripts as whole words.
function joinedWords(text) {
  var words = [], space = '', word = false;
  Array.from(text).forEach(function (ch) {
    if (/\s/.test(ch)) { space += ch; word = false; return; }
    var joined = JOINED_SCRIPT.test(ch);
    var last = words[words.length - 1];
    if (last && !space && (JOINED_MARK.test(ch) || (joined && /\u17d2$/.test(last)) || (!joined && word))) {
      words[words.length - 1] += ch;
    } else words.push(space + ch);
    space = '';
    word = !joined;
  });
  return words;
}

// Show the first word as soon as the recognizer has moved on to the next,
// unless it just contradicted itself. Then grow by confirmed words, keeping
// a three-word margin when a slow update already contains a whole phrase.
Captions.prototype.stabilize = function (text) {
  var joined = JOINED_SCRIPT.test(text);
  var words = joined ? joinedWords(text) : text.split(/\s+/);
  var keys = words.map(function (word) { return word.trim().toLowerCase().replace(/[.,?!…:;]+$/, ''); });
  var visible = this.visible.length;
  var agreed = 0;
  while (agreed < keys.length && keys[agreed] === this.previous[agreed]) agreed++;
  // If a later guess rewrites the opening words, wait for confirmation
  // before replacing an already visible caption.
  var count = agreed || (visible ? 0 : Math.max(0, words.length - 3));
  if (!count && !visible && words.length > 1 && !joined &&
      (!this.previous.length || keys[0].indexOf(this.previous[0]) === 0)) count = 1;
  // Changing only case or punctuation doesn't complete a trailing word.
  if (visible && !JOINED_SCRIPT.test(words[words.length - 1]) &&
      agreed === keys.length && agreed === this.previous.length) count--;
  this.previous = keys;
  // A punctuation change alone can repeat the first letter of an unfinished word.
  if (keys.length === 1 && keys[0].length === 1) return '';
  // A guessed new sentence after a pause is particularly likely to move.
  // Let the next hypothesis confirm it before showing that transition.
  for (var i = Math.max(agreed, 1); i < count; i++) {
    if (/[.?!…]$/.test(words[i - 1])) { count = i; break; }
  }
  if (count < visible) return '';
  var prefix = keys.slice(0, count);
  // A confirmed correction can replace the same number of visible words.
  // Case, punctuation and spacing changes alone need no new animation.
  if (count === visible && prefix.every(function (key, i) { return key === this.visible[i]; }, this)) return '';
  this.visible = prefix;
  return words.slice(0, count).join(joined ? '' : ' ').replace(/[.,?!…:;]+$/, '');
};

Captions.prototype.publish = function (session, text, final) {
  if (!session || session !== this.session || this.timer) return;
  if (!final) text = this.stabilize(text);
  if (!text) return;
  var body = JSON.stringify({returnValue: true, subscribed: true, captionSession: session,
    caption: text, final: final});
  if (body === this.latest) return;
  this.latest = body;
  if (this.listener) {
    try { this.listener.respond(body); } catch (e) { this.listener = null; }
  }
  if (final) this.timer = setTimeout(this.clear.bind(this), 4000);
};

module.exports = Captions;
