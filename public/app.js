/* ==========================================
 * ใครเนียน? (Thai Imposter) - Client App v2
 * Online Multiplayer + AI Bots + STT/TTS + BGM + PWA
 * ========================================== */

const socket = io();

const AVATARS = ['🐱', '🐶', '🦊', '🐼', '🐸', '🐵', '🐯', '🦁', '🐮', '🐷', '🐰', '🐻', '🐙', '🦄', '🐤', '🦖'];
let barkerIdx = 0;

function getSessionId() {
  let id = localStorage.getItem('ti_session_id');
  if (!id) {
    id = 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    localStorage.setItem('ti_session_id', id);
  }
  return id;
}

// Persistent device-level word history so words don't repeat across rooms/reloads
function getSeenPairKeys() {
  try {
    const arr = JSON.parse(localStorage.getItem('ti_seen_pairs') || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function rememberPairKey(key) {
  if (!key || String(key).startsWith('custom:')) return;
  try {
    const list = getSeenPairKeys().filter((k) => k !== key);
    list.push(key);
    localStorage.setItem('ti_seen_pairs', JSON.stringify(list.slice(-200)));
  } catch (_) {}
}

function detectInitialLang() {
  const saved = localStorage.getItem('ti_lang');
  if (saved && window.I18N_DATA?.[saved]) return saved;
  return 'en';
}

const state = {
  sessionId: getSessionId(),
  lang: detectInitialLang(),
  name: localStorage.getItem('ti_name') || '',
  avatar: localStorage.getItem('ti_avatar') || AVATARS[0],
  soundEnabled: localStorage.getItem('ti_sound') !== 'off',
  bgmEnabled: false,
  ttsEnabled: localStorage.getItem('ti_tts') !== 'off',
  packs: [],
  packsLang: null,
  room: null,
  lastPhase: null,
  lastSpeakerId: null,
  timerInterval: null,
  replyTo: null,
  lastPenalty: null,
  donateConfig: null,
  tutorial: { active: false, peeked: false, clued: false, voted: false },
};

function t(key) {
  const dict = window.I18N_DATA?.[state.lang] || window.I18N_DATA?.th || {};
  return dict[key] ?? window.I18N_DATA?.th?.[key] ?? key;
}

function getActiveSpeechLang() {
  const roomLang = state.room?.settings?.lang || state.lang;
  return window.I18N_DATA?.[roomLang]?.speechLang || 'en-US';
}

// ==========================================
// Web Audio: Sound FX + Procedural Party BGM
// ==========================================
let audioCtx = null;
let bgmTimer = null;
let bgmStep = 0;

function ensureAudioCtx() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, duration = 0.12, type = 'sine', gainVal = 0.08) {
  if (!state.soundEnabled) return;
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (_) {}
}

function playSound(kind) {
  if (!state.soundEnabled) return;
  if (kind === 'pop') playTone(520, 0.08, 'triangle', 0.08);
  if (kind === 'error') {
    playTone(220, 0.1, 'sawtooth', 0.07);
    setTimeout(() => playTone(180, 0.14, 'sawtooth', 0.07), 90);
  }
  if (kind === 'join') {
    playTone(523.25, 0.09, 'triangle', 0.09);
    setTimeout(() => playTone(659.25, 0.14, 'triangle', 0.1), 90);
  }
  if (kind === 'peek') {
    playTone(392, 0.07, 'sine', 0.07);
    setTimeout(() => playTone(587.33, 0.11, 'sine', 0.08), 60);
  }
  if (kind === 'unpeek') {
    playTone(440, 0.06, 'sine', 0.05);
    setTimeout(() => playTone(311, 0.08, 'sine', 0.05), 50);
  }
  if (kind === 'deal') {
    playTone(440, 0.08, 'triangle', 0.09);
    setTimeout(() => playTone(554.37, 0.08, 'triangle', 0.09), 80);
    setTimeout(() => playTone(659.25, 0.15, 'triangle', 0.11), 160);
  }
  if (kind === 'tick') {
    playTone(880, 0.045, 'square', 0.05);
  }
  if (kind === 'tick_urgent') {
    playTone(1174.66, 0.06, 'square', 0.07);
  }
  if (kind === 'vote') {
    playTone(280, 0.08, 'triangle', 0.12);
    setTimeout(() => playTone(420, 0.1, 'sine', 0.1), 70);
  }
  if (kind === 'chat') playTone(620, 0.06, 'sine', 0.045);
  if (kind === 'myturn') {
    playTone(587.33, 0.1, 'triangle', 0.12);
    setTimeout(() => playTone(880, 0.18, 'triangle', 0.13), 110);
    navigator.vibrate?.([80, 50, 80]);
  }
  if (kind === 'sent') {
    playTone(523.25, 0.08, 'triangle', 0.1);
    setTimeout(() => playTone(783.99, 0.14, 'triangle', 0.11), 80);
  }
  if (kind === 'eliminated') {
    playTone(311.13, 0.14, 'sawtooth', 0.1);
    setTimeout(() => playTone(277.18, 0.14, 'sawtooth', 0.1), 150);
    setTimeout(() => playTone(207.65, 0.35, 'sawtooth', 0.12), 300);
    navigator.vibrate?.([120, 60, 180]);
  }
  if (kind === 'tie') {
    playTone(392, 0.11, 'triangle', 0.1);
    setTimeout(() => playTone(349.23, 0.11, 'triangle', 0.1), 120);
    setTimeout(() => playTone(392, 0.18, 'triangle', 0.1), 240);
  }
  if (kind === 'mrwhite') {
    playTone(440, 0.12, 'sawtooth', 0.09);
    setTimeout(() => playTone(622.25, 0.14, 'sawtooth', 0.1), 130);
    setTimeout(() => playTone(440, 0.12, 'sawtooth', 0.09), 270);
    setTimeout(() => playTone(622.25, 0.25, 'sawtooth', 0.11), 400);
  }
  if (kind === 'reveal' || kind === 'win_civ') {
    playTone(523.25, 0.1, 'triangle', 0.11);
    setTimeout(() => playTone(659.25, 0.1, 'triangle', 0.11), 95);
    setTimeout(() => playTone(783.99, 0.1, 'triangle', 0.11), 190);
    setTimeout(() => playTone(1046.5, 0.28, 'triangle', 0.13), 285);
  }
  if (kind === 'win_imp') {
    playTone(329.63, 0.12, 'sawtooth', 0.09);
    setTimeout(() => playTone(311.13, 0.12, 'sawtooth', 0.09), 120);
    setTimeout(() => playTone(293.66, 0.12, 'sawtooth', 0.09), 240);
    setTimeout(() => playTone(246.94, 0.32, 'sawtooth', 0.11), 360);
  }
}

// Party Game BGM synthesizer (audible melody + bassline, unlocked synchronously on tap)
function stopBgm() {
  if (bgmTimer) {
    clearInterval(bgmTimer);
    bgmTimer = null;
  }
}

function playBgmStep() {
  if (!state.bgmEnabled) return stopBgm();
  try {
    const c = ensureAudioCtx();
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;
    const isTense = state.room?.phase === 'full_voting' || state.room?.phase === 'full_mrwhite_guess';

    // Catchy upbeat party melody (C major pentatonic) vs suspenseful voting groove (D minor)
    const chillMelody = [523.25, 659.25, 783.99, 659.25, 880.0, 783.99, 659.25, 587.33];
    const chillBass = [261.63, 0, 196.0, 0, 220.0, 0, 196.0, 0];

    const tenseMelody = [293.66, 0, 311.13, 293.66, 261.63, 0, 329.63, 293.66];
    const tenseBass = [146.83, 146.83, 155.56, 146.83, 130.81, 130.81, 164.81, 146.83];

    const step = bgmStep % 8;
    bgmStep += 1;

    const melFreq = isTense ? tenseMelody[step] : chillMelody[step];
    const bassFreq = isTense ? tenseBass[step] : chillBass[step];

    if (melFreq > 0) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = isTense ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(melFreq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(isTense ? 0.08 : 0.14, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.32);
    }

    if (bassFreq > 0) {
      const bOsc = c.createOscillator();
      const bGain = c.createGain();
      bOsc.type = 'sine';
      bOsc.frequency.setValueAtTime(bassFreq, now);
      bGain.gain.setValueAtTime(0.001, now);
      bGain.gain.linearRampToValueAtTime(isTense ? 0.16 : 0.13, now + 0.02);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      bOsc.connect(bGain);
      bGain.connect(c.destination);
      bOsc.start(now);
      bOsc.stop(now + 0.36);
    }
  } catch (_) {}
}

async function startBgm() {
  stopBgm();
  if (!state.bgmEnabled) return;
  const ctx = ensureAudioCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch (_) {}
  }
  bgmStep = 0;
  // Play first beat immediately inside the user gesture to unlock mobile Safari/Chrome audio
  playBgmStep();
  bgmTimer = setInterval(playBgmStep, 340);
}

// ==========================================
// Web Speech API: Thai TTS & STT
// ==========================================
const BOT_PITCH_MAP = {
  bot_pa_jaew: { pitch: 1.25, rate: 1.02 },
  bot_p_moo: { pitch: 0.85, rate: 1.08 },
  bot_nong_jam: { pitch: 1.15, rate: 1.06 },
  bot_boss: { pitch: 0.78, rate: 0.96 },
  bot_mint: { pitch: 1.3, rate: 1.05 },
  gm: { pitch: 1.08, rate: 1.08 },
};

function getVoiceProfile(speakerKey) {
  if (BOT_PITCH_MAP[speakerKey]) return BOT_PITCH_MAP[speakerKey];
  // Deterministic distinct pitch/rate for all 20+ AI characters
  let hash = 0;
  const s = String(speakerKey || '');
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) % 1000;
  const pitch = 0.78 + (hash % 55) / 100; // 0.78 .. 1.32
  const rate = 0.96 + (hash % 15) / 100; // 0.96 .. 1.10
  return { pitch, rate };
}
const ttsQueue = [];
let ttsSpeaking = false;

function processTtsQueue() {
  if (ttsSpeaking || ttsQueue.length === 0) return;
  if (!('speechSynthesis' in window)) {
    ttsQueue.length = 0;
    return;
  }

  const next = ttsQueue.shift();
  if (!next) return;

  try {
    ttsSpeaking = true;
    const cleanText = String(next.text).replace(/[\u{1F300}-\u{1FAFF}]/gu, '').trim();
    if (!cleanText) {
      ttsSpeaking = false;
      return processTtsQueue();
    }
    const utter = new SpeechSynthesisUtterance(cleanText);
    const speechLang = getActiveSpeechLang();
    utter.lang = speechLang;
    const profile = getVoiceProfile(next.speakerKey);
    utter.pitch = profile.pitch;
    utter.rate = profile.rate;

    const voices = window.speechSynthesis.getVoices();
    const langPrefix = speechLang.split('-')[0].toLowerCase();
    const matchedVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(langPrefix));
    if (matchedVoice) utter.voice = matchedVoice;

    // Safety timeout in case mobile speechSynthesis misses onend
    const safetyTimer = setTimeout(() => {
      ttsSpeaking = false;
      processTtsQueue();
    }, 9000);

    utter.onend = () => {
      clearTimeout(safetyTimer);
      ttsSpeaking = false;
      setTimeout(processTtsQueue, 250);
    };
    utter.onerror = () => {
      clearTimeout(safetyTimer);
      ttsSpeaking = false;
      processTtsQueue();
    };

    window.speechSynthesis.speak(utter);
  } catch (_) {
    ttsSpeaking = false;
  }
}

function speakThai(text, speakerKey = 'default', forceImmediate = false) {
  if (!forceImmediate && !state.ttsEnabled) return;
  if (!('speechSynthesis' in window) || !text) return;

  if (forceImmediate) {
    ttsQueue.length = 0;
    ttsSpeaking = false;
    window.speechSynthesis.cancel();
  }
  // Cap queue length so old messages never pile up endlessly
  if (ttsQueue.length >= 6) ttsQueue.shift();
  ttsQueue.push({ text, speakerKey });
  processTtsQueue();
}

let activeRecognition = null;
function startVoiceInput(inputEl, micBtn) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showToast(t('toastSttUnsupported'));
    return;
  }
  if (activeRecognition) {
    try {
      activeRecognition.stop();
    } catch (_) {}
    activeRecognition = null;
    micBtn.classList.remove('listening');
    return;
  }

  const rec = new SR();
  rec.lang = getActiveSpeechLang();
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  activeRecognition = rec;
  micBtn.classList.add('listening');
  showToast(t('toastSttListening'));

  rec.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    if (transcript && inputEl) {
      inputEl.value = (inputEl.value ? inputEl.value + ' ' : '') + transcript.trim();
      inputEl.focus();
      playSound('pop');
    }
  };
  rec.onerror = (e) => {
    if (e.error !== 'aborted') showToast(t('toastSttRetry'));
  };
  rec.onend = () => {
    activeRecognition = null;
    micBtn.classList.remove('listening');
  };
  rec.start();
}

// ==========================================
// Pop-Art Confetti Celebration Burst
// ==========================================
function launchConfetti() {
  const canvas = $('#confetti-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.classList.remove('hidden');

  const colors = ['#ff5a36', '#ffb800', '#7c3aed', '#10b981', '#38bdf8'];
  const pieces = Array.from({ length: 65 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 140,
    w: 8 + Math.random() * 7,
    h: 6 + Math.random() * 6,
    vx: (Math.random() - 0.5) * 4.5,
    vy: 3.5 + Math.random() * 4.5,
    rot: Math.random() * Math.PI * 2,
    vRot: (Math.random() - 0.5) * 0.2,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));

  const startedAt = performance.now();
  function frame(now) {
    const elapsed = now - startedAt;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vRot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = '#1a163a';
      ctx.lineWidth = 1.2;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.strokeRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (elapsed < 2300) {
      requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.classList.add('hidden');
    }
  }
  requestAnimationFrame(frame);
}

// ==========================================
// Helpers
// ==========================================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let toastTimer = null;
function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

function showScreen(id) {
  $$('.screen').forEach((s) => s.classList.remove('active'));
  $(`#screen-${id}`).classList.add('active');
}

function updateAudioIcons() {
  $$('.sound-toggle').forEach((btn) => {
    btn.textContent = state.soundEnabled ? '🔊' : '🔇';
    btn.classList.toggle('active-pill', state.soundEnabled);
  });
  $$('.bgm-toggle').forEach((btn) => {
    btn.textContent = state.bgmEnabled ? '🎵' : '🎶';
    btn.classList.toggle('active-pill', state.bgmEnabled);
    btn.style.opacity = state.bgmEnabled ? '1' : '0.55';
  });
  $$('.tts-toggle').forEach((btn) => {
    btn.textContent = state.ttsEnabled ? '🗣️' : '🤫';
    btn.classList.toggle('active-pill', state.ttsEnabled);
    btn.style.opacity = state.ttsEnabled ? '1' : '0.55';
  });
}

function tf(key, vars = {}) {
  let s = String(t(key) ?? '');
  for (const [k, v] of Object.entries(vars)) {
    s = s.replaceAll(`{${k}}`, String(v));
  }
  return s;
}

function roleLabelThai(role) {
  if (role === 'imposter') return t('roleImp');
  if (role === 'mrwhite') return t('roleMrW');
  return t('roleCiv');
}

function applyUiLanguage(lang) {
  if (!window.I18N_DATA?.[lang]) lang = 'th';
  state.lang = lang;
  localStorage.setItem('ti_lang', lang);

  const setText = (sel, val) => {
    const el = $(sel);
    if (el && val !== undefined) el.textContent = val;
  };
  const setPlaceholder = (sel, val) => {
    const el = $(sel);
    if (el && val !== undefined) el.placeholder = val;
  };

  if ($('#select-ui-lang')) $('#select-ui-lang').value = lang;
  setText('#hero-badge', t('badge'));
  const titleEl = $('#hero-title');
  if (titleEl) titleEl.innerHTML = `${escapeHtml(t('titleMain'))}<span>?</span>`;
  setText('#hero-sub', t('heroSub'));
  setText('#lbl-stat-online', t('statOnline'));
  setText('#lbl-stat-punit', t('statPlayersUnit'));
  setText('#lbl-stat-rounds', t('statRounds'));
  setText('#lbl-stat-runit', t('statRoundsUnit'));
  setText('#lbl-stat-score', t('statMyScore'));
  setText('#lbl-barker-name', t('barkerName'));
  setText('#btn-barker-speak', t('barkerSpeak'));
  setText('#btn-barker-next', t('barkerNext'));
  setText('#lbl-pick-avatar', t('pickAvatar'));
  setText('#lbl-nickname', t('nicknameLabel'));
  setPlaceholder('#input-name', t('nicknamePlaceholder'));
  setText('#btn-create-room', t('btnCreate'));
  setText('#btn-play-solo', t('btnSolo'));
  setText('#btn-practice-mode', t('btnPractice'));
  setText('#btn-quick-match', t('btnQuickMatch'));
  setText('#lbl-divider-join', t('dividerJoin'));
  setPlaceholder('#input-room-code', t('codePlaceholder'));
  setText('#btn-join-room', t('btnJoin'));
  setText('#lbl-beginner-title', t('beginnerTitle'));
  setText('#lbl-step1-t', t('step1Title'));
  setText('#lbl-step1-d', t('step1Desc'));
  setText('#lbl-step2-t', t('step2Title'));
  setText('#lbl-step2-d', t('step2Desc'));
  setText('#lbl-step3-t', t('step3Title'));
  setText('#lbl-step3-d', t('step3Desc'));
  setText('#btn-open-donate', t('btnDonateOpen'));
  setText('#lbl-howto-summary', t('howtoSummary'));
  const howtoListEl = $('#howto-list');
  if (howtoListEl && t('howtoHtml')) howtoListEl.innerHTML = t('howtoHtml');
  setText('#lbl-invite-prefix', t('invitePrefix'));
  setText('#lbl-invite-suffix', t('inviteSuffix'));
  if (t('pageTitle')) document.title = t('pageTitle');
  setText('#lbl-install-title', t('installTitle'));
  setText('#lbl-install-sub', t('installSub'));
  setText('#btn-install-app', t('btnInstall'));
  setText('#donate-modal-title', t('donateTitle'));
  setText('#donate-modal-sub', t('donateSub'));
  setText('#lbl-donate-pp', t('donatePromptPayTitle'));
  setText('#lbl-donate-global', t('donateGlobalTitle'));
  setText('#btn-close-donate', t('donateClose'));

  // Lobby & Game static labels
  setText('#lbl-lobby-title', t('lobbyTitle'));
  setText('#btn-leave-lobby', t('btnLeave'));
  setText('#lbl-room-code-label', t('roomCodeLabel'));
  setText('#btn-copy-link', t('btnCopyLink'));
  setText('#btn-show-qr', t('btnQr'));
  setText('#lbl-lobby-players', t('lobbyPlayersTitle'));
  setText('#lbl-bot-count', t('lobbyBotCountLabel'));
  setText('#btn-humans-only', t('btnHumansOnly'));
  setText('#btn-fill-bots', t('btnFillBots'));
  setText('#lbl-lobby-mode', t('lobbyModeTitle'));
  setText('#lbl-mode-simple-name', t('modeSimpleName'));
  setText('#lbl-mode-simple-desc', t('modeSimpleDesc'));
  setText('#lbl-mode-full-name', t('modeFullName'));
  setText('#lbl-mode-full-desc', t('modeFullDesc'));
  setText('#lbl-imp-count', t('lblImposterCount'));
  setText('#lbl-mrw-count', t('lblMrWhiteCount'));
  setText('#lbl-turn-sec', t('lblTurnSeconds'));
  setText('#lbl-imp-first', t('lblAllowImpFirst'));
  setText('#lbl-public-room', t('lblPublicRoom'));
  setText('#lbl-room-lang', t('lobbyLangLabel'));
  setText('#lbl-lobby-packs', t('lobbyPacksTitle'));
  setText('#btn-toggle-all-packs', t('btnToggleAllPacks'));
  setText('#lbl-ai-pack-title', t('aiPackTitle'));
  setPlaceholder('#input-ai-theme', t('aiPackPlaceholder'));
  setText('#btn-gen-ai-pack', t('btnGenAiPack'));
  setText('#lbl-custom-title', t('customTitle'));
  setText('#lbl-custom-sub', t('customSub'));
  setText('#btn-add-custom', t('btnAddCustom'));
  setText('#lbl-custom-only', t('lblCustomOnly'));
  setText('#btn-clear-custom', t('btnClearCustom'));
  setText('#waiting-host-msg', t('waitingHost'));
  setText('#lbl-secret-prompt', t('secretPrompt'));
  setText('#lbl-secret-sub', t('secretSub'));
  setText('#lbl-chat-title', t('chatTitle'));
  setText('#lbl-chat-audio-hint', t('chatAudioHint'));
  setText('#lbl-qr-title', t('qrModalTitle'));
  setText('#lbl-qr-sub', t('qrModalSub'));
  setText('#btn-close-qr', t('btnClose'));
  setText('#lbl-ios-title', t('iosModalTitle'));
  setText('#lbl-ios-sub', t('iosModalSub'));
  if ($('#lbl-ios-step1')) $('#lbl-ios-step1').innerHTML = t('iosStep1');
  if ($('#lbl-ios-step2')) $('#lbl-ios-step2').innerHTML = t('iosStep2');
  setText('#btn-close-ios-install', t('btnGotIt'));
  setText('#btn-pp-custom', t('ppCustomBtn'));

  barkerIdx = 0;
  const barkerLines = t('barkerLines');
  if (Array.isArray(barkerLines) && barkerLines[0] && $('#barker-text')) {
    $('#barker-text').textContent = barkerLines[0];
  }
}

function initBarker() {
  const textEl = $('#barker-text');
  const speakBtn = $('#btn-barker-speak');
  const nextBtn = $('#btn-barker-next');
  if (!textEl) return;

  const showLine = (speak = false) => {
    const lines = t('barkerLines');
    const arr = Array.isArray(lines) && lines.length ? lines : ['Welcome!'];
    const line = arr[barkerIdx % arr.length];
    textEl.textContent = line;
    if (speak) speakThai(line, 'gm', true);
  };

  showLine(false);

  speakBtn?.addEventListener('click', () => {
    playSound('pop');
    showLine(true);
  });

  nextBtn?.addEventListener('click', () => {
    playSound('pop');
    const lines = t('barkerLines');
    const len = Array.isArray(lines) && lines.length ? lines.length : 1;
    barkerIdx = (barkerIdx + 1) % len;
    showLine(true);
  });
}

// ==========================================
// Initialize Home UI
// ==========================================
function initHome() {
  const picker = $('#avatar-picker');
  applyUiLanguage(state.lang);
  initBarker();

  $('#select-ui-lang')?.addEventListener('change', (e) => {
    playSound('pop');
    applyUiLanguage(e.target.value);
    loadPacks(state.lang);
  });
  picker.innerHTML = AVATARS.map(
    (av) =>
      `<button type="button" class="avatar-btn ${av === state.avatar ? 'selected' : ''}" data-avatar="${av}">${av}</button>`
  ).join('');

  picker.addEventListener('click', (e) => {
    const btn = e.target.closest('.avatar-btn');
    if (!btn) return;
    state.avatar = btn.dataset.avatar;
    localStorage.setItem('ti_avatar', state.avatar);
    $$('.avatar-btn').forEach((b) => b.classList.toggle('selected', b === btn));
    playSound('pop');
  });

  $('#input-name').value = state.name;
  $('#input-name').addEventListener('input', (e) => {
    state.name = e.target.value;
    localStorage.setItem('ti_name', state.name);
  });

  const urlParams = new URLSearchParams(window.location.search);
  const roomFromUrl = (urlParams.get('room') || '').trim().toUpperCase();
  if (roomFromUrl) {
    $('#input-room-code').value = roomFromUrl;
    $('#invite-room-code').textContent = roomFromUrl;
    $('#invite-banner').classList.remove('hidden');
    $('#btn-join-room').classList.remove('btn-secondary');
    $('#btn-join-room').classList.add('btn-primary');
    $('#btn-create-room').classList.remove('btn-primary');
    $('#btn-create-room').classList.add('btn-ghost');
    setTimeout(() => $('#input-name').focus(), 150);
  }

  $('#input-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if ($('#input-room-code').value.trim()) $('#btn-join-room').click();
      else $('#btn-create-room').click();
    }
  });
  $('#input-room-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-join-room').click();
  });
  $('#input-custom-b').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-add-custom').click();
  });
  $('#input-ai-theme')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-gen-ai-pack').click();
  });

  $('#btn-create-room').addEventListener('click', () => {
    const name = $('#input-name').value.trim();
    if (!name) return showToast(t('toastNeedName'));
    playSound('pop');
    socket.emit(
      'create_room',
      { sessionId: state.sessionId, name, avatar: state.avatar, seenPairKeys: getSeenPairKeys(), lang: state.lang },
      (res) => {
        if (res.error) return showToast(res.error);
        saveRoomUrl(res.code);
      }
    );
  });

  // 1-Tap Solo Mode with AI Bots!
  $('#btn-play-solo')?.addEventListener('click', () => {
    const name = $('#input-name').value.trim() || 'Player 1';
    state.name = name;
    $('#input-name').value = name;
    localStorage.setItem('ti_name', name);
    playSound('pop');
    socket.emit(
      'create_room',
      { sessionId: state.sessionId, name, avatar: state.avatar, seenPairKeys: getSeenPairKeys(), lang: state.lang },
      (res) => {
        if (res.error) return showToast(res.error);
        saveRoomUrl(res.code);
        socket.emit('fill_bots', {}, (fillRes) => {
          if (fillRes.ok) showToast(t('toastSoloReady'));
        });
      }
    );
  });

  // 1-Min Beginner Practice Mode (Solo + 3 bots + Full Mode + Step-by-Step Coach!)
  $('#btn-practice-mode')?.addEventListener('click', () => {
    const name = $('#input-name').value.trim() || 'Newbie';
    state.name = name;
    $('#input-name').value = name;
    localStorage.setItem('ti_name', name);
    state.tutorial = { active: true, peeked: false, clued: false, voted: false };
    playSound('deal');
    socket.emit(
      'create_room',
      { sessionId: state.sessionId, name, avatar: state.avatar, seenPairKeys: getSeenPairKeys(), lang: state.lang },
      (res) => {
        if (res.error) return showToast(res.error);
        saveRoomUrl(res.code);
        socket.emit('fill_bots', {}, () => {
          socket.emit('update_settings', { mode: 'full', turnSeconds: 60 }, () => {
            socket.emit('start_game', {}, (stRes) => {
              if (stRes?.ok) showToast(t('toastPracticeReady'));
            });
          });
        });
      }
    );
  });

  // 1-Tap Quick Match (Public Rooms)
  $('#btn-quick-match')?.addEventListener('click', () => {
    const name = $('#input-name').value.trim() || 'Player';
    state.name = name;
    $('#input-name').value = name;
    localStorage.setItem('ti_name', name);
    playSound('pop');
    socket.emit(
      'quick_match',
      { sessionId: state.sessionId, name, avatar: state.avatar, seenPairKeys: getSeenPairKeys(), lang: state.lang },
      (res) => {
        if (res.error) return showToast(res.error);
        saveRoomUrl(res.code);
        showToast(
          res.matchedExisting
            ? tf('toastQuickJoined', { code: res.code })
            : tf('toastQuickCreated', { code: res.code })
        );
      }
    );
  });

  $('#btn-join-room').addEventListener('click', () => {
    const name = $('#input-name').value.trim();
    const code = $('#input-room-code').value.trim().toUpperCase();
    if (!name) return showToast(t('toastNeedName'));
    if (!code) return showToast(t('toastNeedCode'));
    playSound('pop');
    socket.emit(
      'join_room',
      { code, sessionId: state.sessionId, name, avatar: state.avatar, seenPairKeys: getSeenPairKeys() },
      (res) => {
        if (res.error) return showToast(res.error);
        saveRoomUrl(res.code);
      }
    );
  });

  if (roomFromUrl && state.name.trim()) {
    socket.emit(
      'join_room',
      {
        code: roomFromUrl,
        sessionId: state.sessionId,
        name: state.name.trim(),
        avatar: state.avatar,
        seenPairKeys: getSeenPairKeys(),
      },
      (res) => {
        if (res.ok) saveRoomUrl(res.code);
      }
    );
  }
}

function saveRoomUrl(code) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', code);
  window.history.replaceState({}, '', url.toString());
}

function clearRoomUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url.toString());
}

async function loadPacks(lang = state.lang) {
  try {
    const res = await fetch(`/api/packs?lang=${encodeURIComponent(lang)}`);
    state.packs = await res.json();
    state.packsLang = lang;
  } catch (_) {
    state.packs = [];
  }
}

async function openDonateModal() {
  const modal = $('#modal-donate');
  if (!modal) return;
  modal.classList.remove('hidden');
  playSound('pop');

  if (!state.donateConfig) {
    try {
      state.donateConfig = await (await fetch('/api/donate-config')).json();
    } catch (_) {
      state.donateConfig = {};
    }
  }
  const cfg = state.donateConfig || {};
  const ppBox = $('#donate-promptpay-box');
  const glBox = $('#donate-global-box');
  const unconf = $('#donate-unconfigured');

  ppBox.classList.toggle('hidden', !cfg.promptPayConfigured);
  if (cfg.promptPayConfigured) {
    $('#donate-pp-name').textContent = cfg.promptPayName || '';
    loadPromptPayQr(50);
  }

  const hasGlobal = Boolean(cfg.kofiUrl || cfg.bmcUrl);
  glBox.classList.toggle('hidden', !hasGlobal);
  if (cfg.kofiUrl) {
    $('#link-kofi').href = cfg.kofiUrl;
    $('#link-kofi').classList.remove('hidden');
  }
  if (cfg.bmcUrl) {
    $('#link-bmc').href = cfg.bmcUrl;
    $('#link-bmc').classList.remove('hidden');
  }

  if (!cfg.promptPayConfigured && !hasGlobal) {
    unconf.textContent = t('donateDemoNote');
    unconf.classList.remove('hidden');
  } else {
    unconf.classList.add('hidden');
  }
}

async function loadPromptPayQr(amount) {
  try {
    const res = await fetch(`/api/donate-qr?amount=${encodeURIComponent(amount || 0)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.dataUrl) $('#donate-pp-qr').src = data.dataUrl;
  } catch (_) {}
}

function getMyStats() {
  try {
    const s = JSON.parse(localStorage.getItem('ti_my_stats') || '{}');
    return { games: Number(s.games) || 0, score: Number(s.score) || 0 };
  } catch (_) {
    return { games: 0, score: 0 };
  }
}

function recordMyRoundScore(ptsEarned) {
  const cur = getMyStats();
  cur.games += 1;
  cur.score += Math.max(0, Number(ptsEarned) || 0);
  try {
    localStorage.setItem('ti_my_stats', JSON.stringify(cur));
  } catch (_) {}
  const el = $('#stat-my-score');
  if (el) el.textContent = cur.score;
}

async function loadLiveStats() {
  const my = getMyStats();
  if ($('#stat-my-score')) $('#stat-my-score').textContent = my.score;
  try {
    const res = await fetch('/api/stats');
    const st = await res.json();
    if ($('#stat-online')) $('#stat-online').textContent = st.onlinePlayers ?? 0;
    if ($('#stat-rounds')) $('#stat-rounds').textContent = st.totalRoundsPlayed ?? 0;
  } catch (_) {}
}

// ==========================================
// Lobby & Audio Events
// ==========================================
function initLobbyEvents() {
  $('#btn-leave-lobby').addEventListener('click', () => {
    socket.emit('leave_room');
    state.room = null;
    clearRoomUrl();
    showScreen('home');
  });

  $$('.sound-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      localStorage.setItem('ti_sound', state.soundEnabled ? 'on' : 'off');
      updateAudioIcons();
      if (state.soundEnabled) playSound('pop');
    });
  });

  $$('.bgm-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.bgmEnabled = !state.bgmEnabled;
      updateAudioIcons();
      if (state.bgmEnabled) {
        startBgm();
        showToast(t('toastBgmOn'));
      } else {
        stopBgm();
        showToast(t('toastBgmOff'));
      }
    });
  });

  $$('.tts-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.ttsEnabled = !state.ttsEnabled;
      localStorage.setItem('ti_tts', state.ttsEnabled ? 'on' : 'off');
      updateAudioIcons();
      if (state.ttsEnabled) {
        showToast(t('toastTtsOn'));
        speakThai(t('toastTtsTest'), 'gm', true);
      } else {
        ttsQueue.length = 0;
        ttsSpeaking = false;
        window.speechSynthesis?.cancel();
        showToast(t('toastTtsOff'));
      }
    });
  });

  $('#btn-copy-link').addEventListener('click', async () => {
    if (!state.room) return;
    const shareUrl = `${window.location.origin}/?room=${state.room.code}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast(t('toastCopiedLink'));
    } catch (_) {
      showToast(tf('toastRoomCode', { code: state.room.code }));
    }
    playSound('pop');
  });

  $('#btn-show-qr').addEventListener('click', async () => {
    if (!state.room) return;
    const shareUrl = `${window.location.origin}/?room=${state.room.code}`;
    $('#qr-room-code').textContent = state.room.code;
    $('#qr-url-text').textContent = shareUrl;
    try {
      const res = await fetch(`/api/qr?url=${encodeURIComponent(shareUrl)}`);
      const data = await res.json();
      $('#qr-img').src = data.dataUrl;
      $('#modal-qr').classList.remove('hidden');
      playSound('pop');
    } catch (_) {
      showToast(t('toastQrFail'));
    }
  });

  $('#btn-close-qr').addEventListener('click', () => $('#modal-qr').classList.add('hidden'));
  $('.modal-backdrop').addEventListener('click', () => $('#modal-qr').classList.add('hidden'));

  // AI Bot count controls (0 = humans only, 1..5 bots)
  const setBotCount = (nextCount) => {
    playSound('pop');
    socket.emit('set_bot_count', { count: nextCount }, (res) => {
      if (res.error) return showToast(res.error);
      if (res.botCount === 0) showToast(t('toastBotZero'));
      else showToast(tf('toastBotCount', { n: res.botCount }));
    });
  };

  $('#btn-bot-minus')?.addEventListener('click', () => {
    const cur = (state.room?.players || []).filter((p) => p.isBot).length;
    setBotCount(Math.max(0, cur - 1));
  });

  $('#btn-bot-plus')?.addEventListener('click', () => {
    const cur = (state.room?.players || []).filter((p) => p.isBot).length;
    setBotCount(Math.min(5, cur + 1));
  });

  $('#btn-humans-only')?.addEventListener('click', () => setBotCount(0));

  $('#btn-fill-bots')?.addEventListener('click', () => {
    playSound('pop');
    socket.emit('fill_bots', {}, (res) => {
      if (res.error) return showToast(res.error);
      showToast(tf('toastBotsFilled', { n: res.added }));
    });
  });

  // AI Theme Pack Generator
  $('#btn-gen-ai-pack')?.addEventListener('click', () => {
    const theme = $('#input-ai-theme').value.trim();
    if (!theme) return showToast(t('toastNeedAiTheme'));
    const btn = $('#btn-gen-ai-pack');
    btn.disabled = true;
    btn.textContent = t('btnThinking');
    socket.emit('generate_ai_pack', { theme }, (res) => {
      btn.disabled = false;
      btn.textContent = t('btnGenAiPack');
      if (res.error) return showToast(res.error);
      $('#input-ai-theme').value = '';
      playSound('reveal');
      showToast(tf('toastAiAdded', { theme, count: res.count }));
    });
  });

  // Mode buttons
  $$('.mode-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.room?.me?.isHost) return showToast(t('toastHostOnly'));
      playSound('pop');
      socket.emit('update_settings', { mode: btn.dataset.mode });
    });
  });

  $$('.step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.room?.me?.isHost) return showToast(t('toastHostOnly'));
      const key = btn.dataset.setting;
      const delta = Number(btn.dataset.delta);
      const current = state.room.settings[key] || 0;
      playSound('pop');
      socket.emit('update_settings', { [key]: Math.max(0, current + delta) });
    });
  });

  $('#select-room-lang')?.addEventListener('change', (e) => {
    if (!state.room?.me?.isHost) return;
    playSound('pop');
    socket.emit('update_settings', { lang: e.target.value });
  });

  $('#btn-open-donate')?.addEventListener('click', openDonateModal);
  $('#btn-close-donate')?.addEventListener('click', () => $('#modal-donate')?.classList.add('hidden'));
  $('#donate-modal-backdrop')?.addEventListener('click', () => $('#modal-donate')?.classList.add('hidden'));
  $$('.pp-amt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSound('pop');
      loadPromptPayQr(Number(btn.dataset.amt || 0));
    });
  });

  $('#select-turn-seconds').addEventListener('change', (e) => {
    if (!state.room?.me?.isHost) return;
    socket.emit('update_settings', { turnSeconds: Number(e.target.value) });
  });

  $('#check-imposter-first').addEventListener('change', (e) => {
    if (!state.room?.me?.isHost) return;
    socket.emit('update_settings', { allowImposterFirst: e.target.checked });
  });

  $('#check-public-room')?.addEventListener('change', (e) => {
    if (!state.room?.me?.isHost) return;
    playSound('pop');
    socket.emit('update_settings', { isPublic: e.target.checked });
  });

  $('#btn-toggle-all-packs').addEventListener('click', () => {
    if (!state.room?.me?.isHost) return showToast(t('toastHostOnly'));
    const allIds = state.packs.map((p) => p.id);
    const allSelected = state.room.settings.selectedPacks.length === allIds.length;
    playSound('pop');
    socket.emit('update_settings', { selectedPacks: allSelected ? [allIds[0]] : allIds });
  });

  $('#btn-add-custom').addEventListener('click', () => {
    const wordA = $('#input-custom-a').value.trim();
    const wordB = $('#input-custom-b').value.trim();
    if (!wordA || !wordB) return showToast(t('toastNeedBothWords'));
    socket.emit('add_custom_pair', { wordA, wordB }, (res) => {
      if (res.error) return showToast(res.error);
      $('#input-custom-a').value = '';
      $('#input-custom-b').value = '';
      playSound('pop');
      showToast(t('toastAddedCustom'));
    });
  });

  $('#check-custom-only').addEventListener('change', (e) => {
    if (!state.room?.me?.isHost) return;
    socket.emit('update_settings', { useCustomOnly: e.target.checked });
  });

  $('#btn-clear-custom').addEventListener('click', () => {
    if (!state.room?.me?.isHost) return;
    socket.emit('clear_custom_pairs', {}, (res) => {
      if (res.ok) showToast(t('toastClearedCustom'));
    });
  });

  $('#btn-start-game').addEventListener('click', () => {
    playSound('deal');
    socket.emit('start_game', {}, (res) => {
      if (res.error) showToast(res.error);
    });
  });

  $('#btn-game-lobby').addEventListener('click', () => {
    if (!state.room?.me?.isHost) {
      if (confirm(t('toastLeaveConfirm'))) {
        socket.emit('leave_room');
        state.room = null;
        clearRoomUrl();
        showScreen('home');
      }
      return;
    }
    socket.emit('back_to_lobby', {}, (res) => {
      if (res.error) showToast(res.error);
    });
  });

  // Unified Online Chat & Clue Input (switches mode automatically when it's your turn to give a clue!)
  const clearReply = () => {
    state.replyTo = null;
    $('#reply-preview')?.classList.add('hidden');
  };
  $('#btn-cancel-reply')?.addEventListener('click', clearReply);

  const sendChatOrClue = () => {
    const input = $('#input-chat');
    const text = input.value.trim();
    if (!text) return;
    const r = state.room;
    const isMyClueTurn =
      r &&
      !r.me?.eliminated &&
      ((r.phase === 'full_speaking' && r.currentSpeakerId === r.me?.id) || r.phase === 'simple_play');

    if (isMyClueTurn && !state.replyTo) {
      socket.emit('submit_clue', { text }, (res) => {
        if (res.error) return showToast(res.error);
        playSound('sent');
        input.value = '';
        showToast(t('toastHintSent'));
        if (state.tutorial.active) {
          state.tutorial.clued = true;
          updateTutorialCoach(state.room);
        }
      });
    } else {
      socket.emit('send_chat', { text, replyTo: state.replyTo }, (res) => {
        if (res.error) return showToast(res.error);
        input.value = '';
        clearReply();
      });
    }
  };
  $('#btn-send-chat')?.addEventListener('click', sendChatOrClue);
  $('#input-chat')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChatOrClue();
  });
  $('#btn-chat-mic')?.addEventListener('click', () => {
    startVoiceInput($('#input-chat'), $('#btn-chat-mic'));
  });

  state.lastPenalty = null;
  // Reaction bar buttons
  $$('.reaction-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSound('pop');
      socket.emit('send_reaction', { emoji: btn.dataset.emoji });
    });
  });
}

function spawnFloatingReaction({ emoji, name }) {
  const layer = $('#reactions-layer');
  if (!layer) return;
  const el = document.createElement('div');
  el.className = 'floating-reaction';
  const leftPct = 10 + Math.random() * 64;
  el.style.left = `${leftPct}%`;
  el.innerHTML = `<span class="rx-emoji">${escapeHtml(emoji)}</span><span>${escapeHtml(name)}</span>`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2450);
}

function downloadResultCard(room) {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background cream halftone
  ctx.fillStyle = '#fff8e7';
  ctx.fillRect(0, 0, 720, 960);
  ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
  for (let y = 16; y < 960; y += 28) {
    for (let x = 16; x < 720; x += 28) {
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const drawBox = (x, y, w, h, fill, radius = 24) => {
    ctx.fillStyle = '#1a163a';
    ctx.beginPath();
    ctx.roundRect(x + 7, y + 7, w, h, radius);
    ctx.fill();
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#1a163a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.stroke();
  };

  // Title
  ctx.textAlign = 'center';
  ctx.font = '800 56px Kanit, Prompt, sans-serif';
  ctx.fillStyle = '#1a163a';
  ctx.fillText(t('shareTitle'), 364, 84);
  ctx.fillStyle = '#ff5a36';
  ctx.fillText(t('shareTitle'), 360, 80);

  // Winner Banner
  const w = room.winner || { title: 'Game Over!', reason: '' };
  const bannerFill = w.team === 'civilian' ? '#10b981' : w.team === 'mrwhite' ? '#334155' : '#ef4444';
  drawBox(48, 115, 624, 128, bannerFill);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 38px Kanit, Prompt, sans-serif';
  ctx.fillText(String(w.title || 'Game Over!').slice(0, 30), 360, 174);
  ctx.font = '500 21px Prompt, sans-serif';
  ctx.fillText(`${tf('roundBadge', { n: room.roundNumber })} · ${tf('roomBadge', { code: room.code })}`, 360, 214);

  // Words boxes
  drawBox(48, 270, 298, 126, '#ecfdf5');
  ctx.fillStyle = '#065f46';
  ctx.font = '700 20px Prompt, sans-serif';
  ctx.fillText(t('civWordLabel'), 197, 312);
  ctx.font = '800 34px Kanit, Prompt, sans-serif';
  ctx.fillText(String(room.packInfo?.civilianWord || '-').slice(0, 16), 197, 362);

  drawBox(374, 270, 298, 126, '#fef2f2');
  ctx.fillStyle = '#991b1b';
  ctx.font = '700 20px Prompt, sans-serif';
  ctx.fillText(t('impWordLabel'), 523, 312);
  ctx.font = '800 34px Kanit, Prompt, sans-serif';
  ctx.fillText(String(room.packInfo?.imposterWord || '-').slice(0, 16), 523, 362);

  // Leaderboard (Top 5)
  drawBox(48, 424, 624, 444, '#ffffff');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1a163a';
  ctx.font = '800 26px Kanit, Prompt, sans-serif';
  ctx.fillText(t('scoreTableTitle'), 80, 474);

  const ranked = [...room.players].sort((a, b) => b.score - a.score).slice(0, 5);
  const medals = ['🥇', '🥈', '🥉', '4.', '5.'];
  ranked.forEach((p, idx) => {
    const ry = 502 + idx * 68;
    ctx.fillStyle = p.role === 'imposter' ? '#fef2f2' : p.role === 'mrwhite' ? '#f1f5f9' : '#f8fafc';
    ctx.strokeStyle = '#1a163a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(76, ry, 568, 54, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1a163a';
    ctx.font = '700 22px Kanit, Prompt, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${medals[idx]} ${p.avatar || ''} ${p.name}`, 96, ry + 35);

    ctx.textAlign = 'right';
    const pts = w.pointsAwarded?.[p.id] || 0;
    ctx.fillText(`${p.score} ${t('ptsUnit')}${pts > 0 ? ` (+${pts})` : ''}`, 624, ry + 35);
  });

  // Footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#524d73';
  ctx.font = '600 18px Prompt, sans-serif';
  ctx.fillText(t('shareFooter'), 360, 918);

  canvas.toBlob(async (blob) => {
    if (!blob) return;
    const file = new File([blob], `whos-sus-round-${room.roundNumber}.png`, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title: t('shareTitle'), files: [file] });
        return;
      } catch (_) {}
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `whos-sus-round-${room.roundNumber}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast(t('toastSavedCard'));
  }, 'image/png');
}

// ==========================================
// Secret Card Hold-to-Peek
// ==========================================
function initSecretCard() {
  const card = $('#secret-card');
  const startPeek = (e) => {
    e.preventDefault();
    if (!card.classList.contains('peeking')) {
      card.classList.add('peeking');
      playSound('peek');
      if (state.tutorial.active && !state.tutorial.peeked) {
        state.tutorial.peeked = true;
        updateTutorialCoach(state.room);
      }
    }
  };
  const endPeek = () => {
    if (card.classList.contains('peeking')) {
      card.classList.remove('peeking');
      playSound('unpeek');
    }
  };

  card.addEventListener('pointerdown', startPeek);
  window.addEventListener('pointerup', endPeek);
  window.addEventListener('pointercancel', endPeek);
  card.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ==========================================
// Render Lobby
// ==========================================
function renderLobby(room) {
  showScreen('lobby');
  const isHost = Boolean(room.me?.isHost);

  $('#lobby-room-code').textContent = room.code;
  $('#lobby-player-count').textContent = room.players.length;
  $('#host-only-badge').textContent = isHost ? t('hostBadgeYou') : t('hostBadgeOther');
  const aiSt = room.aiStatus || {};
  $('#ai-status-pill').textContent = !room.aiConfigured
    ? t('aiFallback')
    : aiSt.healthy === false
    ? `⚠️ 9router (${aiSt.lastError || 'err'}) · ${t('aiFallbackShort')}`
    : t('aiReady');

  $('#lobby-players').innerHTML = room.players
    .map((p) => {
      const isMe = p.id === room.me?.id;
      const tags = [];
      if (p.isBot) tags.push(t('tagBot'));
      if (p.isHost) tags.push(t('tagHost'));
      if (isMe) tags.push(t('tagYou'));
      if (p.score > 0) tags.push(`⭐ ${p.score}`);
      if (!p.connected) tags.push(t('tagOffline'));
      const canKick = isHost && !p.isHost;
      return `
        <div class="player-chip ${isMe ? 'is-me' : ''} ${p.isBot ? 'is-bot' : ''} ${p.connected ? '' : 'offline'}">
          <div class="player-avatar">${escapeHtml(p.avatar)}</div>
          <div class="player-meta">
            <div class="player-name">${escapeHtml(p.name)}</div>
            <div class="player-sub">${tags.join(' · ') || t('tagReady')}</div>
          </div>
          ${canKick ? `<button class="kick-btn" data-kick="${escapeHtml(p.id)}" title="Kick">✕</button>` : ''}
        </div>
      `;
    })
    .join('');

  $$('.kick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('kick_player', { targetId: btn.dataset.kick });
    });
  });

  // Bot controls visibility (host only)
  const botCount = room.players.filter((p) => p.isBot).length;
  $('#bot-controls').classList.toggle('hidden', !isHost);
  $('#val-bot-count').textContent = botCount;
  $('#bot-mode-hint').textContent =
    botCount === 0
      ? t('botHintZero')
      : tf('botHintN', { n: botCount });
  $('#btn-bot-minus').disabled = !isHost || botCount <= 0;
  $('#btn-bot-plus').disabled = !isHost || botCount >= 5;
  $('#btn-humans-only').classList.toggle('hidden', botCount === 0);
  $('#btn-fill-bots').classList.toggle('hidden', room.players.length >= 4);

  // Mode
  $('#mode-simple').classList.toggle('active', room.settings.mode === 'simple');
  $('#mode-full').classList.toggle('active', room.settings.mode === 'full');
  $('#full-mode-options').classList.toggle('hidden', room.settings.mode !== 'full');

  $('#val-imposter').textContent = room.settings.imposterCount;
  $('#val-mrwhite').textContent = room.settings.mrWhiteCount;
  $$('.step-btn').forEach((b) => (b.disabled = !isHost));

  $('#select-turn-seconds').value = String(room.settings.turnSeconds);
  $('#select-turn-seconds').disabled = !isHost;
  $('#check-imposter-first').checked = Boolean(room.settings.allowImposterFirst);
  $('#check-imposter-first').disabled = !isHost;
  if ($('#check-public-room')) {
    $('#check-public-room').checked = Boolean(room.settings.isPublic);
    $('#check-public-room').disabled = !isHost;
  }

  if ($('#select-room-lang')) {
    $('#select-room-lang').value = room.settings.lang || 'en';
    $('#select-room-lang').disabled = !isHost;
  }
  if (room.settings.lang && room.settings.lang !== state.packsLang) {
    loadPacks(room.settings.lang).then(() => {
      if (state.room?.phase === 'lobby') renderLobby(state.room);
    });
  }

  const selectedSet = new Set(room.settings.selectedPacks);
  $('#packs-grid').innerHTML = state.packs
    .map((p) => {
      const active = selectedSet.has(p.id) && !room.settings.useCustomOnly;
      return `
        <button type="button" class="pack-pill ${active ? 'selected' : ''}" data-pack="${p.id}">
          <span>${p.emoji}</span>
          <span>${escapeHtml(p.name)}</span>
          <span class="pack-count">(${p.count})</span>
        </button>
      `;
    })
    .join('');

  $$('.pack-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isHost) return showToast(t('toastHostOnly'));
      const id = btn.dataset.pack;
      const next = new Set(room.settings.selectedPacks);
      if (next.has(id)) {
        if (next.size > 1) next.delete(id);
        else return showToast(t('toastPickOnePack'));
      } else {
        next.add(id);
      }
      playSound('pop');
      socket.emit('update_settings', { selectedPacks: Array.from(next), useCustomOnly: false });
    });
  });

  $('#custom-count').textContent = room.customPairCount;
  $('#custom-controls').classList.toggle('hidden', room.customPairCount === 0);
  $('#check-custom-only').checked = Boolean(room.settings.useCustomOnly);
  $('#check-custom-only').disabled = !isHost;
  $('#btn-clear-custom').classList.toggle('hidden', !isHost);

  const connectedCount = room.players.filter((p) => p.connected).length;
  $('#btn-start-game').classList.toggle('hidden', !isHost);
  $('#waiting-host-msg').classList.toggle('hidden', isHost);
  $('#btn-start-game').disabled = connectedCount < 3;
  $('#btn-start-game').textContent =
    connectedCount < 3
      ? `(${connectedCount}/3)`
      : room.settings.mode === 'simple'
      ? t('btnStartSimple')
      : t('btnStartFull');
}

// ==========================================
// Render Chat & Clue Feed
// ==========================================
function renderChatFeed(room) {
  const feed = $('#chat-feed');
  if (!feed) return;
  const msgs = room.chat || [];
  if (msgs.length === 0) {
    feed.innerHTML = `<div class="chat-empty">${escapeHtml(t('chatEmpty'))}</div>`;
    return;
  }

  feed.innerHTML = msgs
    .map((m) => {
      const badge =
        m.type === 'clue'
          ? `<span class="chat-tag">${escapeHtml(t('chatTagClue'))}</span>`
          : m.type === 'vote'
          ? `<span class="chat-tag vote-tag">${escapeHtml(t('chatTagVote'))}</span>`
          : '';
      const replyHtml = m.replyTo
        ? `<div class="chat-reply-quote">↩️ <strong>${escapeHtml(m.replyTo.name)}</strong>: ${escapeHtml(m.replyTo.text)}</div>`
        : '';
      return `
        <div class="chat-msg type-${m.type}">
          <div class="chat-msg-head">
            <div class="chat-sender">
              <span>${escapeHtml(m.avatar || '💬')}</span>
              <span>${escapeHtml(m.name)}</span>
              ${badge}
            </div>
            <div class="chat-msg-actions">
              ${
                m.type !== 'gm'
                  ? `<button type="button" class="btn-speak-mini btn-reply-mini" data-reply-id="${escapeHtml(m.id)}" data-reply-pid="${escapeHtml(m.playerId)}" data-reply-name="${escapeHtml(m.name)}" data-reply-text="${escapeHtml(m.text)}" title="Reply">↩️</button>`
                  : ''
              }
              <button type="button" class="btn-speak-mini btn-tts-mini" data-speak="${escapeHtml(m.text)}" data-speaker="${escapeHtml(m.playerId)}" title="Listen">🔊</button>
            </div>
          </div>
          ${replyHtml}
          <div>${escapeHtml(m.text)}</div>
        </div>
      `;
    })
    .join('');

  feed.scrollTop = feed.scrollHeight;

  feed.querySelectorAll('.btn-tts-mini').forEach((btn) => {
    btn.addEventListener('click', () => {
      speakThai(btn.dataset.speak, btn.dataset.speaker, true);
    });
  });

  feed.querySelectorAll('.btn-reply-mini').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.replyTo = {
        id: btn.dataset.replyId,
        playerId: btn.dataset.replyPid,
        name: btn.dataset.replyName,
        text: btn.dataset.replyText,
      };
      $('#reply-preview-name').textContent = state.replyTo.name;
      $('#reply-preview-body').textContent = state.replyTo.text;
      $('#reply-preview')?.classList.remove('hidden');
      $('#input-chat')?.focus();
      playSound('pop');
    });
  });
}

// ==========================================
// Render Game Screen
// ==========================================
function renderGame(room) {
  showScreen('game');
  const isHost = Boolean(room.me?.isHost);
  const me = room.me;

  $('#game-room-badge').textContent = tf('roomBadge', { code: room.code });
  $('#game-round-badge').textContent = tf('roundBadge', { n: room.roundNumber });
  $('#btn-game-lobby').textContent = isHost ? t('btnLobbyHost') : t('btnLobbyLeave');

  if (room.packInfo) {
    $('#game-pack-chip').textContent = `${room.packInfo.packEmoji} ${room.packInfo.packName}`;
  }
  const rc = room.roleCounts;
  const roleParts = [];
  if (rc.imposterCount > 0) roleParts.push(tf('roleCountImp', { n: rc.imposterCount }));
  if (rc.mrWhiteCount > 0) roleParts.push(`🕵️ ${rc.mrWhiteCount} Mr.White`);
  $('#game-roles-chip').textContent = roleParts.join(' · ');

  const hideSecretCard = room.phase === 'simple_reveal' || room.phase === 'full_gameover';
  $('#secret-card-wrap').classList.toggle('hidden', hideSecretCard);

  if (!hideSecretCard && me) {
    const card = $('#secret-card');
    card.classList.toggle('is-mrwhite', Boolean(me.isMrWhite));
    if (me.isMrWhite) {
      $('#secret-role-hint').textContent = t('secretRoleHint');
      $('#secret-word-text').textContent = '🕵️ Mr. White';
      $('#secret-tip').textContent = t('secretTipMrWhite');
    } else {
      $('#secret-role-hint').textContent = t('secretWordHint');
      $('#secret-word-text').textContent = me.word || '...';
      $('#secret-tip').textContent = t('secretTipNormal');
    }
  }

  updateTutorialCoach(room);

  clearInterval(state.timerInterval);
  state.timerInterval = null;

  const panel = $('#phase-panel');
  if (room.phase === 'simple_play') {
    renderSimplePlay(panel, room, isHost);
  } else if (room.phase === 'simple_reveal') {
    renderSimpleReveal(panel, room, isHost);
  } else if (room.phase === 'full_speaking') {
    renderFullSpeaking(panel, room, isHost);
  } else if (room.phase === 'full_voting') {
    renderFullVoting(panel, room, isHost);
  } else if (room.phase === 'full_mrwhite_guess') {
    renderMrWhiteGuess(panel, room);
  } else if (room.phase === 'full_vote_result') {
    renderVoteResult(panel, room, isHost);
  } else if (room.phase === 'full_gameover') {
    renderGameOver(panel, room, isHost);
  }

  renderChatFeed(room);
  updateUnifiedChatBar(room);
}

function updateUnifiedChatBar(room) {
  const card = $('#chat-card');
  const input = $('#input-chat');
  const btn = $('#btn-send-chat');
  if (!card || !input || !btn) return;

  const isMyFullClueTurn =
    room.phase === 'full_speaking' && room.currentSpeakerId === room.me?.id && !room.me?.eliminated;
  const isSimpleClue = room.phase === 'simple_play' && !room.me?.eliminated;

  card.classList.toggle('is-clue-turn', isMyFullClueTurn);

  if (isMyFullClueTurn) {
    input.placeholder = t('chatPlaceholderTurn');
    btn.textContent = t('btnSendClue');
    btn.classList.remove('btn-secondary');
    btn.classList.add('btn-primary');
  } else if (isSimpleClue) {
    input.placeholder = t('chatPlaceholderSimple');
    btn.textContent = t('btnSendClue');
    btn.classList.remove('btn-secondary');
    btn.classList.add('btn-primary');
  } else {
    input.placeholder = t('chatPlaceholderFree');
    btn.textContent = t('btnSendChat');
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-secondary');
  }
}

function renderSimplePlay(panel, room, isHost) {
  const starter = room.players.find((p) => p.id === room.starterPlayerId);
  const thinkingBot = room.players.find((p) => p.id === room.botThinkingId);

  panel.innerHTML = `
    <div class="card spotlight-card">
      <div class="spotlight-label">${escapeHtml(t('simpleStarterLabel'))}</div>
      <div class="spotlight-player">
        <span>${escapeHtml(starter?.avatar || '🎲')}</span>
        <span>${escapeHtml(starter?.name || '-')}</span>
      </div>
      <p style="margin:4px 0 10px; font-size:0.86rem; color:var(--ink-muted);">
        ${escapeHtml(t('simpleStarterTip'))}
      </p>
      ${
        thinkingBot
          ? `<div class="bot-thinking-banner">${escapeHtml(tf('botThinking', { name: thinkingBot.name }))}</div>`
          : ''
      }
      ${
        isHost
          ? `<button id="btn-reroll-starter" class="btn btn-sm btn-ghost" style="margin-top:10px;">${escapeHtml(t('btnRerollStarter'))}</button>`
          : ''
      }
    </div>

    <div class="card">
      <div class="card-header">
        <h2>${escapeHtml(tf('playersInRound', { n: room.players.length }))}</h2>
      </div>
      <div class="players-grid">
        ${room.players
          .map(
            (p) => `
          <div class="player-chip ${p.id === room.starterPlayerId ? 'is-me' : ''} ${p.isBot ? 'is-bot' : ''}">
            <div class="player-avatar">${escapeHtml(p.avatar)}</div>
            <div class="player-meta">
              <div class="player-name">${escapeHtml(p.name)}</div>
              <div class="player-sub">${p.id === room.starterPlayerId ? escapeHtml(t('tagFirstSpeaker')) : p.isBot ? escapeHtml(t('tagBot')) : escapeHtml(t('tagPlaying'))}</div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>

      ${
        isHost
          ? `
        <div class="action-stack">
          <button id="btn-simple-reveal" class="btn btn-primary btn-block btn-lg">${escapeHtml(t('btnSimpleReveal'))}</button>
        </div>`
          : `<div class="waiting-banner" style="margin-top:14px;">${escapeHtml(t('waitingSimpleReveal'))}</div>`
      }
    </div>
  `;

  $('#btn-reroll-starter')?.addEventListener('click', () => {
    playSound('pop');
    socket.emit('reroll_starter');
  });
  $('#btn-simple-reveal')?.addEventListener('click', () => {
    playSound('reveal');
    socket.emit('simple_reveal');
  });
}

function renderSimpleReveal(panel, room, isHost) {
  const sorted = [...room.players].sort((a, b) => {
    const order = { imposter: 0, mrwhite: 1, civilian: 2 };
    return (order[a.role] ?? 3) - (order[b.role] ?? 3);
  });

  panel.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2>${escapeHtml(tf('revealTitle', { n: room.roundNumber }))}</h2>
      </div>
      <div class="reveal-words-box">
        <div class="reveal-word-pill civ">
          <div class="label">${escapeHtml(t('civWordLabel'))}</div>
          <div class="word">${escapeHtml(room.packInfo?.civilianWord || '-')}</div>
        </div>
        <div class="reveal-word-pill imp">
          <div class="label">${escapeHtml(t('impWordLabel'))}</div>
          <div class="word">${escapeHtml(room.packInfo?.imposterWord || '-')}</div>
        </div>
      </div>

      <div class="reveal-list">
        ${sorted
          .map(
            (p) => `
          <div class="reveal-row role-${p.role}">
            <div class="reveal-row-left">
              <span style="font-size:1.4rem;">${escapeHtml(p.avatar)}</span>
              <div>
                <div style="font-weight:700;">${escapeHtml(p.name)}</div>
                <div style="font-size:0.78rem; color:var(--ink-muted);">
                  ${p.word ? escapeHtml(tf('gotWord', { w: p.word })) : escapeHtml(t('noWord'))}
                </div>
              </div>
            </div>
            <span class="role-badge ${p.role}">${roleLabelThai(p.role)}</span>
          </div>
        `
          )
          .join('')}
      </div>

      ${
        isHost
          ? `
        <div class="action-stack">
          <button id="btn-spin-penalty" class="btn btn-yellow btn-block">${escapeHtml(t('btnSpinPenalty'))}</button>
          <button id="btn-next-round" class="btn btn-primary btn-block btn-lg">${escapeHtml(t('btnNextRound'))}</button>
          <button id="btn-to-lobby" class="btn btn-ghost btn-block">${escapeHtml(t('btnBackLobby'))}</button>
        </div>`
          : `<div class="waiting-banner" style="margin-top:14px;">${escapeHtml(t('waitingNextRound'))}</div>`
      }
      <div id="penalty-slot"></div>
    </div>
  `;

  if (state.lastPenalty) renderPenaltyBanner(state.lastPenalty);
  $('#btn-spin-penalty')?.addEventListener('click', () => {
    playSound('pop');
    socket.emit('spin_penalty', {}, (res) => {
      if (res.error) showToast(res.error);
    });
  });

  $('#btn-next-round')?.addEventListener('click', () => {
    playSound('deal');
    socket.emit('start_game', {}, (res) => {
      if (res.error) showToast(res.error);
    });
  });
  $('#btn-to-lobby')?.addEventListener('click', () => socket.emit('back_to_lobby'));
}

function renderFullSpeaking(panel, room, isHost) {
  const speaker = room.players.find((p) => p.id === room.currentSpeakerId);
  const isMyTurn = room.me?.id === room.currentSpeakerId;
  const isBotTurn = Boolean(speaker?.isBot);
  const canAdvance = isHost || isMyTurn;
  const totalSec = Number(room.settings.turnSeconds) || 0;

  panel.innerHTML = `
    <div class="card spotlight-card">
      <div class="spotlight-label">${escapeHtml(tf('speakingTitle', { n: room.subRound }))}</div>
      <div class="spotlight-player">
        <span>${escapeHtml(speaker?.avatar || '🎤')}</span>
        <span>${escapeHtml(speaker?.name || '-')}</span>
      </div>
      ${
        isBotTurn
          ? `<div class="bot-thinking-banner">${escapeHtml(tf('botThinking', { name: speaker?.name || 'Bot' }))}</div>`
          : isMyTurn
          ? `<div class="my-turn-badge">${escapeHtml(t('myTurnBadge'))}</div>`
          : `<div style="color:var(--ink-muted); font-size:0.86rem;">${escapeHtml(t('listenTip'))}</div>`
      }

      ${
        totalSec > 0 && !isBotTurn
          ? `
        <div class="timer-bar-wrap">
          <div id="timer-bar-fill" class="timer-bar-fill"></div>
        </div>
        <div id="timer-text" class="timer-text">${totalSec} ${escapeHtml(t('secUnit'))}</div>
      `
          : ''
      }

      <div class="order-list">
        ${room.speakingOrder
          .map((pid, idx) => {
            const p = room.players.find((x) => x.id === pid);
            const cls =
              idx < room.currentSpeakerIndex
                ? 'done'
                : idx === room.currentSpeakerIndex
                ? 'active'
                : '';
            return `<span class="order-chip ${cls}">${idx + 1}. ${escapeHtml(p?.name || '')}</span>`;
          })
          .join('')}
      </div>

      <div class="action-stack">
        ${
          isMyTurn && !room.me?.isMrWhite
            ? `<button id="btn-ai-hint" class="btn btn-purple btn-block btn-sm">${escapeHtml(t('btnAiHint'))}</button>
               <div id="private-hint-box" class="hint-box hidden"></div>`
            : ''
        }
        ${
          canAdvance && !isBotTurn
            ? `<button id="btn-next-speaker" class="btn btn-ghost btn-block btn-sm">
                ${
                  room.currentSpeakerIndex + 1 < room.speakingOrder.length
                    ? escapeHtml(t('btnDoneSpeakingNext'))
                    : escapeHtml(t('btnDoneSpeakingVote'))
                }
              </button>`
            : ''
        }
        ${
          isHost
            ? `<button id="btn-skip-to-vote" class="btn btn-yellow btn-block btn-sm">${escapeHtml(t('btnSkipToVote'))}</button>`
            : ''
        }
      </div>
    </div>
  `;

  $('#btn-ai-hint')?.addEventListener('click', () => {
    const btn = $('#btn-ai-hint');
    btn.disabled = true;
    btn.textContent = t('btnAiHintLoading');
    socket.emit('request_hint', {}, (res) => {
      if (res.error) {
        showToast(res.error);
        btn.textContent = t('btnAiHintUsed');
        return;
      }
      playSound('peek');
      const box = $('#private-hint-box');
      if (box) {
        box.textContent = tf('aiHintResult', { hint: res.hint });
        box.classList.remove('hidden');
      }
      btn.textContent = t('btnAiHintUsed');
    });
  });

  $('#btn-next-speaker')?.addEventListener('click', () => {
    playSound('pop');
    socket.emit('next_speaker');
  });
  $('#btn-skip-to-vote')?.addEventListener('click', () => {
    playSound('pop');
    socket.emit('start_voting');
  });

  if (totalSec > 0 && room.turnEndsAt && !isBotTurn) {
    let lastTickSec = -1;
    const updateTimer = () => {
      const leftMs = Math.max(0, room.turnEndsAt - Date.now());
      const leftSec = Math.ceil(leftMs / 1000);
      const pct = Math.max(0, Math.min(100, (leftMs / (totalSec * 1000)) * 100));
      const fill = $('#timer-bar-fill');
      const text = $('#timer-text');
      if (fill) {
        fill.style.width = `${pct}%`;
        fill.classList.toggle('urgent', leftSec > 0 && leftSec <= 5);
      }
      if (text) {
        text.textContent = leftSec > 0 ? tf('leftSec', { s: leftSec }) : t('timesUp');
        text.classList.toggle('urgent', leftSec > 0 && leftSec <= 5);
      }
      if (leftSec > 0 && leftSec <= 10 && leftSec !== lastTickSec) {
        lastTickSec = leftSec;
        playSound(leftSec <= 3 ? 'tick_urgent' : 'tick');
      }
    };
    updateTimer();
    state.timerInterval = setInterval(updateTimer, 200);
  }
}

function renderFullVoting(panel, room, isHost) {
  const alive = room.players.filter((p) => !p.eliminated);
  const votedCount = alive.filter((p) => p.hasVoted).length;
  const myVote = room.me?.myVote;
  const amEliminated = Boolean(room.me?.eliminated);

  panel.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2>${escapeHtml(t('voteTitle'))}</h2>
        <span class="hint-pill">${escapeHtml(tf('votedCount', { v: votedCount, t: alive.length }))}</span>
      </div>
      <p style="margin:0 0 8px; font-size:0.86rem; color:var(--ink-muted);">
        ${
          amEliminated
            ? escapeHtml(t('eliminatedWait'))
            : escapeHtml(t('voteTip'))
        }
      </p>

      <div class="vote-grid">
        ${alive
          .map((p) => {
            const isMe = p.id === room.me?.id;
            const selected = myVote === p.id;
            return `
              <button
                type="button"
                class="vote-card ${selected ? 'selected' : ''}"
                data-vote="${escapeHtml(p.id)}"
                ${amEliminated ? 'disabled' : ''}
              >
                <div class="vote-avatar">${escapeHtml(p.avatar)}</div>
                <div class="vote-name">${escapeHtml(p.name)}${isMe ? ` (${escapeHtml(t('tagYou'))})` : ''}</div>
                <div style="font-size:0.74rem; opacity:0.8;">${p.hasVoted ? escapeHtml(t('votedBadge')) : escapeHtml(t('thinkingBadge'))}</div>
              </button>
            `;
          })
          .join('')}
      </div>

      ${
        isHost
          ? `<button id="btn-close-vote" class="btn btn-yellow btn-block">${escapeHtml(t('btnCloseVote'))}</button>`
          : ''
      }
    </div>
  `;

  $$('.vote-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSound('vote');
      socket.emit('cast_vote', { targetId: btn.dataset.vote }, (res) => {
        if (res.error) return showToast(res.error);
        if (state.tutorial.active) {
          state.tutorial.voted = true;
          updateTutorialCoach(state.room);
        }
      });
    });
  });

  $('#btn-close-vote')?.addEventListener('click', () => {
    playSound('reveal');
    socket.emit('close_voting');
  });
}

function renderMrWhiteGuess(panel, room) {
  const target = room.players.find((p) => p.id === room.mrWhiteGuessTarget);
  const isMe = room.me?.id === room.mrWhiteGuessTarget;

  panel.innerHTML = `
    <div class="card spotlight-card">
      <div class="spotlight-label">${escapeHtml(t('mrWhiteCaught'))}</div>
      <div class="spotlight-player">
        <span>${escapeHtml(target?.avatar || '🕵️')}</span>
        <span>${escapeHtml(target?.name || '')}</span>
      </div>
      <p style="font-size:0.9rem; color:var(--ink-muted); margin:6px 0 14px;">
        ${t('mrWhiteChance')}
      </p>

      ${
        isMe
          ? `
        <div class="action-stack">
          <input id="input-mrwhite-guess" type="text" class="input-lg" placeholder="${escapeHtml(t('mrWhitePlaceholder'))}" autocomplete="off" />
          <button id="btn-submit-guess" class="btn btn-primary btn-block btn-lg">${escapeHtml(t('btnSubmitGuess'))}</button>
        </div>
      `
          : `<div class="waiting-banner">${escapeHtml(tf('waitingMrWhite', { name: target?.name || 'Mr. White' }))}</div>`
      }
    </div>
  `;

  $('#input-mrwhite-guess')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-submit-guess')?.click();
  });

  $('#btn-submit-guess')?.addEventListener('click', () => {
    const guess = $('#input-mrwhite-guess').value.trim();
    if (!guess) return showToast(t('toastNeedGuess'));
    playSound('reveal');
    socket.emit('mrwhite_guess', { guess }, (res) => {
      if (res.error) showToast(res.error);
    });
  });
}

function renderVoteResult(panel, room, isHost) {
  const res = room.lastEliminated;
  const votersHtml = Object.entries(res?.votersByTarget || {})
    .filter(([, voters]) => voters.length > 0)
    .map(([targetId, voters]) => {
      const target = room.players.find((p) => p.id === targetId);
      return `<div style="font-size:0.84rem; margin-top:4px;">
        <strong>${escapeHtml(target?.name || '?')}</strong> (${escapeHtml(tf('votesLabel', { n: voters.length }))}):
        <span style="color:var(--ink-muted);">${voters.map(escapeHtml).join(', ')}</span>
      </div>`;
    })
    .join('');

  panel.innerHTML = `
    <div class="card">
      ${
        res?.wasTie
          ? `
        <div style="text-align:center; padding:8px 0;">
          <div style="font-size:2.4rem;">⚖️</div>
          <h2 style="margin:4px 0;">${escapeHtml(t('voteTiedTitle'))}</h2>
          <p style="margin:0; font-size:0.88rem; color:var(--ink-muted);">${escapeHtml(t('voteTiedDesc'))}</p>
        </div>
      `
          : `
        <div style="text-align:center; padding:8px 0;">
          <div style="font-size:2.6rem;">${escapeHtml(res?.avatar || '👋')}</div>
          <h2 style="margin:4px 0;">${escapeHtml(tf('eliminatedTitle', { name: res?.name || '' }))}</h2>
          <div style="margin:8px 0;">
            <span class="role-badge ${res?.role}">${roleLabelThai(res?.role)}</span>
          </div>
          ${
            res?.mrWhiteGuessed
              ? `<p style="font-size:0.86rem; color:var(--danger); margin:6px 0 0;">
                  ${escapeHtml(tf('mrWhiteGuessedWrong', { guess: res.mrWhiteGuessed }))}
                </p>`
              : ''
          }
        </div>
      `
      }

      ${votersHtml ? `<div style="margin-top:12px; padding-top:10px; border-top:1px dashed var(--border);">${votersHtml}</div>` : ''}

      ${
        isHost
          ? `
        <div class="action-stack">
          <button id="btn-continue-game" class="btn btn-primary btn-block btn-lg">${escapeHtml(t('btnContinueGame'))}</button>
        </div>`
          : `<div class="waiting-banner" style="margin-top:14px;">${escapeHtml(t('waitingContinue'))}</div>`
      }
    </div>
  `;

  $('#btn-continue-game')?.addEventListener('click', () => {
    playSound('pop');
    socket.emit('continue_game');
  });
}

function shareChallengeResult(room) {
  const w = room.winner || { title: "Who's Sus?" };
  const me = room.players.find((p) => p.id === state.sessionId);
  const myPts = me?.score ?? 0;
  const grid = room.players
    .map((p) => (p.role === 'imposter' || p.role === 'mrwhite' ? '🟥' : '🟩'))
    .join('');
  const url = `${window.location.origin}/`;
  const text = [
    `🕵️ Who's Sus? · ${tf('roundBadge', { n: room.roundNumber || 1 })}`,
    `${me?.avatar || '🦊'} ${me?.name || state.name || 'Player'} · 🏆 ${myPts} ${t('ptsUnit')}`,
    `${w.title}`,
    grid,
    `${t('shareChallengeLine')}\n${url}`,
  ].join('\n');

  if (navigator.share) {
    navigator.share({ title: "Who's Sus?", text, url }).catch(() => {});
    return;
  }
  navigator.clipboard?.writeText(text).then(
    () => showToast(t('toastChallengeCopied')),
    () => showToast(t('toastChallengeCopied'))
  );
}

function renderGameOver(panel, room, isHost) {
  const w = room.winner || { team: 'civilian', title: 'Game Over!', reason: '', pointsAwarded: {} };
  const ranked = [...room.players].sort((a, b) => b.score - a.score);
  const medals = ['🥇', '🥈', '🥉'];

  panel.innerHTML = `
    <div class="winner-banner ${w.team}">
      <h2>${escapeHtml(w.title)}</h2>
      <p>${escapeHtml(w.reason)}</p>
    </div>

    <div class="card">
      <div class="reveal-words-box">
        <div class="reveal-word-pill civ">
          <div class="label">${escapeHtml(t('civWordLabel'))}</div>
          <div class="word">${escapeHtml(room.packInfo?.civilianWord || '-')}</div>
        </div>
        <div class="reveal-word-pill imp">
          <div class="label">${escapeHtml(t('impWordLabel'))}</div>
          <div class="word">${escapeHtml(room.packInfo?.imposterWord || '-')}</div>
        </div>
      </div>

      <div class="card-header">
        <h2>${escapeHtml(t('scoreTableTitle'))}</h2>
      </div>
      ${
        Array.isArray(w.awards) && w.awards.length > 0
          ? `<div class="awards-box">
              <div class="awards-title">${escapeHtml(t('awardsTitle'))}</div>
              <div class="awards-grid">
                ${w.awards
                  .map(
                    (a) => `<div class="award-pill">
                      <span style="font-size:1.35rem;">${escapeHtml(a.avatar || '🏅')}</span>
                      <div style="min-width:0;">
                        <div class="award-badge">${escapeHtml(a.badge)}</div>
                        <div class="award-name">${escapeHtml(a.name)}</div>
                      </div>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }
      <div class="reveal-list">
        ${ranked
          .map((p, idx) => {
            const pts = w.pointsAwarded?.[p.id] || 0;
            const reasonText = w.scoreReasons?.[p.id] || '';
            return `
              <div class="reveal-row role-${p.role}">
                <div class="reveal-row-left">
                  <span style="font-size:1.15rem; width:24px; text-align:center;">${medals[idx] || idx + 1}</span>
                  <span style="font-size:1.35rem;">${escapeHtml(p.avatar)}</span>
                  <div>
                    <div style="font-weight:700;">${escapeHtml(p.name)}</div>
                    <div style="font-size:0.75rem; color:var(--ink-muted);">
                      ${roleLabelThai(p.role)}${p.word ? ` · "${escapeHtml(p.word)}"` : ''}
                    </div>
                  </div>
                </div>
                <div style="text-align:right;">
                  <div style="font-family:'Kanit',sans-serif; font-weight:800; font-size:1.05rem;">${p.score} ${escapeHtml(t('ptsUnit'))}</div>
                  ${
                    pts > 0
                      ? `<div style="font-size:0.72rem; color:var(--mint-dark); font-weight:700;">+${pts} ${escapeHtml(reasonText)}</div>`
                      : reasonText
                      ? `<div style="font-size:0.72rem; color:var(--ink-muted);">${escapeHtml(reasonText)}</div>`
                      : ''
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <div class="action-stack">
        <button id="btn-share-challenge" class="btn btn-primary btn-block">${escapeHtml(t('btnShareChallenge'))}</button>
        <button id="btn-share-card" class="btn btn-mint btn-block">${escapeHtml(t('btnShareCard'))}</button>
      </div>
      <div class="donate-aftergame-box">
        <div class="donate-aftergame-text">${escapeHtml(t('afterGameTipText'))}</div>
        <button id="btn-aftergame-donate" type="button" class="btn btn-sm btn-yellow">${escapeHtml(t('btnDonateOpen'))}</button>
      </div>
      <div id="penalty-slot"></div>

      ${
        isHost
          ? `
        <div class="action-stack">
          <button id="btn-spin-penalty" class="btn btn-yellow btn-block">${escapeHtml(t('btnSpinPenalty'))}</button>
          <button id="btn-play-again" class="btn btn-primary btn-block btn-lg">${escapeHtml(t('btnPlayAgain'))}</button>
          <button id="btn-gameover-lobby" class="btn btn-ghost btn-block">${escapeHtml(t('btnBackLobby'))}</button>
        </div>`
          : `<div class="waiting-banner" style="margin-top:14px;">${escapeHtml(t('waitingHost'))}</div>`
      }
    </div>
  `;

  if (state.lastPenalty) renderPenaltyBanner(state.lastPenalty);
  $('#btn-share-challenge')?.addEventListener('click', () => {
    playSound('pop');
    shareChallengeResult(room);
  });
  $('#btn-share-card')?.addEventListener('click', () => {
    playSound('pop');
    downloadResultCard(room);
  });
  $('#btn-aftergame-donate')?.addEventListener('click', openDonateModal);
  $('#btn-spin-penalty')?.addEventListener('click', () => {
    playSound('pop');
    socket.emit('spin_penalty', {}, (res) => {
      if (res.error) showToast(res.error);
    });
  });

  $('#btn-play-again')?.addEventListener('click', () => {
    playSound('deal');
    socket.emit('start_game', {}, (res) => {
      if (res.error) showToast(res.error);
    });
  });
  $('#btn-gameover-lobby')?.addEventListener('click', () => socket.emit('back_to_lobby'));
}

// ==========================================
// Socket Listeners
// ==========================================
socket.on('room_state', (room) => {
  const prevPhase = state.lastPhase;
  const prevSpeakerId = state.lastSpeakerId;
  const prevPlayerCount = state.room?.players?.length || 0;
  state.room = room;
  state.lastPhase = room.phase;
  state.lastSpeakerId = room.currentSpeakerId;

  // Sync room language to UI if user hasn't forced a different one or when room language changes
  if (room.settings?.lang && room.settings.lang !== state.lang && prevPhase === null) {
    applyUiLanguage(room.settings.lang);
  }
  // Remember played word pair on this device so future rooms avoid repeating it
  if (room.packInfo?.pairKey) {
    rememberPairKey(room.packInfo.pairKey);
  }

  if (prevPhase === 'lobby' && room.phase === 'lobby' && room.players.length > prevPlayerCount) {
    playSound('join');
  }

  if (prevPhase !== room.phase) {
    if (room.phase === 'simple_play' || room.phase === 'full_speaking' || room.phase === 'lobby') {
      state.lastPenalty = null;
    }
    if (room.phase === 'simple_play' || room.phase === 'full_speaking') playSound('deal');
    if (room.phase === 'simple_reveal') {
      playSound('reveal');
      launchConfetti();
    }
    if (room.phase === 'full_gameover') {
      playSound(room.winner?.team === 'civilian' ? 'win_civ' : 'win_imp');
      launchConfetti();
      const myPts = room.winner?.pointsAwarded?.[room.me?.id] || 0;
      recordMyRoundScore(myPts);
    }
    if (room.phase === 'full_vote_result') {
      playSound(room.lastEliminated?.wasTie ? 'tie' : 'eliminated');
    }
    if (room.phase === 'full_mrwhite_guess') {
      playSound('mrwhite');
    }
    if (room.phase === 'full_voting') {
      playSound('myturn');
      showToast(t('toastVotePhase'));
    }
  }

  if (room.phase === 'lobby') {
    renderLobby(room);
  } else {
    renderGame(room);
  }

  // Special attention cue when it becomes YOUR turn to give a clue!
  const isNowMyTurn =
    room.phase === 'full_speaking' &&
    room.currentSpeakerId === room.me?.id &&
    (prevSpeakerId !== room.currentSpeakerId || prevPhase !== room.phase);
  if (isNowMyTurn) {
    playSound('myturn');
    showToast(t('toastYourTurn'));
    setTimeout(() => {
      $('#chat-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('#input-chat')?.focus();
    }, 220);
  }
});

function renderPenaltyBanner(penalty) {
  const slot = $('#penalty-slot');
  if (!slot || !penalty) return;
  slot.innerHTML = `
    <div class="penalty-banner">
      <div class="penalty-title">${escapeHtml(tf('penaltyBanner', { by: penalty.spunBy || 'Host' }))}</div>
      <div class="penalty-text">${escapeHtml(penalty.text)}</div>
    </div>
  `;
}

socket.on('reaction_event', (data) => {
  spawnFloatingReaction(data);
});

socket.on('penalty_event', (data) => {
  state.lastPenalty = data;
  playSound('tie');
  renderPenaltyBanner(data);
});

// Live chat & TTS announcement for incoming clues / AI GM / bot accusations
socket.on('chat_event', (msg) => {
  playSound('chat');
  if (msg.type === 'gm') {
    speakThai(msg.text, 'gm');
  } else if (msg.type === 'clue' && msg.playerId !== state.sessionId) {
    speakThai(tf('ttsClueFmt', { name: msg.name, text: msg.text }), msg.playerId);
  } else if (msg.type === 'vote' && msg.isBot) {
    speakThai(tf('ttsChatFmt', { name: msg.name, text: msg.text }), msg.playerId);
  } else if (msg.type === 'chat' && msg.isBot) {
    speakThai(msg.text, msg.playerId);
  }
});

socket.on('kicked', ({ message }) => {
  state.room = null;
  clearRoomUrl();
  showScreen('home');
  showToast(message || t('toastKicked'));
});

socket.on('connect', () => {
  if (state.room?.code) {
    socket.emit('join_room', {
      code: state.room.code,
      sessionId: state.sessionId,
      name: state.name,
      avatar: state.avatar,
    });
  }
});

// ==========================================
// PWA Install Support (Android/Desktop + iOS)
// ==========================================
let deferredInstallPrompt = null;

const APP_VERSION = 'v35';

function closeTutorialCoach() {
  state.tutorial.active = false;
  $('#tutorial-coach')?.classList.add('hidden');
  ['#secret-card', '#phase-panel', '#chat-card'].forEach((sel) => {
    $(sel)?.classList.remove('tutorial-highlight');
  });
}

function updateTutorialCoach(room) {
  const coach = $('#tutorial-coach');
  if (!coach) return;
  const targets = ['#secret-card', '#phase-panel', '#chat-card'];
  targets.forEach((sel) => $(sel)?.classList.remove('tutorial-highlight'));

  if (!state.tutorial?.active || !room) {
    coach.classList.add('hidden');
    return;
  }

  coach.classList.remove('hidden');
  const skipBtn = $('#btn-tutorial-skip');
  if (skipBtn) skipBtn.textContent = t('tutSkip');
  const doneBtn = $('#btn-tutorial-done');
  if (doneBtn) doneBtn.textContent = t('tutDoneBtn');

  let step = 1;
  const phase = room.phase;
  const isMyTurn = phase === 'full_speaking' && room.currentSpeakerId === state.sessionId;

  if (phase === 'full_gameover' || phase === 'simple_reveal' || phase === 'full_vote_result') {
    step = 5;
  } else if (phase === 'full_voting' || phase === 'full_mrwhite_guess') {
    step = state.tutorial.voted ? 5 : 4;
  } else if (!state.tutorial.peeked) {
    step = 1;
  } else if (isMyTurn && !state.tutorial.clued) {
    step = 3;
  } else {
    step = 2;
  }

  $('#tutorial-step-pill').textContent = tf('tutStepFmt', { n: step });
  $('#tutorial-title').textContent = t(`tut${step}Title`);
  $('#tutorial-body').textContent = t(`tut${step}Body`);
  $('#tutorial-ui-hint').textContent = t(`tut${step}Ui`);

  const honestyEl = $('#tutorial-honesty');
  if (step === 3) {
    honestyEl.textContent = t('tut3Honesty');
    honestyEl.classList.remove('hidden');
  } else {
    honestyEl.classList.add('hidden');
  }

  $('#tutorial-actions').classList.toggle('hidden', step !== 5);

  if (step === 1) $('#secret-card')?.classList.add('tutorial-highlight');
  else if (step === 2 || step === 3 || step === 4) $('#phase-panel')?.classList.add('tutorial-highlight');
}

async function checkAppVersionAndClearCache() {
  try {
    const res = await fetch(`/api/status?_=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!data?.appVersion || data.appVersion === APP_VERSION) return;

    const reloadKey = `ti_reloaded_${data.appVersion}`;
    if (sessionStorage.getItem(reloadKey)) return;
    sessionStorage.setItem(reloadKey, '1');

    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    }
    window.location.reload();
  } catch (_) {}
}

function initPWA() {
  if ('serviceWorker' in navigator) {
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swReloading) return;
      swReloading = true;
      window.location.reload();
    });
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              nw.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
        reg.update().catch(() => {});
      })
      .catch(() => {});
  }

  checkAppVersionAndClearCache();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkAppVersionAndClearCache();
    }
  });

  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  if (isStandalone) return;

  const installCard = $('#install-card');
  const installBtn = $('#btn-install-app');
  const iosModal = $('#modal-ios-install');

  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;

  if (isIOS && installCard) {
    installCard.classList.remove('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (installCard) installCard.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    if (installCard) installCard.classList.add('hidden');
    showToast(t('toastInstalled'));
  });

  installBtn?.addEventListener('click', async () => {
    playSound('pop');
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (outcome === 'accepted') {
        installCard?.classList.add('hidden');
      }
      return;
    }
    if (isIOS) {
      iosModal?.classList.remove('hidden');
      return;
    }
    showToast(t('toastInstallHint'));
  });

  $('#btn-close-ios-install')?.addEventListener('click', () => iosModal?.classList.add('hidden'));
  $('#ios-modal-backdrop')?.addEventListener('click', () => iosModal?.classList.add('hidden'));
}

// Boot
(async function boot() {
  updateAudioIcons();
  initPWA();
  $('#btn-tutorial-skip')?.addEventListener('click', closeTutorialCoach);
  $('#btn-tutorial-done')?.addEventListener('click', closeTutorialCoach);
  await Promise.all([loadPacks(), loadLiveStats()]);
  initHome();
  initLobbyEvents();
  initSecretCard();
})();
