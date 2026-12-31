// TopUI can open over an active keyboard. Older floating windows need to
// exist before typing starts or webOS dismisses the keyboard.
'use strict';

function Overlay(appId, idle) {
  this.appId = appId;
  this.idle = idle;
  this.listener = null;
  this.visible = false;
  this.keyboard = false;
  this.supported = false;
  this.onDemand = false;
  this.opening = 0;
  this.queued = null;
  this.timer = null;
  this.retry = 1500;
}

Overlay.prototype.ready = function () {
  return !!(this.listener && this.visible);
};

// A tap can finish before the new window subscribes. Carry the latest
// state into its handshake instead of trying to open a second window.
Overlay.prototype.deliver = function (card) {
  if ((this.ready() || this.onDemand) && this.send(card)) return true;
  if (!this.onDemand || !this.supported) return false;
  if (Date.now() < this.opening) {
    this.queued = card;
    return true;
  }
  if (card.state === 'close') return true;
  this.queued = null;
  this.opening = Date.now() + 1500;
  return false;
};

Overlay.prototype.send = function (card) {
  if (!this.listener) return false;
  try {
    this.listener.respond(JSON.stringify({returnValue: true, subscribed: true,
      keyboard: this.keyboard, onDemand: this.onDemand, card: card}));
    return true;
  } catch (e) {
    this.listener = null;
    return false;
  }
};

Overlay.prototype.watch = function (m, h) {
  var appId;
  try { appId = m.applicationID(); } catch (e) {}
  if (!this.supported || appId !== this.appId) return m.respond('{"returnValue":false}');
  h.subscriptionAdd('overlay', m);
  this.listener = m;
  this.retry = 1500;
  this.opening = 0;
  this.send(this.queued || undefined);
  this.queued = null;
};

Overlay.prototype.cancel = function (token) {
  if (this.listener && this.listener.uniqueToken() === token) {
    this.listener = null;
    this.prepare();
  }
};

Overlay.prototype.prepare = function () {
  var self = this;
  if (this.onDemand || !this.supported || this.timer || this.listener || this.visible || this.keyboard) return;
  this.timer = setTimeout(function () {
    self.timer = null;
    if (self.onDemand || self.visible || self.keyboard || self.listener || !self.supported) return;
    // Installation of the companion package can still be in progress.
    // Back off if the app manager is busy or has evicted the renderer.
    if (self.idle() !== false) {
      self.retry = Math.min(60000, self.retry * 3);
      self.prepare();
    }
  }, this.retry);
};

Overlay.prototype.update = function (reply) {
  if (!reply || reply.returnValue === false || reply.subscribed === false || !Array.isArray(reply.windows)) {
    this.supported = false;
    this.visible = false;
    this.keyboard = false;
    this.send({state: 'quit'});
    this.listener = null;
    return;
  }
  if (reply.subscribed === true) this.supported = true;
  var id = this.appId;
  this.visible = reply.windows.some(function (w) { return w.appId === id; });
  var keyboard = reply.windows.some(function (w) {
    return w.windowType === '_WEBOS_WINDOW_TYPE_KEYBOARD' || w.appId === 'com.webos.app.keyboard';
  });
  if (this.keyboard !== keyboard) {
    this.keyboard = keyboard;
    this.send();
  }
  this.prepare();
};

Overlay.prototype.start = function (handle) {
  var self = this;
  try {
    this.stream = handle.subscribe('luna://com.webos.surfacemanager/getForegroundWindowInfo', '{"subscribe":true}');
    this.stream.addListener('response', function (m) {
      var reply;
      try { reply = JSON.parse(m.payload()); } catch (e) { return; }
      self.update(reply);
    });
  } catch (e) { /* Older TVs keep the one-window-per-phrase behaviour. */ }
};

module.exports = Overlay;
