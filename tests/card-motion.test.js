'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var animations = [], widths = [], nodes = {};
['captions', 'captionSurface', 'phraseClip', 'phrase', 'settled', 'draft', 'lastWord'].forEach(function (name) {
  nodes[name] = {
    className: '',
    textContent: '',
    animate: function (frames) {
      var animation = {name: name, frames: frames, cancel: function () { this.cancelled = true; }};
      animations.push(animation);
      return animation;
    }
  };
});

var bridge, reducedMotion = {matches: false};
function Bridge() { bridge = this; }
Bridge.prototype.call = Bridge.prototype.cancel = function () {};
var context = {
  window: {matchMedia: function () { return reducedMotion; }},
  document: {getElementById: function (id) { return nodes[id]; }},
  getComputedStyle: function (node) {
    return node === nodes.phraseClip ? {direction: node.direction} : {width: widths.shift()};
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../card/captions.js'), 'utf8'), context);
var captions = context.window.LiveCaptions;
captions.show('one', Bridge, 'uri');
function publish(text, final) {
  bridge.onservicecallback(JSON.stringify({returnValue: true, captionSession: 'one', caption: text, final: final}));
}

publish('Открой сериал', false);
assert.strictEqual(nodes.lastWord.textContent, 'сериал');
assert.strictEqual(animations.length, 0);

widths = ['308.391px', '556.234px'];
publish('Открой сериал Westworld', false);
assert.strictEqual(nodes.settled.textContent, 'Открой сериал ');
assert.strictEqual(nodes.lastWord.textContent, 'Westworld');
assert.strictEqual(animations[0].name, 'captionSurface');
assert.strictEqual(animations[0].frames[0].transform, 'scaleX(' + 308.391 / 556.234 + ')');
assert.strictEqual(animations[1].name, 'phraseClip');
assert.strictEqual(animations[2].name, 'phrase');
var delta = 556.234 - 308.391;
assert.strictEqual(animations[1].frames[0].transform, 'translateX(' + -delta / 2 + 'px)');
assert.strictEqual(animations[2].frames[0].transform, 'translateX(' + delta + 'px)');
assert.ok(animations.every(function (a) { return !('width' in a.frames[0]); }));
console.log('ok   grow the background and move the fade without resizing text');

reducedMotion.matches = true;
widths = ['444.125px'];
publish('Открой сериал Westworld и включи', false);
assert.strictEqual(nodes.draft.textContent, 'и ');
assert.strictEqual(nodes.lastWord.textContent, 'включи');
assert.ok(animations.every(function (a) { return a.cancelled; }));
assert.strictEqual(animations.length, 3);

publish('映画を探してください今日', false);
assert.ok(nodes.lastWord.textContent.length <= 12);
assert.strictEqual(nodes.settled.textContent + nodes.draft.textContent + nodes.lastWord.textContent,
  '映画を探してください今日');
publish('Открой сериал Westworld и включи вторую серию', true);
assert.strictEqual(nodes.lastWord.textContent, '');
assert.strictEqual(nodes.settled.textContent, 'Открой сериал Westworld и включи вторую серию');
console.log('ok   keep the last word with the dots, including rapid updates and final text');

captions.hide();
captions.show('one', Bridge, 'uri');
nodes.phraseClip.direction = 'rtl';
reducedMotion.matches = false;
publish('شغل', false);
widths = ['200px', '300px'];
publish('شغل مسلسل', false);
assert.strictEqual(animations[4].frames[0].transform, 'translateX(50px)');
assert.strictEqual(animations[5].frames[0].transform, 'translateX(-100px)');
console.log('ok   the fade follows the leading edge for right-to-left speech');
