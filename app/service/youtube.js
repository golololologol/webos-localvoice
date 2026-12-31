// Keep the hosted page's normal launch flags. Only the fragment changes between
// searches so a running wrapper can navigate without reloading the document.
'use strict';
var STOCK = 'youtube.leanback.v4';
var FOXTENDED = 'io.github.foxi69.foxtended';
var SEARCH = 'https://www.youtube.com/tv?env_forceFullAnimation=1&env_enableWebSpeech=1&env_enableVoice=1#/search?inApp=true&vq=';

function isYouTube(id) {
  return id === STOCK || id === FOXTENDED;
}

function search(id, text, info) {
  var encoded = encodeURIComponent(text);
  // AdFree uses the same ID as LG's YouTube. Keep the original voice intent
  // for stock installs and older TVs where the wrapper can't be identified.
  if (id === FOXTENDED || (info && (info.vendor === 'webosbrew.org' || /ad[\s-]*free/i.test(info.title || '')))) {
    return {target: SEARCH + encoded.replace(/%20/g, '+')};
  }
  return {contentTarget: 'launch=voice&vq=' + encoded};
}

module.exports = {isYouTube: isYouTube, search: search, STOCK: STOCK};
