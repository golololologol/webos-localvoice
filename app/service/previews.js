// Optional TinyASR previews share the final recognizer's PCM pipe. At most one
// incremental request can be outstanding, so slow captions cannot build up a
// queue of work ahead of the final result.
'use strict';

var EARLY_WINDOWS = 20;  // Send every 100 ms for the first two seconds.
var DELTA_WINDOWS = 2;   // Then batch updates in pairs to save CPU.
var MAX_DELTA_WINDOWS = 16;
var MAX_WINDOWS = 100;
var RESET = -2147483648;

function listening(s) {
  return s && s.captions && !s.quiet && !s.closed && s.state === 'listening' && s.confirmed !== false;
}

function writable(engine) {
  return engine.tinyasr && engine.ready && engine.child && !engine.stopping;
}

// Copy the new PCM directly behind its header, including any windows
// accumulated while the previous preview was running.
function frame(id, windows, from) {
  var header = Buffer.allocUnsafe(8);
  header.writeUInt32LE(id, 4);
  if (!windows) {
    header.writeInt32LE(RESET, 0);
    return header;
  }
  var parts = [header], bytes = 0;
  for (var i = from; i < windows.length; i++) {
    parts.push(windows[i]);
    bytes += windows[i].length;
  }
  header.writeInt32LE(-(bytes / 2), 0);
  return Buffer.concat(parts, bytes + 8);
}

function write(engine, data) {
  try {
    // A false return only signals backpressure. Node still queues this frame.
    engine.child.stdin.write(data);
    return true;
  } catch (e) { return false; }
}

function Preview() {
  this.reset();
}

Preview.prototype.reset = function () {
  this.child = null;
  this.active = null;
  this.pending = null;
  this.disabled = null;
};

Preview.prototype.feed = function (s, engine) {
  if (!listening(s) || !writable(engine) || engine.waiting || !s.detector.heardSpeech()) return false;
  if (this.child !== engine.child) {
    this.reset();
    this.child = engine.child;
  }
  if (this.disabled === s.id) return false;
  if (this.active && this.active.id !== s.id) this.cancel(this.active, engine);

  if (!this.active) {
    var detector = s.detector;
    var start = detector.options.guard;
    if (detector.first >= 0) start = Math.max(start, detector.first - (detector.options.leadIn || 0));
    this.active = {id: s.id, engine: engine, start: start, next: start, started: false, text: ''};
  }
  var active = this.active;
  var count = s.windows.length - active.next;
  if (count > MAX_DELTA_WINDOWS || s.windows.length > MAX_WINDOWS) {
    // Keep the existing caption and leave the rest of the audio to the final
    // pass. Sending a large backlog here would delay release-to-result.
    this.disabled = s.id;
    this.cancel(s, engine);
    return false;
  }
  var minimum = active.next - active.start < EARLY_WINDOWS ? 1 : DELTA_WINDOWS;
  if (this.pending !== null || count < minimum) return false;

  if (!write(engine, frame(s.id, s.windows, active.next))) {
    this.disabled = s.id;
    return false;
  }
  active.next = s.windows.length;
  active.started = true;
  this.pending = s.id;
  return true;
};

Preview.prototype.reply = function (line, s) {
  var match = /^PARTIAL (\d+) (.*)$/.exec(line);
  if (!match || this.pending === null || Number(match[1]) !== this.pending) return '';
  var id = this.pending;
  // An empty caption is also the acknowledgement for that request.
  this.pending = null;
  var active = this.active;
  if (!active || !listening(s) || s.id !== active.id) return '';
  // Even an old acknowledgement frees the worker for the current phrase.
  // Send buffered audio immediately, but never show the old text.
  if (active.engine.child !== this.child) return '';
  if (active.next < s.windows.length) this.feed(s, active.engine);
  if (active.id !== id) return '';
  var text = match[2].trim();
  if (!text || text === active.text) return '';
  active.text = text;
  return text;
};

Preview.prototype.cancel = function (s, engine) {
  var active = this.active;
  if (!active || active.id !== s.id) return;
  this.active = null;
  if (active.started && this.child === engine.child && writable(engine)) {
    write(engine, frame(s.id, null));
  }
  // The pending acknowledgement still belongs to the old request. Wait for
  // it before issuing a preview for another session, even after this reset.
};

module.exports = Preview;
