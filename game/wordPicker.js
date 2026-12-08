/**
 * Multi-language word pair selection with cross-device anti-repeat history.
 */
const { getPacksForLang, normalizeLang } = require('../data/words/index');

function mergeDeviceSeenKeys(room, seenPairKeys) {
  if (!Array.isArray(seenPairKeys)) return;
  const list = seenPairKeys.slice(-250);
  const base = Date.now() - list.length * 1000;
  list.forEach((key, idx) => {
    const cleanKey = String(key || '').trim().slice(0, 120);
    if (!cleanKey) return;
    const score = base + idx * 1000;
    const prev = room.deviceSeenOrder.get(cleanKey) || 0;
    if (score > prev) room.deviceSeenOrder.set(cleanKey, score);
  });
}

function pickWordPair(room) {
  const lang = normalizeLang(room.settings.lang);
  const langPacks = getPacksForLang(lang);
  let pool = [];

  if (!room.settings.useCustomOnly) {
    const validSelected = (room.settings.selectedPacks || []).filter((id) => Boolean(langPacks[id]));
    const packIds = validSelected.length ? validSelected : Object.keys(langPacks);
    for (const packId of packIds) {
      const pack = langPacks[packId];
      if (!pack) continue;
      for (const [wA, wB] of pack.pairs) {
        pool.push({
          key: `${lang}:${packId}:${wA}|${wB}`,
          wordA: wA,
          wordB: wB,
          packName: pack.name,
          packEmoji: pack.emoji,
        });
      }
    }
  }

  for (const cp of room.customPairs) {
    pool.push({
      key: `custom:${cp.id}`,
      wordA: cp.wordA,
      wordB: cp.wordB,
      packName: cp.theme ? `✨ ${cp.theme}` : '✨ Custom',
      packEmoji: '✨',
    });
  }

  if (pool.length === 0) {
    const firstPack = Object.values(langPacks)[0];
    pool = firstPack.pairs.map(([wA, wB]) => ({
      key: `${lang}:${firstPack.id}:${wA}|${wB}`,
      wordA: wA,
      wordB: wB,
      packName: firstPack.name,
      packEmoji: firstPack.emoji,
    }));
  }

  // Priority 1: Never used in this room AND never seen on any player's device
  let candidates = pool.filter(
    (item) => !room.usedPairKeys.has(item.key) && !room.deviceSeenOrder.has(item.key)
  );

  // Priority 2: Not used in this room -> pick from least-recently-seen 35%
  if (candidates.length === 0) {
    let notUsedThisRoom = pool.filter((item) => !room.usedPairKeys.has(item.key));
    if (notUsedThisRoom.length === 0) {
      room.usedPairKeys.clear();
      notUsedThisRoom = [...pool];
    }
    notUsedThisRoom.sort(
      (a, b) => (room.deviceSeenOrder.get(a.key) || 0) - (room.deviceSeenOrder.get(b.key) || 0)
    );
    const oldestCount = Math.max(1, Math.ceil(notUsedThisRoom.length * 0.35));
    candidates = notUsedThisRoom.slice(0, oldestCount);
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  room.usedPairKeys.add(chosen.key);
  room.deviceSeenOrder.set(chosen.key, Date.now());

  const flip = Math.random() < 0.5;
  return {
    pairKey: chosen.key,
    civilianWord: flip ? chosen.wordA : chosen.wordB,
    imposterWord: flip ? chosen.wordB : chosen.wordA,
    packName: chosen.packName,
    packEmoji: chosen.packEmoji,
  };
}

module.exports = {
  mergeDeviceSeenKeys,
  pickWordPair,
};
