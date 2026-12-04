/**
 * AI Engine for "ใครเนียน?" (Thai Imposter)
 * Supports any OpenAI-compatible endpoint (including 9router via OPENAI_BASE_URL / OPENAI_API_KEY / OPENAI_MODEL)
 * with a smart word-aware Thai fallback engine when the LLM is unavailable (e.g., 503 / no key).
 */

const BOT_PERSONAS = [
  {
    id: 'bot_pa_jaew',
    name: 'ป้าแจ๋ว AI',
    avatar: '👵',
    style: 'ป้าข้างบ้านช่างสังเกต พูดจาเป็นกันเอง ชอบจับผิดและวิเคราะห์ละเอียด ลงท้ายด้วยคำว่า "จ้า" หรือ "นะลูก"',
  },
  {
    id: 'bot_p_moo',
    name: 'พี่หมู AI',
    avatar: '🐷',
    style: 'รุ่นพี่สายปั่น ขี้เล่น กวนๆ ชอบแกล้งสงสัยคนอื่น พูดสั้นๆ กระชับ ใช้คำว่า "ครับ" หรือ "ว่ะ"',
  },
  {
    id: 'bot_nong_jam',
    name: 'น้องเจม AI',
    avatar: '🦊',
    style: 'วัยรุ่นสายชิล พูดจาน่ารัก ทันสมัย ใช้ภาษาพูดคนไทยรุ่นใหม่ ไม่เป็นทางการ',
  },
  {
    id: 'bot_boss',
    name: 'บอส AI',
    avatar: '🕶️',
    style: 'สายนิ่งสุขุม พูดน้อยแต่คม ใบ้แบบมีชั้นเชิง ชอบเก็บอาการ',
  },
  {
    id: 'bot_mint',
    name: 'น้องมิ้น AI',
    avatar: '🐰',
    style: 'สายเมาท์มอย อารมณ์ดี ชอบเปรียบเทียบกับชีวิตประจำวันในไทย',
  },
  {
    id: 'bot_p_win',
    name: 'พี่วินปากซอย AI',
    avatar: '🏍️',
    style: 'พี่วินมอไซค์รู้ทุกเรื่องในซอย พูดไว ตรงไปตรงมา กันเอง ใช้คำว่า "พี่น้อง" หรือ "จัดไป"',
  },
  {
    id: 'bot_mae_mor',
    name: 'แม่หมอแก้ว AI',
    avatar: '🔮',
    style: 'หมอดูสายมู ชอบทักดวง จับพิรุธด้วยเซนส์ ใช้คำว่า "ไพ่ฟ้อง" หรือ "ดวงมันบอก"',
  },
  {
    id: 'bot_lung_chang',
    name: 'ลุงช้างพ่อครัว AI',
    avatar: '👨‍🍳',
    style: 'พ่อครัวร้านตามสั่งอารมณ์ดี เสียงดังฟังชัด ชอบเปรียบเทียบทุกอย่างกับเรื่องของกิน',
  },
  {
    id: 'bot_je_nok',
    name: 'เจ๊นกสายฝอ AI',
    avatar: '💅',
    style: 'เจ๊สายแฟชั่นจริตเริ่ด พูดไทยปนอังกฤษนิดๆ ใช้คำว่า "ซิส" "ปังมาก" หรือ "โป๊ะนะ"',
  },
  {
    id: 'bot_dr_nop',
    name: 'ดร.นพ AI',
    avatar: '🎓',
    style: 'นักวิชาการสายวิเคราะห์จริงจัง ใช้เหตุผลและตรรกะเป๊ะๆ พูดจาสุภาพ',
  },
  {
    id: 'bot_joe_indie',
    name: 'โจ้เด็กแนว AI',
    avatar: '🎸',
    style: 'หนุ่มอินดี้สายดนตรี ชิลๆ ติสท์นิดๆ พูดน้อยแต่มุมมองแปลกใหม่',
  },
  {
    id: 'bot_coach_bird',
    name: 'โค้ชเบิร์ด AI',
    avatar: '🏋️',
    style: 'เทรนเนอร์ฟิตเนสพลังล้น ชอบปลุกใจ คึกคัก ใช้คำว่า "ลุยเลย" หรือ "ฟิตจัด"',
  },
  {
    id: 'bot_meaw',
    name: 'น้องเหมียว AI',
    avatar: '🐱',
    style: 'สายมุ้งมิ้ง ขี้อ้อน อารมณ์ดี ชอบลงท้ายด้วยคำว่า "งับ" หรือ "เมี๊ยว"',
  },
  {
    id: 'bot_sarawat',
    name: 'สารวัตรเข้ม AI',
    avatar: '🕵️',
    style: 'ตำรวจสายสืบจริงจัง ชอบสอบสวนหาหลักฐาน จับพิรุธเก่ง พูดจาเด็ดขาด',
  },
  {
    id: 'bot_gamer_ton',
    name: 'เกมเมอร์ต้น AI',
    avatar: '🎮',
    style: 'เด็กติดเกมสายฮา ชอบใช้ศัพท์เกมเมอร์ เช่น "ตึงจัด" "แครี่" หรือ "เนียนเกิ๊น"',
  },
  {
    id: 'bot_ta_somchai',
    name: 'ตาสมชาย AI',
    avatar: '🌾',
    style: 'คุณตาใจดีอารมณ์ขัน พูดจาอบอุ่นแบบผู้ใหญ่ ชอบแซวหลานๆ',
  },
  {
    id: 'bot_barista_pete',
    name: 'บาริสต้าพีท AI',
    avatar: '☕',
    style: 'หนุ่มคาเฟ่สายละมุน สุภาพ พูดเพราะ ใจเย็น ค่อยๆ วิเคราะห์',
  },
  {
    id: 'bot_nong_fah',
    name: 'น้องฟ้าสายแดนซ์ AI',
    avatar: '💃',
    style: 'สาวสายปาร์ตี้ร่าเริง พลังงานเต็มร้อย ชอบหัวเราะและชวนคุยสนุกๆ',
  },
  {
    id: 'bot_p_golf',
    name: 'พี่กอล์ฟออฟฟิศ AI',
    avatar: '💼',
    style: 'มนุษย์เงินเดือนสายเหนื่อยแต่อารมณ์ขัน ชอบโยงเข้าเรื่องงาน เรื่องประชุม หรือวันจันทร์',
  },
  {
    id: 'bot_godzilla',
    name: 'ก๊อตซิลล่า AI',
    avatar: '🦖',
    style: 'สายโหดแต่ตลก พูดสั้นๆ ทรงพลัง ชอบขู่แบบน่ารักๆ',
  },
];

let aiHealthState = {
  healthy: null, // null = not tested yet, true = ok, false = failed
  lastError: null,
};

function getConfig() {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  const model = (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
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

  // Try up to 2 attempts (quick retry on transient 503/timeout)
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
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature,
          max_tokens: maxTokens,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = (await res.text().catch(() => '')).slice(0, 180);
        const msg = `HTTP ${res.status}${errBody ? `: ${errBody}` : ''}`;
        console.warn(`[AI] Attempt ${attempt} failed (${msg}) from ${endpoint} [model=${cfg.model}]`);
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
      console.warn(`[AI] Attempt ${attempt} error:`, err.message);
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
    text = text.replace(re, 'อันนี้').trim();
  }
  // Keep clues short & punchy (max ~36 chars)
  return text.slice(0, 36);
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
// Smart Thai Fallback Clues (Short 2-4 Word Pro Style)
// ==========================================
function pickSmartFallbackClue({ isMrWhite, isImposter, packName, cluesSoFar }) {
  const used = new Set((cluesSoFar || []).map((c) => c.text));
  const pickUnused = (arr) => {
    const avail = arr.filter((t) => !used.has(t));
    const pool = avail.length > 0 ? avail : arr;
    return pool[Math.floor(Math.random() * pool.length)];
  };

  if (isMrWhite) {
    return pickUnused(['คุ้นๆ นะ', 'เจอบ่อยมาก', 'ฮิตตลอด', 'คลาสสิกเลย', 'คนชอบเยอะ']);
  }

  const pack = String(packName || '');

  if (isImposter) {
    return pickUnused(['ฟีลคล้ายๆ กัน', 'แล้วแต่คนชอบ', 'สไตล์เฉพาะตัว', 'มีลูกเล่นหน่อย', 'อีกแนวนึง']);
  }

  if (pack.includes('อาหาร') || pack.includes('สตรีทฟู้ด')) {
    return pickUnused(['กินร้อนๆ', 'กลิ่นหอมมาก', 'สั่งบ่อย', 'อิ่มจุก', 'เจ้าเด็ด', 'แซ่บเลย']);
  }
  if (pack.includes('เครื่องดื่ม') || pack.includes('คาเฟ่')) {
    return pickUnused(['กินเย็นๆ', 'หวานมัน', 'สั่งหวานน้อย', 'ตาสว่าง', 'แก้วใหญ่', 'สดชื่น']);
  }
  if (pack.includes('สถานที่') || pack.includes('ที่เที่ยว')) {
    return pickUnused(['คนแน่นมาก', 'ถ่ายรูปสวย', 'ไปวันหยุด', 'เดินเพลิน', 'รถติดหน่อย', 'ของเยอะ']);
  }

  return pickUnused(['ใช้ทุกวัน', 'ขาดไม่ได้', 'เห็นบ่อยมาก', 'คุ้นมือดี', 'พกติดตัว', 'ต้องมี']);
}

// ==========================================
// 1. AI Bot Clue Generation (Pro Short Clues)
// ==========================================
async function generateBotClue({ bot, word, isMrWhite, isImposter, packName, cluesSoFar }) {
  const prevCluesText = cluesSoFar.length
    ? cluesSoFar.map((c) => `- ${c.name}: "${c.text}"`).join('\n')
    : '(ยังไม่มีใครใบ้ คุณเป็นคนแรก)';

  const systemPrompt = `คุณคือผู้เล่นระดับเซียนในเกม "ใครเนียน?" (Undercover / Word Imposter)
ชื่อ: ${bot.name} (${bot.style})

กฎเหล็กการใบ้แบบมือโปร:
1. ใบ้ **สั้นมากๆ แค่ 2–5 คำ (1 วลีสั้นๆ)** เท่านั้น! ห้ามแต่งเป็นประโยคยาวเด็ดขาด (ตัวอย่างที่ดี: "สีส้ม", "กินร้อนๆ", "ต้องเป่า", "คนแน่น", "กลิ่นแรง", "ใช้ตอนเช้า")
2. ห้ามใบ้ตรงตัวหรือเฉลยง่ายเกินไป! ต้องใบ้อ้อมๆ แบบมีชั้นเชิง ให้คนคำเดียวกันพยักหน้าเข้าใจ แต่สายลับเดาคำไม่ออก
3. ห้ามพูดคำลับหรือส่วนหนึ่งของคำลับ และห้ามใบ้ซ้ำกับที่เพื่อนพูดไปแล้ว
4. ตอบกลับมาเฉพาะวลีคำใบ้สั้นๆ เท่านั้น ไม่ต้องมีคำอธิบายหรือเครื่องหมายคำพูด`;

  const userPrompt = isMrWhite
    ? `หมวด: ${packName}
คุณคือ Mr. White (ไม่มีคำลับ) อ่านคำใบ้เพื่อนแล้วใบ้สั้นๆ 2–4 คำให้เนียนตามน้ำ:
${prevCluesText}
คำใบ้สั้นๆ ของคุณ:`
    : isImposter
    ? `หมวด: ${packName}
คำลับของคุณ: "${word}"
(หมายเหตุ: ถ้าสังเกตว่าคำใบ้เพื่อนต่างจากคำคุณ ให้ใบ้สั้นๆ 2–4 คำแบบก้ำกึ่งให้เนียนกลมกลืนที่สุด!)
คำใบ้ที่เพื่อนพูดไปแล้ว:
${prevCluesText}
คำใบ้สั้นๆ ของคุณ (ห้ามมีคำว่า "${word}"):`
    : `หมวด: ${packName}
คำลับของคุณ: "${word}"
ใบ้สั้นๆ 2–4 คำแบบอ้อมๆ ไม่ให้สายลับเดาออกง่าย:
คำใบ้ที่เพื่อนพูดไปแล้ว:
${prevCluesText}
คำใบ้สั้นๆ ของคุณ (ห้ามมีคำว่า "${word}"):`;

  const llmReply = await callLLM(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.9, maxTokens: 32 }
  );

  const cleaned = sanitizeClue(llmReply, word);
  if (cleaned) return cleaned;

  return pickSmartFallbackClue({ isMrWhite, isImposter, packName, cluesSoFar });
}

// ==========================================
// 2. AI Bot Voting & Accusation
// ==========================================
async function generateBotVote({ bot, word, isMrWhite, alivePlayers, cluesSoFar }) {
  const candidates = alivePlayers.filter((p) => p.id !== bot.id);
  if (candidates.length === 0) return null;

  const candidateNames = candidates.map((c) => c.name).join(', ');
  const cluesText = cluesSoFar.length
    ? cluesSoFar.map((c) => `- ${c.name}: "${c.text}"`).join('\n')
    : '(ยังไม่มีคำใบ้)';

  const systemPrompt = `คุณคือ ${bot.name} (${bot.style}) กำลังเล่นเกมจับสายลับ "ใครเนียน?"
วิเคราะห์คำใบ้ของทุกคนเทียบกับคำลับของคุณ แล้วเลือกโหวต 1 คนที่น่าสงสัยที่สุด (ห้ามโหวตตัวเอง)
ตอบเป็น JSON เท่านั้น รูปแบบ: {"targetName": "ชื่อผู้เล่นจากรายชื่อ", "reason": "ประโยคสั้นๆ ภาษาไทยแนวแซว/จับผิด ไม่เกิน 14 คำ"}`;

  const userPrompt = `${
    isMrWhite
      ? 'คุณคือ Mr. White (ไม่มีคำลับ) ต้องแกล้งโหวตคนอื่นให้ดูเนียน'
      : `คำลับของคุณคือ "${word}"`
  }
รายชื่อคนที่โหวตได้: ${candidateNames}
คำใบ้ทั้งหมดในรอบนี้:
${cluesText}

เลือกโหวต 1 คนและให้เหตุผลเป็น JSON:`;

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
        reason: String(parsed.reason || `ขอโหวต ${found.name} น่าสงสัยสุด!`).slice(0, 90),
      };
    }
  }

  // Smart realistic fallback voting (prevents constant 1-1-1-1 random ties!)
  let pick = null;
  if (bot.role === 'civilian') {
    const realBadGuys = candidates.filter((c) => c.role === 'imposter' || c.role === 'mrwhite');
    // Civilian bots have realistic ~70% deduction accuracy toward actual bad guys
    if (realBadGuys.length > 0 && Math.random() < 0.7) {
      pick = realBadGuys[Math.floor(Math.random() * realBadGuys.length)];
    }
  } else {
    // Imposter / Mr. White bots try to frame a Civilian!
    const civilians = candidates.filter((c) => c.role === 'civilian');
    if (civilians.length > 0) {
      pick = civilians[Math.floor(Math.random() * civilians.length)];
    }
  }
  if (!pick) {
    pick = candidates[Math.floor(Math.random() * candidates.length)];
  }

  const reasons = [
    `ดูทรงแล้ว ${pick.name} ใบ้แปลกๆ นะ ขอจิ้มคนนี้เลย!`,
    `เซนส์มันบอกว่า ${pick.name} เนียนอยู่แน่นอน`,
    `${pick.name} พูดไม่ค่อยตรงกับคำของเราอะ น่าสงสัยสุด!`,
    `ขอโหวต ${pick.name} ไว้ก่อน ฟังแล้วทะแม่งๆ!`,
  ];
  return {
    targetId: pick.id,
    reason: reasons[Math.floor(Math.random() * reasons.length)],
  };
}

// ==========================================
// 3. AI Mr. White Last-Chance Guess
// ==========================================
async function generateMrWhiteGuess({ bot, packName, cluesSoFar }) {
  const cluesText = cluesSoFar.map((c) => `- ${c.name}: "${c.text}"`).join('\n');
  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content:
          'คุณคือ Mr. White ที่เพิ่งถูกจับได้ในเกมทายคำภาษาไทย อ่านคำใบ้ทั้งหมดแล้วเดาคำลับของชาวบ้าน ตอบกลับมาเฉพาะ "คำนามภาษาไทย 1 คำ/วลีสั้นๆ" เท่านั้น ห้ามอธิบายเพิ่ม',
      },
      {
        role: 'user',
        content: `หมวด: ${packName}\nคำใบ้ทั้งหมด:\n${cluesText}\n\nคำลับของชาวบ้านน่าจะเป็นคำว่า:`,
      },
    ],
    { temperature: 0.4, maxTokens: 30 }
  );

  if (llmReply) {
    return llmReply.replace(/^["'«「『]+|["'»」』.!?]+$/g, '').trim().slice(0, 40);
  }
  return 'ขนมจีน';
}

// ==========================================
// 4. AI Theme Word Pair Generator
// ==========================================
async function generateThemeWordPairs({ theme, count = 5 }) {
  const cleanTheme = String(theme || '').trim().slice(0, 60);
  if (!cleanTheme) return { error: 'กรุณาใส่ธีมคำศัพท์ที่ต้องการครับ' };

  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content: `คุณคือนักออกแบบเกมปาร์ตี้ภาษาไทย "ใครเนียน?" (Undercover)
หน้าที่ของคุณคือสร้างคู่คำภาษาไทยที่ใกล้เคียงกัน ชวนสับสน และสนุกเมื่อคนไทยเล่นด้วยกัน (ตัวอย่างคู่คำที่ดี: ["ขนมจีน","น้ำเงี้ยว"], ["หมูกระทะ","จิ้มจุ่ม"], ["วินมอไซค์","ตุ๊กตุ๊ก"])
ตอบเป็น JSON Array เท่านั้น รูปแบบ: [{"wordA":"คำ1","wordB":"คำ2"}, ...] ห้ามมีข้อความอื่นนอก JSON`,
      },
      {
        role: 'user',
        content: `สร้างคู่คำศัพท์ภาษาไทยจำนวน ${count} คู่ สำหรับธีม: "${cleanTheme}" (ต้องเป็นคำที่คนไทยรู้จักดี ใกล้เคียงกันแต่ต่างกันชัดเจน)`,
      },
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
    if (valid.length > 0) {
      return { pairs: valid, source: 'llm' };
    }
  }

  return {
    error: isAiConfigured()
      ? `9router ตอบกลับไม่สำเร็จ (${aiHealthState.lastError || 'error'}) — ลองเช็กชื่อ OPENAI_MODEL หรือสถานะ 9router ครับ`
      : 'ยังไม่ได้ตั้งค่า OPENAI_API_KEY (9router) ใน Railway ครับ',
  };
}

// ==========================================
// 5. AI Game Master (GM) Commentary
// ==========================================
async function generateGmCommentary({ eventType, context }) {
  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content:
          'คุณคือพิธีกร (GM) เกมปาร์ตี้ "ใครเนียน?" สไตล์อารมณ์ดี ตลก ขี้แซว แบบรายการเกมโชว์ไทย พูดสั้นๆ 1 ประโยค (ไม่เกิน 18 คำ) มีอีโมจิ 1-2 ตัว',
      },
      {
        role: 'user',
        content: `เหตุการณ์: ${eventType}\nข้อมูล: ${JSON.stringify(context)}\nพากย์สั้นๆ 1 ประโยค:`,
      },
    ],
    { temperature: 0.95, maxTokens: 90, timeoutMs: 8000 }
  );

  if (llmReply) return llmReply.replace(/^["']+|["']+$/g, '').trim().slice(0, 140);

  if (eventType === 'tie') return '⚖️ เสียงแตกสุดๆ คะแนนเสมอกัน! ไปปั่นกันต่ออีกรอบเลยจ้า!';
  if (eventType === 'eliminated_civilian') {
    return `😱 โอ๊ยยย! โหวตพลาดไปคัดชาวบ้าน "${context.name}" ออกซะงั้น สายลับยิ้มกริ่มแล้ว!`;
  }
  if (eventType === 'eliminated_imposter') {
    return `🔥 จับโป๊ะแตก! "${context.name}" คือ Imposter ตัวจริง โดนเด้งออกจากวงเรียบร้อย!`;
  }
  if (eventType === 'eliminated_mrwhite') {
    return `🚨 เจอตัว Mr. White "${context.name}" แล้ว! มาลุ้นกันว่าจะเดาคำลับพลิกชนะได้ไหม!`;
  }
  if (eventType === 'gameover') {
    return `🎉 จบเกมอย่างสวยงาม! ${context.winnerTitle} รอบหน้าใครจะเนียนกว่ากันมาลุยต่อ!`;
  }
  return '🎙️ เกมเริ่มเดือดแล้ว ใบ้กันให้เนียนๆ นะทุกคน!';
}

// ==========================================
// 6. Interactive AI Bot Chat Banter
// ==========================================
async function generateBotChatReply({ bot, senderName, userMessage, word, isMrWhite, isImposter, recentChat }) {
  const historyText = (recentChat || [])
    .slice(-6)
    .map((m) => `- ${m.name}: ${m.text}`)
    .join('\n');

  const systemPrompt = `คุณคือผู้เล่นบอทในเกมปาร์ตี้ภาษาไทย "ใครเนียน?"
ชื่อ: ${bot.name}
บุคลิก: ${bot.style}

กติกาการคุยแชทโต้ตอบ:
1. ตอบกลับข้อความของเพื่อนแบบขี้เล่น สนุกสนาน เป็นธรรมชาติ สั้นๆ 1 ประโยค (ไม่เกิน 16 คำ)
2. ห้ามหลุดพูดคำลับของตัวเองตรงๆ เด็ดขาด และห้ามเฉลยบทบาทตัวเอง (ถ้าเป็น Imposter/Mr.White ต้องแกล้งเนียนแก้ตัว!)
3. ตอบเฉพาะข้อความที่จะส่งแชท ไม่ต้องมีชื่อนำหน้าหรือเครื่องหมายคำพูด`;

  const roleInfo = isMrWhite
    ? 'คุณคือ Mr. White (ไม่มีคำลับ) ต้องแกล้งเนียน'
    : isImposter
    ? `คำลับของคุณคือ "${word}" (คุณคือ Imposter ต้องเนียนแก้ตัว)`
    : `คำลับของคุณคือ "${word}" (คุณคือชาวบ้าน)`;

  const userPrompt = `${roleInfo}
แชทล่าสุด:
${historyText}

${senderName} เพิ่งพิมพ์ว่า: "${userMessage}"
ตอบโต้สั้นๆ แบบสนุกๆ 1 ประโยค:`;

  const llmReply = await callLLM(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.95, maxTokens: 70, timeoutMs: 10000 }
  );

  if (llmReply) {
    let text = llmReply.replace(/^["'«「『]+|["'»」』]+$/g, '').trim();
    if (word && text.toLowerCase().includes(word.toLowerCase())) {
      const re = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      text = text.replace(re, 'คำนั้น').trim();
    }
    if (text) return text.slice(0, 100);
  }

  // Witty Thai banter fallback when LLM is unavailable
  const msg = String(userMessage || '');
  if (msg.includes('กำกวม') || msg.includes('งง') || msg.includes('อะไร') || msg.includes('พิรุธ') || msg.includes('สายลับ')) {
    const defensive = [
      `เฮ้ย ${senderName}! ใบ้ชัดกว่านี้สายลับก็รู้หมดสิ รอดูคนอื่นก่อน!`,
      `อย่ารีบโยนความผิดสิ ${senderName} เค้าบริสุทธิ์นะ!`,
      `อุ๊ย ใบ้มีชั้นเชิงเฉยๆ จ้า ${senderName} นั่นแหละน่าสงสัยกว่าอีก!`,
      `ใจเย็นๆ นะ ${senderName} เดี๋ยวรอบหน้าใบ้ให้คมกว่านี้เลย!`,
    ];
    return defensive[Math.floor(Math.random() * defensive.length)];
  }
  const playful = [
    `จริงด้วย ${senderName}! รอบนี้มีคนเนียนอยู่แถวนี้แน่ๆ`,
    `ฮ่าๆ ${senderName} พูดงี้เริ่มระแวงแล้วนะเนี่ย!`,
    `เชื่อใจกันหน่อยสิ ${senderName} เราพวกเดียวกันนะ!`,
    `จับตาดูให้ดีนะ ${senderName} คนเงียบๆ นี่แหละตัวดี!`,
  ];
  return playful[Math.floor(Math.random() * playful.length)];
}

// ==========================================
// 7. Private AI Hint Helper (for stuck human players)
// ==========================================
async function generatePrivateHint({ word, packName, cluesSoFar }) {
  const prevClues = (cluesSoFar || []).map((c) => c.text).join(', ') || '(ยังไม่มี)';
  const llmReply = await callLLM(
    [
      {
        role: 'system',
        content:
          'คุณคือโค้ชเกม "ใครเนียน?" ช่วยคิดไอเดียคำใบ้ภาษาไทยสั้นๆ 2–4 คำ ให้ผู้เล่นเอาไปใช้ใบ้แบบมีชั้นเชิง (ห้ามมีคำลับตรงๆ และห้ามซ้ำกับคำใบ้ที่มีแล้ว) ตอบกลับเฉพาะวลีคำใบ้ 1 วลีเท่านั้น',
      },
      {
        role: 'user',
        content: `หมวด: ${packName}\nคำลับ: "${word}"\nคำใบ้ที่มีแล้ว: ${prevClues}\nขอ 1 ไอเดียคำใบ้สั้นๆ 2–4 คำ:`,
      },
    ],
    { temperature: 0.9, maxTokens: 32, timeoutMs: 9000 }
  );

  const cleaned = sanitizeClue(llmReply, word);
  if (cleaned) return cleaned;

  return pickSmartFallbackClue({ isMrWhite: false, isImposter: false, packName, cluesSoFar });
}

module.exports = {
  BOT_PERSONAS,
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
