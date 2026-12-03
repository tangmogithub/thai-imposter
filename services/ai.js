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
    .replace(/^["'«「『]+|["'»」』]+$/g, '')
    .replace(/\r?\n/g, ' ')
    .trim();
  if (!text) return null;
  if (forbiddenWord && text.toLowerCase().includes(forbiddenWord.toLowerCase())) {
    const re = new RegExp(forbiddenWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    text = text.replace(re, 'สิ่งนี้').trim();
  }
  return text.slice(0, 90);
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
// Smart Thai Fallback Clues (Non-Repeating + Role/Word-Aware)
// ==========================================
function pickSmartFallbackClue({ word, isMrWhite, isImposter, packName, cluesSoFar }) {
  const used = new Set((cluesSoFar || []).map((c) => c.text));
  const pickUnused = (arr) => {
    const avail = arr.filter((t) => !used.has(t));
    const pool = avail.length > 0 ? avail : arr;
    return pool[Math.floor(Math.random() * pool.length)];
  };

  if (isMrWhite) {
    return pickUnused([
      'อันนี้คนไทยคุ้นเคยกันดีเลยแหละ',
      'เห็นบ่อยมาก พูดถึงแล้วก็นึกภาพออกเลย',
      'ของคู่บ้านคู่เมืองที่เจอบ่อยสุดๆ',
      'หลายคนน่าจะเคยสัมผัสกันมาแล้วนะ',
    ]);
  }

  const w = String(word || '');
  const charLen = w.length;
  const pack = String(packName || '');

  // Subtle role-differentiated clues so human players can actually deduce the Imposter even in fallback mode!
  if (isImposter) {
    return pickUnused([
      `คำนี้มีความยาวประมาณ ${charLen} ตัวอักษร แต่สไตล์จะต่างจากแบบปกติหน่อย`,
      'อันนี้บางคนชอบมาก แต่รสชาติหรือฟีลจะต่างจากตัวคู่แข่งนิดนึง',
      'ส่วนตัวรู้สึกว่ามันเด่นคนละแบบกับสิ่งที่เพื่อนอาจจะคิดนะ',
      'เจอได้ในไทยเหมือนกัน แต่วิธีใช้หรือวิธีกินจะมีเอกลักษณ์เฉพาะตัว',
      'ถ้าเลือกได้หลายคนอาจจะลังเลระหว่างอันนี้กับอีกอย่างที่คล้ายๆ กัน',
    ]);
  }

  // Civilian word-pack contextual clues
  if (pack.includes('อาหาร') || pack.includes('สตรีทฟู้ด')) {
    return pickUnused([
      'ของกินยอดฮิตที่สั่งกินได้แทบทุกร้านในไทยเลย',
      `เมนูนี้ชื่อยาวราวๆ ${charLen} ตัวอักษร กินตอนร้อนๆ คือฟินมาก`,
      'เวลาหิวๆ เดินตลาดหรือร้านตามสั่งมักจะเจอเมนูนี้ตลอด',
      'กลิ่นหอมโดดเด่นมาก แค่เดินผ่านร้านก็รู้เลยว่าคืออะไร',
      'คนไทยกินกันตั้งแต่เด็กยันโต เป็นเมนูสามัญประจำบ้านเลย',
    ]);
  }
  if (pack.includes('เครื่องดื่ม') || pack.includes('คาเฟ่')) {
    return pickUnused([
      'สายคาเฟ่หรือร้านน้ำชงต้องเคยสั่งเมนูนี้แน่นอน',
      `ชื่อเมนูยาวประมาณ ${charLen} ตัวอักษร กินเย็นๆ ชื่นใจสุดๆ`,
      'รสชาติกลมกล่อม สั่งหวานน้อยหรือหวานปกติก็อร่อย',
      'บ่ายๆ ง่วงๆ ได้แก้วนี้มาวางบนโต๊ะคือตาสว่างเลย',
      'หาซื้อง่ายมาก ตั้งแต่รถเข็นข้างทางยันร้านดังในห้าง',
    ]);
  }
  if (pack.includes('สถานที่') || pack.includes('ที่เที่ยว')) {
    return pickUnused([
      'แลนด์มาร์กดังในไทยที่วันหยุดคนมักจะแห่กันไปเช็กอิน',
      `ชื่อสถานที่ยาวประมาณ ${charLen} ตัวอักษร ใครๆ ก็รู้จัก`,
      'ไปกับเพื่อนหรือครอบครัวก็สนุก ถ่ายรูปสวยแน่นอน',
      'พูดชื่อขึ้นมาคนไทยนึกบรรยากาศกับจุดเด่นออกทันที',
      'เป็นจุดหมายยอดนิยมที่หลายคนเคยไปหรืออยากไปสักครั้ง',
    ]);
  }

  return pickUnused([
    `คำนี้ยาวประมาณ ${charLen} ตัวอักษร คนไทยคุ้นเคยกันดีมาก`,
    'เห็นในชีวิตประจำวันบ่อยสุดๆ ขาดไปมีหงุดหงิดแน่นอน',
    'เอกลักษณ์ชัดมาก แค่นึกภาพตามก็รู้เลยว่าคืออะไร',
    'ของคู่ใจคนไทย หาไม่ยากและใช้กันแทบทุกบ้าน',
    'พูดถึงหมวดนี้ทีไร ชื่อนี้จะลอยขึ้นมาเป็นอันดับแรกๆ เลย',
  ]);
}

// ==========================================
// 1. AI Bot Clue Generation
// ==========================================
async function generateBotClue({ bot, word, isMrWhite, isImposter, packName, cluesSoFar }) {
  const prevCluesText = cluesSoFar.length
    ? cluesSoFar.map((c) => `- ${c.name}: "${c.text}"`).join('\n')
    : '(ยังไม่มีใครใบ้ คุณเป็นคนแรก)';

  const systemPrompt = `คุณคือผู้เล่นบอทในเกมปาร์ตี้ภาษาไทย "ใครเนียน?" (Undercover / Word Imposter)
ชื่อของคุณ: ${bot.name}
บุคลิกของคุณ: ${bot.style}

กติกาการพูดใบ้:
1. พูดใบ้เป็นภาษาไทยสั้นๆ 1 ประโยค (ไม่เกิน 12 คำ) ที่เจาะจงถึงลักษณะเฉพาะของคำลับคุณ
2. ห้ามพูดคำลับตรงๆ เด็ดขาด แต่ต้องใบ้ให้สื่อถึงคำของคุณจริงๆ เพื่อให้เพื่อนที่คำเดียวกันรู้
3. ห้ามใบ้ซ้ำกับคำใบ้ที่เพื่อนพูดไปแล้ว
4. ตอบกลับมาเฉพาะประโยคคำใบ้เท่านั้น ไม่ต้องมีเครื่องหมายคำพูดหรือคำอธิบาย`;

  const userPrompt = isMrWhite
    ? `หมวดคำศัพท์: ${packName}
คุณคือ Mr. White (คุณไม่มีคำลับ!) ต้องฟังคำใบ้เพื่อนแล้วเนียนใบ้ให้กลมกลืนที่สุด
คำใบ้ที่เพื่อนพูดไปแล้ว:
${prevCluesText}

พิมพ์คำใบ้เนียนๆ ของคุณมา 1 ประโยค:`
    : `หมวดคำศัพท์: ${packName}
คำลับของคุณคือ: "${word}"
คำใบ้ที่เพื่อนพูดไปแล้ว:
${prevCluesText}

พิมพ์คำใบ้ของคุณมา 1 ประโยค (ห้ามมีคำว่า "${word}"):`;

  const llmReply = await callLLM(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.9, maxTokens: 80 }
  );

  const cleaned = sanitizeClue(llmReply, word);
  if (cleaned) return cleaned;

  return pickSmartFallbackClue({ word, isMrWhite, isImposter, packName, cluesSoFar });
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

module.exports = {
  BOT_PERSONAS,
  isAiConfigured,
  getAiStatus,
  generateBotClue,
  generateBotVote,
  generateMrWhiteGuess,
  generateThemeWordPairs,
  generateGmCommentary,
};
