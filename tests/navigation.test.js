// Exercise the real directional navigation with model actions and language tags.
'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
var source = fs.readFileSync(path.join(__dirname, '../app/app.js'), 'utf8');
var document = {}, all = [];
function button(name, x, y, w, h, tag) {
  var box = {left: x, right: x + w, top: y, bottom: y + h, width: w, height: h};
  var b = {
    name: name, disabled: false, parentNode: {className: ''},
    classList: {contains: function (c) { return !!tag && c === 'language-tag'; }},
    getClientRects: function () { return [box]; },
    getBoundingClientRect: function () { return box; },
    focus: function () { document.activeElement = b; }
  };
  all.push(b);
  return b;
}
var close = button('Close', 400, 0, 100, 30);
close.parentNode.className = 'topline';
var badge = button('74 languages', 400, 40, 100, 20, true);
var pack = button('Language pack', 0, 80, 500, 35);
var en = button('English', 0, 125, 100, 30);
var ru = button('Russian', 150, 125, 100, 30);
var action = button('Download', 0, 180, 130, 30);
var remove = button('Delete', 150, 180, 130, 30);
document.getElementById = function () { return {getElementsByTagName: function () { return all; }}; };
var context = {window: {ModelView: {isOpen: function () { return true; }}}, document: document};
vm.runInNewContext(source.slice(source.indexOf('  function buttons()'), source.indexOf('  // Steps of a tenth')), context);
close.focus(); context.move(0, 1);
assert.strictEqual(document.activeElement, pack);
pack.focus(); context.move(0, -1);
assert.strictEqual(document.activeElement, close);
en.focus(); context.move(1, 0);
assert.strictEqual(document.activeElement, ru);
ru.focus(); context.move(0, 1);
assert.strictEqual(document.activeElement, remove);
remove.focus(); context.move(-1, 0);
assert.strictEqual(document.activeElement, action);
badge.focus();
assert.ok(context.place()); // externally focused tags retain ordinary keyboard access
context.move(0, 1);
assert.strictEqual(document.activeElement, pack);
console.log('ok   directional model navigation skips language tags and retains pack and action controls');