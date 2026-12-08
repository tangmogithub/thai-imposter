/**
 * Multi-language Cultural Word Packs Registry
 * Supported languages: th, en, ja, ko, zh
 */
const thPacks = require('../words');
const enPacks = require('./en');
const jaPacks = require('./ja');
const koPacks = require('./ko');
const zhPacks = require('./zh');

const PACKS_BY_LANG = {
  th: thPacks.WORD_PACKS,
  en: enPacks,
  ja: jaPacks,
  ko: koPacks,
  zh: zhPacks,
};

const SUPPORTED_LANGS = ['th', 'en', 'ja', 'ko', 'zh'];

function normalizeLang(lang) {
  const code = String(lang || 'en').toLowerCase().split('-')[0];
  return SUPPORTED_LANGS.includes(code) ? code : 'en';
}

function getPacksForLang(lang) {
  return PACKS_BY_LANG[normalizeLang(lang)] || PACKS_BY_LANG.en;
}

function getPackSummariesForLang(lang) {
  const packs = getPacksForLang(lang);
  return Object.values(packs).map((p) => ({
    id: p.id,
    name: p.name,
    emoji: p.emoji,
    description: p.description,
    count: p.pairs.length,
  }));
}

module.exports = {
  SUPPORTED_LANGS,
  PACKS_BY_LANG,
  normalizeLang,
  getPacksForLang,
  getPackSummariesForLang,
};
