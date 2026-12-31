// luna-send -i prints a stream of JSON objects, sometimes across several
// stdout chunks. A change between two fields can leave focus true throughout.
'use strict';

function watch(stdout, update) {
  var pending = '';
  stdout.setEncoding('utf8');
  stdout.on('data', function (data) {
    pending += data;
    var lines = pending.split(/\n(?=\{)/);
    pending = '';
    lines.forEach(function (line, i) {
      // The trailing newline can be delivered separately from the reply.
      if (!line.trim()) return;
      var reply;
      try { reply = JSON.parse(line); } catch (e) {
        if (i === lines.length - 1 && line.length <= 16384) pending = line;
        else update(null, true);
        return;
      }
      if (!reply || reply.returnValue === false) return update(null, true);
      var widget = reply.currentWidget || reply;
      if (typeof widget.focus === 'boolean') update(widget.focus ? widget : null, reply.focusChanged === true);
    });
  });
}

function privateField(widget) {
  return widget && (widget.hiddenText === true || widget.sensitiveData === true ||
    /password|pin|secret/i.test(widget.contentType));
}

// A deferred phrase must go only to a newly selected, ordinary text
// field. The URL bar, numbers, passwords and unknown widgets don't qualify.
function searchField(widget) {
  return !!widget && widget.hiddenText === false && !privateField(widget) &&
    /^(text|search)$/i.test(widget.contentType);
}

module.exports = {watch: watch, privateField: privateField, searchField: searchField};
