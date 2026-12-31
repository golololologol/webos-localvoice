// Russian names whose spoken form leaves the spelling ambiguous. Keep the
// given name and surname together: Крит alone can be the island. Only list
// variants for the complete name, never a global substitution for a word.
'use strict';

var spellings = Object.create(null);
var unvoiced = {'б': 'п', 'в': 'ф', 'г': 'к', 'д': 'т', 'ж': 'ш', 'з': 'с'};

// A final voiced consonant can sound like its voiceless partner. Doubled
// consonants in borrowed names also often come back as single letters.
function key(text) {
  return text.toLowerCase().replace(/([бвгджзклмнпрстфхцчшщ])\1/g, '$1')
    .replace(/[бвгджз]$/, function (end) { return unvoiced[end]; });
}

function name(canonical, variants) {
  [canonical].concat(variants || []).forEach(function (form) {
    spellings[key(form)] = canonical;
  });
}

name('Егор Крид');
name('Егора Крида', ['Егора Крита']);
name('Егору Криду', ['Егору Криту']);
name('Егором Кридом', ['Егором Критом']);
name('Егоре Криде', ['Егоре Крите']);
name('Александр Ревва');
name('Александра Реввы');
name('Григорий Лепс', ['Григорий Левс']);
name('Джонни Депп');
name('Джонни Деппа');
name('Джонни Деппом');
name('Леонардо ДиКаприо', ['Леонардо Ди Каприо', 'Леонардо Де Каприо', 'Леонардо Декаприо']);
name('Вуди Аллен', ['Вуди Аллин']);
name('Уэс Андерсон');
name('Уэса Андерсона');
name('Эдди Мерфи', ['Эдди Мёрфи']);
name('Брэд Питт', ['Бред Питт']);
name('Том Круз');
name('Киану Ривз');
name('Джеймс Бонд');
name('Райан Гослинг');
name('Уилл Смит');
name('Харрисон Форд');
name('Джим Керри');
name('Мэтт Деймон');

// JS word boundaries aren't Cyrillic-aware on older webOS. Match a
// complete run of words, preserving punctuation and adjacent search terms.
function correct(text) {
  return text.replace(/(^|[\s()[\].,:;!?…—])([а-яё]+(?: [а-яё]+)+)(?=$|[\s()[\].,:;!?…—])/gi, function (run, before, phrase) {
    var words = phrase.split(' ');
    for (var i = 0; i + 1 < words.length; i++) {
      var pair = words[i] + ' ' + words[i + 1];
      var triple = i + 2 < words.length && spellings[key(pair + ' ' + words[i + 2])];
      var replacement = triple || spellings[key(pair)];
      if (replacement) words.splice(i, triple ? 3 : 2, replacement);
    }
    return before + words.join(' ');
  });
}

module.exports = correct;
