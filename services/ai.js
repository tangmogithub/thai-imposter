/**
 * Multi-Language AI Engine for "ใครเนียน?" (Thai Imposter / Who is the Spy?)
 * Supports th, en, ja, ko, zh via OpenAI-compatible 9router endpoint + localized fallbacks.
 */

const BOT_PERSONAS = [
  { id: 'bot_pa_jaew', name: 'ป้าแจ๋ว AI', names: { en: 'Auntie Jaew AI', ja: 'ジェウおばちゃんAI', ko: '재우 이모 AI', zh: '阿嬌阿姨 AI' }, avatar: '👵', style: 'observant, friendly neighbor who analyzes clues carefully' },
  { id: 'bot_p_moo', name: 'พี่หมู AI', names: { en: 'Bro Moo AI', ja: 'ムー兄さんAI', ko: '무 형 AI', zh: '豬哥 AI' }, avatar: '🐷', style: 'playful teaser who jokes around and suspects everyone' },
  { id: 'bot_nong_jam', name: 'น้องเจม AI', names: { en: 'Jammy AI', ja: 'ジャムちゃんAI', ko: '잼민이 AI', zh: '小果醬 AI' }, avatar: '🦊', style: 'chill Gen-Z player using casual modern slang' },
  { id: 'bot_boss', name: 'บอส AI', names: { en: 'Boss AI', ja: 'ボスAI', ko: '보스 AI', zh: '老闆 AI' }, avatar: '🕶️', style: 'cool, calm, poker-faced strategist' },
  { id: 'bot_mint', name: 'น้องมิ้น AI', names: { en: 'Minty AI', ja: 'ミントAI', ko: '민트 AI', zh: '薄荷妹 AI' }, avatar: '🐰', style: 'cheerful chatterbox who compares clues to daily life' },
  { id: 'bot_p_win', name: 'พี่วินปากซอย AI', names: { en: 'Rider Win AI', ja: 'バイカー兄AI', ko: '라이더 윈 AI', zh: '外送哥 AI' }, avatar: '🏍️', style: 'street-smart local rider who knows every spot in town' },
  { id: 'bot_mae_mor', name: 'แม่หมอแก้ว AI', names: { en: 'Oracle Kaew AI', ja: '占い師ケオAI', ko: '타로 마스터 AI', zh: '占卜師 AI' }, avatar: '🔮', style: 'mystic fortune teller trusting intuition and vibes' },
  { id: 'bot_lung_chang', name: 'ลุงช้างพ่อครัว AI', names: { en: 'Chef Chang AI', ja: 'チャン料理長AI', ko: '창 셰프 AI', zh: '阿昌大廚 AI' }, avatar: '👨‍🍳', style: 'loud cheerful street-food chef' },
  { id: 'bot_je_nok', name: 'เจ๊นกสายฝอ AI', names: { en: 'Diva Nok AI', ja: 'ディーバノックAI', ko: '디바 녹 AI', zh: '時尚姐 AI' }, avatar: '💅', style: 'dramatic fashionista with sharp eyes for bluffers' },
  { id: 'bot_dr_nop', name: 'ดร.นพ AI', names: { en: 'Dr. Nop AI', ja: 'ノップ博士AI', ko: '놉 박사 AI', zh: '諾博士 AI' }, avatar: '🎓', style: 'logical professor who deduces step by step' },
  { id: 'bot_joe_indie', name: 'โจ้เด็กแนว AI', names: { en: 'Indie Joe AI', ja: 'インディージョーAI', ko: '인디 조 AI', zh: '文青喬 AI' }, avatar: '🎸', style: 'chill indie musician with quirky perspectives' },
  { id: 'bot_coach_bird', name: 'โค้ชเบิร์ด AI', names: { en: 'Coach Bird AI', ja: 'バードコーチAI', ko: '버드 코치 AI', zh: '鳥哥教練 AI' }, avatar: '🏋️', style: 'high-energy fitness coach' },
  { id: 'bot_meaw', name: 'น้องเหมียว AI', names: { en: 'Kitty Meow AI', ja: 'にゃんこAI', ko: '냐옹이 AI', zh: '小喵喵 AI' }, avatar: '🐱', style: 'cute playful cat-lover' },
  { id: 'bot_sarawat', name: 'สารวัตรเข้ม AI', names: { en: 'Inspector Khem AI', ja: 'ケム警部AI', ko: '켐 형사 AI', zh: '阿嚴警官 AI' }, avatar: '🕵️', style: 'strict detective interrogating suspects' },
  { id: 'bot_gamer_ton', name: 'เกมเมอร์ต้น AI', names: { en: 'Gamer Ton AI', ja: 'ゲーマートンAI', ko: '게이머 톤 AI', zh: '電競阿東 AI' }, avatar: '🎮', style: 'competitive gamer using gaming slang' },
  { id: 'bot_ta_somchai', name: 'ตาสมชาย AI', names: { en: 'Grandpa Somchai AI', ja: 'ソムチャイ爺AI', ko: '솜차이 할배 AI', zh: '老頑童 AI' }, avatar: '🌾', style: 'warm witty grandpa' },
  { id: 'bot_barista_pete', name: 'บาริสต้าพีท AI', names: { en: 'Barista Pete AI', ja: 'バリスタピートAI', ko: '바리스타 피트 AI', zh: '咖啡師彼特 AI' }, avatar: '☕', style: 'polite, calm café barista' },
  { id: 'bot_nong_fah', name: 'น้องฟ้าสายแดนซ์ AI', names: { en: 'Party Fah AI', ja: 'ダンサーファーAI', ko: '파티 파 AI', zh: '派對小花 AI' }, avatar: '💃', style: 'energetic party dancer' },
  { id: 'bot_p_golf', name: 'พี่กอล์ฟออฟฟิศ AI', names: { en: 'Office Golf AI', ja: '社畜ゴルフAI', ko: '직장인 골프 AI', zh: '上班族高爾夫 AI' }, avatar: '💼', style: 'relatable tired office worker with dry humor' },
  { id: 'bot_godzilla', name: 'ก๊อตซิลล่า AI', names: { en: 'Zilla AI', ja: 'ゴジラAI', ko: '질라 AI', zh: '哥吉拉 AI' }, avatar: '🦖', style: 'tiny-roar monster who speaks in short punchy lines' },
];

const LANG_META = {
  th: {
    label: 'Natural Casual Thai (ภาษาพูดวัยรุ่นไทย/มีแสลง)',
    slangGuide: 'Use authentic spoken Thai & modern Thai slang naturally (e.g. ชิลๆ, จึ้ง, ตัวมัม, ปั่น, ฟีลนี้, โป๊ะ), NEVER formal textbook Thai.',
    exampleClues: '"ฟีลตัวมัม", "กินตอนดึก", "สายปั่น", "ช็อตฟีลเลย"',
  },
  en: {
    label: 'Natural Gen-Z / Everyday Spoken English',
    slangGuide: 'Use natural casual English & modern slang (e.g. lowkey, vibe, sus, iconic, no cap, main character), NEVER stiff textbook English.',
    exampleClues: '"lowkey iconic", "pure chaos", "weekend vibe", "highkey addictive"',
  },
  ja: {
    label: 'Natural Casual Japanese (日本の若者言葉・タメ口)',
    slangGuide: 'Use natural spoken Japanese & modern slang (e.g. エモい, ガチ, それな, 沼る, 定番, バズ), NEVER stiff keigo.',
    exampleClues: '"エモすぎ", "ガチ定番", "沼るやつ", "深夜の誘惑"',
  },
  ko: {
    label: 'Natural Casual Korean (한국 MZ 반말/구어체 슬랭)',
    slangGuide: 'Use natural spoken Korean & MZ slang (e.g. 존맛, 갓생, 킹받네, 레전드, 국룰), NEVER stiff formal sentences.',
    exampleClues: '"완전 국룰", "MZ 취향", "야식 각", "텐션 미침"',
  },
  zh: {
    label: 'Natural Casual Traditional Chinese (台灣流行口語/網路梗)',
    slangGuide: 'Use natural Taiwanese/Chinese casual slang (e.g. 超香, 暈船, 社死, 必點, 很懂, 經典款), NEVER stiff written prose.',
    exampleClues: '"宵夜首選", "超經典款", "直接暈船", "排隊名店"',
  },
};

function getBotDisplayName(persona, lang = 'th') {
  if (lang === 'th' || !persona.names) return persona.name;
  return persona.names[lang] || persona.names.en || persona.name;
}

let aiHealthState = { healthy: null, lastError: null };
let runtimeEnv = null;

function setAiRuntimeEnv(env) {
  runtimeEnv = env || null;
}

function getConfig() {
  const e = runtimeEnv || (typeof process !== 'undefined' ? process.env : {}) || {};
  const apiKey = String(e.OPENAI_API_KEY || '').trim();
  const baseUrl = String(e.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  const model = String(e.OPENAI_MODEL || 'gpt-4o-mini').trim();
  return { apiKey, baseUrl, model, enabled: Boolean(apiKey) };
}

function isAiConfigured() {
  return getConfig().enabled;
}

function getAiStatus() {
  const cfg = getConfig();
  return {
    configured: cfg.enabled,
    model: cfg.enabled ? cfg.model : null,
    healthy: cfg.enabled ? aiHealthState.healthy : false,
    lastError: cfg.enabled ? aiHealthState.lastError : null,
  };
}

async function callLLM(messages, { temperature = 0.85, maxTokens = 220, timeoutMs = 14000 } = {}) {
  const cfg = getConfig();
  if (!cfg.enabled) return null;

  const endpoint = cfg.baseUrl.endsWith('/chat/completions')
    ? cfg.baseUrl
    : `${cfg.baseUrl}/chat/completions`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({ model: cfg.model, messages, temperature, max_tokens: maxTokens }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = (await res.text().catch(() => '')).slice(0, 180);
        console.warn(`[AI] Attempt ${attempt} failed (HTTP ${res.status}: ${errBody})`);
        aiHealthState = { healthy: false, lastError: `HTTP ${res.status}` };
        if (attempt === 1 && res.status >= 500) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        return null;
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      if (content) {
        aiHealthState = { healthy: true, lastError: null };
        return String(content).trim();
      }
      return null;
    } catch (err) {
      aiHealthState = { healthy: false, lastError: err.name === 'AbortError' ? 'Timeout' : err.message };
      if (attempt === 1) continue;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function sanitizeClue(raw, forbiddenWord) {
  let text = String(raw || '')
    .replace(/^["'«「『\-•\d.\s]+|["'»」』.!?]+$/g, '')
    .replace(/\r?\n/g, ' ')
    .trim();
  if (!text) return null;
  if (forbiddenWord && text.toLowerCase().includes(forbiddenWord.toLowerCase())) {
    const re = new RegExp(forbiddenWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    text = text.replace(re, '...').trim();
  }
  return text.slice(0, 42);
}

function parseJsonSafe(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    const match = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch (__) {
      return null;
    }
  }
}

// ==========================================
// Localized Smart Fallback Clues (2-4 words)
// ==========================================
const FALLBACK_CLUES = {
  th: {
    mrwhite: ['คุ้นๆ นะ', 'เจอบ่อยมาก', 'ฮิตตลอด', 'คลาสสิกเลย', 'คนชอบเยอะ'],
    imposter: ['ฟีลคล้ายๆ กัน', 'แล้วแต่คนชอบ', 'สไตล์เฉพาะตัว', 'มีลูกเล่นหน่อย', 'อีกแนวนึง'],
    civ: ['ใช้ทุกวัน', 'ขาดไม่ได้', 'เห็นบ่อยมาก', 'คุ้นมือดี', 'พกติดตัว', 'ของโปรดเลย'],
  },
  en: {
    mrwhite: ['very familiar', 'pretty classic', 'see it often', 'super popular', 'always around'],
    imposter: ['similar vibe', 'acquired taste', 'own twist', 'depends on mood', 'different style'],
    civ: ['daily staple', 'cant skip it', 'total classic', 'love this one', 'everywhere', 'easy favorite'],
  },
  ja: {
    mrwhite: ['よくある', '定番だね', '人気高い', '身近な感じ', 'みんな好き'],
    imposter: ['ちょっと別物', '好み分かれる', '独特な魅力', '似てるけど', '別のタイプ'],
    civ: ['毎日見る', '欠かせない', '鉄板だね', '最高に好き', 'よく使う', 'お気に入り'],
  },
  ko: {
    mrwhite: ['완전 익숙함', '자주 보임', '인기 많음', '국민템 느낌', '다들 알듯'],
    imposter: ['비슷한 느낌', '취향 갈림', '좀 색다름', '다른 스타일', '묘하게 다름'],
    civ: ['매일 봄', '필수템임', '근본 그잡채', '진짜 좋아함', '자주 씀', '최애임'],
  },
  zh: {
    mrwhite: ['很常見喔', '超經典', '大家常看', '滿有名的', '很熟悉'],
    imposter: ['風格不同', '看個人喜好', '有點差別', '另一種感覺', '滿特別的'],
    civ: ['每天都會', '不能沒有', '超喜歡', '到處都有', '必備款', '經典中的經典'],
  },
};

function pickSmartFallbackClue({ isMrWhite, isImposter, cluesSoFar, lang = 'th' }) {
  const bank = FALLBACK_CLUES[lang] || FALLBACK_CLUES.en;
  const used = new Set((cluesSoFar || []).map((c) => c.text));
  const pool = isMrWhite ? bank.mrwhite : isImposter ? bank.imposter : bank.civ;
  const avail = pool.filter((t) => !used.has(t));
  const list = avail.length > 0 ? avail : pool;
  return list[Math.floor(Math.random() * list.length)];
}

// ==========================================
// 1. AI Bot Clue Generation
// ==========================================
async function generateBotClue({ bot, word, isMrWhite, isImposter, packName, cluesSoFar, lang = 'th' }) {
  const meta = LANG_META[lang] || LANG_META.th;
  const prevCluesText = cluesSoFar.length
    ? cluesSoFar.map((c) => `- ${c.name}: "${c.text}"`).join('\n')
    : '(first speaker)';

  const systemPrompt = `You are a pro player in the social deduction word game "Who is the Spy / Undercover".
Character: ${bot.name} (${bot.style})
Output Language: MUST be strictly in ${meta.label}.
Cultural Tone: ${meta.slangGuide}

Pro Rules:
1. Give a VERY SHORT clue: 2–5 words only (e.g. ${meta.exampleClues}). NEVER write a full sentence.
2. Be subtle & clever — civilians should nod, but the Spy shouldn't easily guess the exact word.
3. NEVER say the secret word or repeat any previous clue.
4. Reply with ONLY the short clue phrase, no quotes or explanation.`;

  const userPrompt = isMrWhite
    ? `Pack: ${packName}\nYou are Mr. White (NO secret word!). Blend in based on previous clues:\n${prevCluesText}\nYour short 2-4 word clue in ${meta.label}:`
    : `Pack: ${packName}\nYour secret word: "${word}"\nPrevious clues:\n${prevCluesText}\nYour short 2-4 word clue in ${meta.label} (never include "${word}"):`;

  const llmReply = await callLLM(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.9, maxTokens: 36 }
  );

  const cleaned = sanitizeClue(llmReply, word);
  if (cleaned) return cleaned;
  return pickSmartFallbackClue({ isMrWhite, isImposter, cluesSoFar, lang });
}

// ==========================================
// 2. AI Bot Voting & Accusation
// ==========================================
async function generateBotVote({ bot, word, isMrWhite, alivePlayers, cluesSoFar, lang = 'th' }) {
  const candidates = alivePlayers.filter((p) => p.id !== bot.id);
  if (candidates.length === 0) return null;

  const meta = LANG_META[lang] || LANG_META.th;
  const candidateNames = candidates.map((c) => c.name).join(', ');
  const cluesText = cluesSoFar.length
    ? cluesSoFar.map((c) => `- ${c.name}: "${c.text}"`).join('\n')
    : '(no clues yet)';

  const systemPrompt = `You are ${bot.name} (${bot.style}) playing Undercover / Word Imposter.
Analyze all clues vs your word and pick the 1 most suspicious player (cannot vote for yourself).
Reply ONLY with JSON: {"targetName": "exact name from list", "reason": "short funny accusation in ${meta.label}, max 12 words"}`;

  const userPrompt = `${isMrWhite ? 'You are Mr. White (no word).' : `Your word: "${word}"`}
Candidates: ${candidateNames}
Clues:\n${cluesText}\nJSON:`;

  const llmReply = await callLLM(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.65, maxTokens: 120 }
  );

  const parsed = parseJsonSafe(llmReply);
  if (parsed && parsed.targetName) {
    const found = candidates.find(
      (c) =>
        c.name.toLowerCase() === String(parsed.targetName).trim().toLowerCase() ||
        c.name.includes(String(parsed.targetName).trim())
    );
    if (found) {
      return {
        targetId: found.id,
        reason: String(parsed.reason || `Voting ${found.name}!`).slice(0, 90),
      };
    }
  }

  let pick = null;
  if (bot.role === 'civilian') {
    const realBad = candidates.filter((c) => c.role === 'imposter' || c.role === 'mrwhite');
    if (realBad.length > 0 && Math.random() < 0.7) pick = realBad[Math.floor(Math.random() * realBad.length)];
  } else {
    const civs = candidates.filter((c) => c.role === 'civilian');
    if (civs.length > 0) pick = civs[Math.floor(Math.random() * civs.length)];
  }
  if (!pick) pick = candidates[Math.floor(Math.random() * candidates.length)];

  const fallbackReasons = {
    th: `ดูทรงแล้ว ${pick.name} ใบ้แปลกๆ นะ ขอจิ้มคนนี้เลย!`,
    en: `${pick.name}'s clue feels super sus!`,
    ja: `${pick.name}のヒントが怪しすぎる！`,
    ko: `${pick.name} 힌트가 너무 수상한데?!`,
    zh: `${pick.name} 的提示太可疑了吧！`,
  };
  return { targetId: pick.id, reason: fallbackReasons[lang] || fallbackReasons.en };
}

// ==========================================
// 3. AI Mr. White Last-Chance Guess
// ==========================================
async function generateMrWhiteGuess({ packName, cluesSoFar, lang = 'th' }) {
  const meta = LANG_META[lang] || LANG_META.th;
  const cluesText = cluesSoFar.map((c) => `- ${c.name}: "${c.text}"`).join('\n');
  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content: `You are Mr. White caught in Undercover. Guess the Civilians' exact word in ${meta.label}. Reply ONLY with the single noun/phrase, nothing else.`,
      },
      { role: 'user', content: `Pack: ${packName}\nClues:\n${cluesText}\nYour guess:` },
    ],
    { temperature: 0.4, maxTokens: 30 }
  );

  if (llmReply) return llmReply.replace(/^["'«「『]+|["'»」』.!?]+$/g, '').trim().slice(0, 40);
  return lang === 'th' ? 'ขนมจีน' : lang === 'ja' ? 'ラーメン' : lang === 'ko' ? '김치찌개' : lang === 'zh' ? '火鍋' : 'Pizza';
}

// ==========================================
// 4. AI Theme Word Pair Generator
// ==========================================
async function generateThemeWordPairs({ theme, count = 5, lang = 'th' }) {
  const cleanTheme = String(theme || '').trim().slice(0, 60);
  if (!cleanTheme) return { error: 'Please enter a theme!' };
  const meta = LANG_META[lang] || LANG_META.th;

  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content: `You design word pairs for the party game "Undercover / Who is the Spy" in ${meta.label}.
Create ${count} culturally natural, modern, witty word pairs (slang & pop culture welcome!) for the given theme.
Reply ONLY with a JSON Array: [{"wordA":"...","wordB":"..."}]`,
      },
      { role: 'user', content: `Theme: "${cleanTheme}" (Language: ${meta.label})` },
    ],
    { temperature: 0.9, maxTokens: 350, timeoutMs: 15000 }
  );

  const parsed = parseJsonSafe(llmReply);
  if (Array.isArray(parsed)) {
    const valid = parsed
      .map((item) => ({
        wordA: String(item.wordA || item[0] || '').trim().slice(0, 40),
        wordB: String(item.wordB || item[1] || '').trim().slice(0, 40),
      }))
      .filter((p) => p.wordA && p.wordB && p.wordA.toLowerCase() !== p.wordB.toLowerCase());
    if (valid.length > 0) return { pairs: valid, source: 'llm' };
  }

  return {
    error: isAiConfigured()
      ? `AI error (${aiHealthState.lastError || 'failed'})`
      : 'OPENAI_API_KEY not configured on server',
  };
}

// ==========================================
// 5. AI Game Master (GM) Commentary
// ==========================================
async function generateGmCommentary({ eventType, context, lang = 'th' }) {
  const meta = LANG_META[lang] || LANG_META.th;
  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content: `You are a lively TV game show host (GM) for "Who is the Spy?". Speak in ${meta.label}, max 16 words, funny & energetic with 1-2 emojis.`,
      },
      { role: 'user', content: `Event: ${eventType}\nData: ${JSON.stringify(context)}\nOne-liner:` },
    ],
    { temperature: 0.95, maxTokens: 90, timeoutMs: 8000 }
  );
  if (llmReply) return llmReply.replace(/^["']+|["']+$/g, '').trim().slice(0, 140);

  const fb = {
    th: {
      tie: '⚖️ เสียงแตกสุดๆ คะแนนเสมอกัน! ไปปั่นกันต่ออีกรอบเลยจ้า!',
      eliminated_civilian: `😱 โอ๊ยยย! คัดชาวบ้าน "${context.name}" ออกซะงั้น สายลับยิ้มกริ่มแล้ว!`,
      eliminated_imposter: `🔥 จับโป๊ะแตก! "${context.name}" คือ Imposter ตัวจริง!`,
      eliminated_mrwhite: `🚨 เจอตัว Mr. White "${context.name}" แล้ว! ลุ้นเดาคำลับ!`,
      gameover: `🎉 จบเกม! ${context.winnerTitle}`,
    },
    en: {
      tie: '⚖️ Split vote! Tie game — let’s go one more clue round!',
      eliminated_civilian: `😱 Oops! "${context.name}" was an innocent Civilian!`,
      eliminated_imposter: `🔥 BUSTED! "${context.name}" was the Imposter!`,
      eliminated_mrwhite: `🚨 Caught Mr. White "${context.name}"! Final guess time!`,
      gameover: `🎉 Game Over! ${context.winnerTitle}`,
    },
    ja: {
      tie: '⚖️ 票が割れた！もう一周ヒントタイム！',
      eliminated_civilian: `😱 あらら！"${context.name}" は市民でした！`,
      eliminated_imposter: `🔥 確保！"${context.name}" がウルフでした！`,
      eliminated_mrwhite: `🚨 Mr. White "${context.name}" を発見！逆転チャンス！`,
      gameover: `🎉 ゲーム終了！${context.winnerTitle}`,
    },
    ko: {
      tie: '⚖️ 동점! 한 바퀴 더 힌트 가봅시다!',
      eliminated_civilian: `😱 앗! "${context.name}" 님은 선량한 시민이었어요!`,
      eliminated_imposter: `🔥 검거 완료! "${context.name}" 님이 라이어였네요!`,
      eliminated_mrwhite: `🚨 Mr. White "${context.name}" 검거! 마지막 역전 기회!`,
      gameover: `🎉 게임 종료! ${context.winnerTitle}`,
    },
    zh: {
      tie: '⚖️ 平票啦！再來一輪提示大戰！',
      eliminated_civilian: `😱 慘了！"${context.name}" 是無辜平民！`,
      eliminated_imposter: `🔥 抓到了！"${context.name}" 就是臥底！`,
      eliminated_mrwhite: `🚨 抓到白板 "${context.name}"！最後猜詞逆轉機會！`,
      gameover: `🎉 遊戲結束！${context.winnerTitle}`,
    },
  };
  const map = fb[lang] || fb.en;
  return map[eventType] || map.gameover;
}

// ==========================================
// 6. Interactive AI Bot Chat Banter
// ==========================================
async function generateBotChatReply({ bot, senderName, userMessage, word, isMrWhite, isImposter, recentChat, lang = 'th' }) {
  const meta = LANG_META[lang] || LANG_META.th;
  const historyText = (recentChat || []).slice(-6).map((m) => `- ${m.name}: ${m.text}`).join('\n');

  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content: `You are ${bot.name} (${bot.style}) in a party word game. Reply playfully in ${meta.label} (${meta.slangGuide}) in max 15 words. NEVER reveal your secret word or role.`,
      },
      {
        role: 'user',
        content: `${isMrWhite ? 'Role: Mr.White' : `Word: "${word}" (${isImposter ? 'Imposter' : 'Civilian'})`}\nChat:\n${historyText}\n${senderName}: "${userMessage}"\nReply:`,
      },
    ],
    { temperature: 0.95, maxTokens: 70, timeoutMs: 10000 }
  );

  if (llmReply) {
    let text = llmReply.replace(/^["'«「『]+|["'»」』]+$/g, '').trim();
    if (word && text.toLowerCase().includes(word.toLowerCase())) {
      const re = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      text = text.replace(re, '...').trim();
    }
    if (text) return text.slice(0, 100);
  }

  const fb = {
    th: `ใจเย็นๆ ${senderName}! เค้าบริสุทธิ์นะ ระวังคนเงียบๆ ไว้ดีกว่า!`,
    en: `Hey ${senderName}, I'm totally innocent! Watch the quiet ones!`,
    ja: `${senderName}、私はシロだよ！静かな人が怪しいかも？`,
    ko: `${senderName}님, 저 진짜 시민이에요! 조용한 사람 의심해보세요!`,
    zh: `${senderName} 別冤枉我啊！安靜的人比較可疑吧！`,
  };
  return fb[lang] || fb.en;
}

// ==========================================
// 7. Private AI Hint Helper
// ==========================================
async function generatePrivateHint({ word, packName, cluesSoFar, lang = 'th' }) {
  const meta = LANG_META[lang] || LANG_META.th;
  const prevClues = (cluesSoFar || []).map((c) => c.text).join(', ') || '(none)';
  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content: `You are a game coach. Suggest ONE short 2-4 word clue in ${meta.label} for the secret word without saying it directly. Reply ONLY with the short phrase.`,
      },
      { role: 'user', content: `Pack: ${packName}\nWord: "${word}"\nUsed clues: ${prevClues}\nShort clue:` },
    ],
    { temperature: 0.9, maxTokens: 32, timeoutMs: 9000 }
  );

  const cleaned = sanitizeClue(llmReply, word);
  if (cleaned) return cleaned;
  return pickSmartFallbackClue({ isMrWhite: false, isImposter: false, cluesSoFar, lang });
}

module.exports = {
  BOT_PERSONAS,
  getBotDisplayName,
  setAiRuntimeEnv,
  isAiConfigured,
  getAiStatus,
  generateBotClue,
  generateBotVote,
  generateMrWhiteGuess,
  generateThemeWordPairs,
  generateGmCommentary,
  generateBotChatReply,
  generatePrivateHint,
};
