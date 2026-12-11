/**
 * AI-Powered Truth & Dare Engine
 * - Primary: Live AI batch generation (Pollinations OpenAI, zero API key needed)
 * - Background prefetch queue per mode for instant (<5ms) consecutive replies
 * - Secondary: Live TruthOrDareBot API (thousands of verified prompts)
 * - Tertiary: Built-in English & Roman Urdu curated backup pool
 * - Per-chat anti-repeat history ring buffer so questions never repeat
 */

const axios = require('axios');
const https = require('https');
const crypto = require('crypto');
const { resolveBotFunLanguage, detectExplicitLanguageArg } = require('./regionLanguage.cjs');

const ipv4HttpsAgent = new https.Agent({ family: 4, keepAlive: true });

const POLLINATIONS_OPENAI_ENDPOINT = 'https://text.pollinations.ai/openai';
const TRUTH_OR_DARE_API_BASE = 'https://api.truthordarebot.xyz/v1';
const STD_UA = 'MR-ALI-MD-Bot/3.0 (https://github.com/mralimd)';

const VALID_MODES = ['classic', 'funny', 'hard', 'couple', 'urdu'];

const MODE_ALIASES = {
  classic: 'classic',
  normal: 'classic',
  fun: 'classic',
  easy: 'classic',
  pg: 'classic',
  funny: 'funny',
  comedy: 'funny',
  laugh: 'funny',
  meme: 'funny',
  hard: 'hard',
  extreme: 'hard',
  savage: 'hard',
  deep: 'hard',
  spicy: 'hard',
  wild: 'hard',
  couple: 'couple',
  couples: 'couple',
  love: 'couple',
  crush: 'couple',
  romantic: 'couple',
  flirt: 'couple',
  urdu: 'urdu',
  urglish: 'urdu',
  hinglish: 'urdu',
  roman: 'urdu',
  romanurdu: 'urdu',
  desi: 'urdu',
  hindi: 'urdu',
  pk: 'urdu',
  in: 'urdu',
};

const MODE_LABELS = {
  classic: 'Classic',
  funny: 'Funny 😂',
  hard: 'Hard 🔥',
  couple: 'Couple 💘',
  urdu: 'Urglish 🇵🇰🇮🇳',
};

const CREATIVE_THEMES = [
  'phone & WhatsApp habits',
  'secret crushes & awkward texts',
  'childhood & school memories',
  'late-night thoughts & weird habits',
  'friendship loyalty & group drama',
  'social media & selfie secrets',
  'food cravings & funny fails',
  'unpopular opinions & guilty pleasures',
  'voice note challenges & impressions',
  'dream life, money & superpowers',
  'travel stories & embarrassing moments',
  'music taste, movies & celebrity crushes',
  'trust, secrets & honest confessions',
  'spontaneous dares doable right on WhatsApp',
  'college/workplace funny confessions',
  'family jokes & everyday quirks',
];

const FALLBACK_BANK = {
  truth: {
    english: [
      'What is the last message you deleted before sending, and who was it for?',
      'Which contact in your phone would make you panic if someone read your chat with them?',
      'What is the pettiest reason you ever ignored someone’s message?',
      'If everyone in this chat could see your screen time report, which app would embarrass you most?',
      'What is one honest opinion you have about someone here that you have never said out loud?',
      'What is the funniest lie you told to get out of plans?',
      'Who is the last person you stalked on Instagram or WhatsApp status?',
      'What is a secret talent or weird habit nobody in this group knows about?',
      'Have you ever accidentally sent a screenshot of a chat to the exact person in the screenshot?',
      'What is the most impulsive purchase you still secretly regret?',
      'If you had to swap phones with one person in this group for 24 hours, who would you trust most?',
      'What is something you pretend to understand just so you do not look clueless?',
      'Who was your very first crush and do they know about it?',
      'What is the weirdest dream you have had recently?',
      'What is one thing on your bucket list you are afraid to tell people about?',
      'Have you ever muted this group and pretended you did not see the messages?',
      'What is the most awkward voice note you have ever sent by mistake?',
      'What is one rumor about yourself that was actually true?',
      'If you could erase one embarrassing memory from your life forever, which one would it be?',
      'Who in your contacts do you reply to the fastest, no matter how busy you are?',
    ],
    urdu: [
      'Sach batao, aakhri dafa kis ka message seen karke jaan bujh kar ignore kiya tha?',
      'Apne phone me aisi kaunsi chat hai jo agar kisi ne parh li to full scene on ho jaye?',
      'Tumhara sabse pehla crush kaun tha aur kya usay kabhi pata chala?',
      'Aakhri dafa kis ke saath jhoot bol kar plan cancel kiya tha?',
      'Is group me sabse zyada drama queen ya overdramatic banda kaun lagta hai?',
      'Apni zindagi ka sabse embarrassing moment batao jo yaad aake aaj bhi sharam aati hai.',
      'Kya tumne kabhi kisi ka screenshot le kar ghalti se usi ko send kiya hai?',
      'Apne phone ka screen time check karo — sabse zyada kis app par waqt zaya hota hai?',
      'Kisi ek insaan ka naam lo jisko tum 3 baje raat ko bhi call kar sakte ho.',
      'Sach batao, kis cheez ka sabse zyada regret hai abhi tak zindagi me?',
      'Kya tumne kabhi kisi friend ke peechay uski burai ki aur baad me guilty feel hua?',
      'Agar tumhe 1 din ke liye invisible hone ki power mil jaye to sabse pehle kya karoge?',
      'Aakhri baar kis ki Instagram profile ya WhatsApp status chhup kar check kiya tha?',
      'Apna koi aisa secret batao jo is group me kisi ko bhi nahi pata.',
      'Sach batao, kya tumne kabhi is group ko mute karke "busy tha" wala bahana lagaya hai?',
      'Apne ex ya purane crush ka naam liye bina uske baare me sabse ajeeb baat batao.',
      'Tumne zindagi me sabse mehangi cheez kaunsi kharidi jiska baad me pachtawa hua?',
      'Sach batao, kya kabhi kisi ke phone ka password chori se dekhne ki koshish ki hai?',
      'Agar is chat me kisi ek bande ke saath phone 24 ghante exchange karna ho to kisko choose karoge?',
      'Tumhara sabse bada jhoot kaunsa tha jo tumne apne ghar walon se bola aur pakde nahi gaye?',
      'Kaunsa aisa gaana hai jo tum akele me full volume par gaate ho par sab ke samne nahi maante?',
      'Aakhri baar tum kis baat par itna hanse thay ke pet me dard ho gaya tha?',
      'Agar tumhe kal se ek superpower mil jaye to mind-reading chuno ge ya time-travel? Kyun?',
      'Sach batao, kya tumne kabhi kisi ko sirf free khane ya treat ke liye haan bola hai?',
      'Tumhari sabse ajeeb aadat kaunsi hai jo sirf tumhare kareebi logon ko pata hai?',
    ],
  },
  dare: {
    english: [
      'Send a 10-second voice note singing the chorus of the last song you listened to.',
      'Send the 5th photo in your camera roll right now with zero explanation.',
      'Reply to the next 5 messages in this chat using ONLY emojis.',
      'Change your WhatsApp About/Bio to "Professional Overthinker 🧠" for the next 2 hours and send proof.',
      'Write a 4-line dramatic poem praising the person who messaged right before you.',
      'Send a voice note saying the alphabet backwards as fast as you can without stopping.',
      'Type your next 3 messages with your eyes closed and send them without fixing any typos.',
      'Share a screenshot of your most-used emojis list right now.',
      'Send a voice note doing your best movie-trailer voice introducing this group.',
      'Compliment 3 different people in this chat in one overly formal royal paragraph.',
      'Send your battery percentage and the last 3 apps you opened.',
      'Record a 5-second dramatic evil laugh voice note and drop it here.',
      'Speak in third person (using your own name) for your next 5 messages in this chat.',
      'Send a funny selfie making the weirdest face you can pull off right now.',
      'Pick a random sticker from your favorites and explain a fake deep backstory behind it.',
      'Send a voice note trying to sell an imaginary broken pen to the group like a pro salesman.',
      'Text the 3rd person on your recent chats "We need to talk about the ducks 🦆" and share their reply.',
      'Write a heartfelt apology letter to your phone charger for never unplugging it at 100%.',
      'Send a voice note whispering a completely normal sentence as if it is a top-secret mission.',
      'Let the person who ran this command choose your WhatsApp sticker reply for the next 3 messages.',
    ],
    urdu: [
      '10 second ka voice note bhejo jis me apna favourite Urdu/Punjabi/Hindi gaana ga rahe ho 🎤',
      'Agle 5 messages sirf emojis me bhejo — ek bhi lafz likha to dare fail! 😜',
      'Apne phone ke top 6 recent emojis ka screenshot abhi group me bhejo 📱',
      'Apne se upar message karne wale bande ki tareef me 4 line ki shaayari likho ✍️',
      'Aankhein band karke "Main is group ka sabse shareef insaan hoon" type karo aur bina edit kiye bhejo 😂',
      'Ek 5 second ka voice note bhejo jis me movie villain wali hansi hans rahe ho 😈',
      'Apne phone ki battery percentage aur last 3 open ki hui apps sach sach batao 🔋',
      'Agle 10 minute tak har message ke end me "ji huzoor 🫡" lagana lazmi hai.',
      'Ek voice note me is group ki news reporter style me breaking news sunao 📺',
      'Apni gallery ki 4th latest meme ya photo bina kisi explanation ke send karo 📸',
      'Group ke 3 members ko funny nicknames do aur reason bhi batao 🏷️',
      'Ek voice note me 10 se 1 tak ulta ginti fast speed me sunao bina atke ⏱️',
      'Apne WhatsApp About par 1 ghante ke liye "Dared & Survived 🔥" lagao aur screenshot bhejo.',
      'Kisi random sticker ko bhej kar uske peechay ek full filmy kahani banao 🎬',
      'Voice note me ek toote hue charger ko 50,000 rupay me bechne ki full marketing pitch do 💼',
      'Voice note me cricket commentator ban kar apne kamre ka live match commentary sunao 🏏',
      'Apne recent chats me 3rd number wale dost ko "Bhai kal ka plan pakka hai na?" bhejo aur reply dikhao 📩',
      'Agle 5 messages me apna naam le kar third-person me baat karo jaise "Ali ko bhook lagi hai" 😅',
      'Ek voice note me kisi famous drama ya movie ka emotional dialogue full acting ke saath bolo 🎭',
      'Apne phone ke charger se 3 lines ka emotional maafi-nama likho kyunki tum 100% par bhi nahi utarte 🔌',
      'Is chat me kisi ek bande ko bina wajah 2 lines ki royal tareef likho jaise woh badshah ho 👑',
      'Ek voice note me bina hansi roke 3 baar tezi se bolo: "Kacha papad pakka papad" 👅',
      'Apne favourite food ke baare me aise likho jaise us se tumhari mohabbat ho 🍛',
      'Agle 3 messages sirf ulte (reverse) words me ya full CAPS me bhejo 🔊',
    ],
  },
};

// Bounded per-chat history (prevents repeats without unbounded RAM growth)
const MAX_CHATS_TRACKED = 500;
const MAX_HISTORY_PER_CHAT = 80;
const chatHistory = new Map();

// Per-mode AI prefetch queue: key = `${type}:${mode}` -> string[]
const aiQueues = new Map();
const inflightRefills = new Map();
const MAX_QUEUE_SIZE = 20;
let pollinationsCooldownUntil = 0;

function normalizePromptKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getChatHistorySet(chatId) {
  const key = String(chatId || 'global');
  let list = chatHistory.get(key);
  if (!list) {
    if (chatHistory.size >= MAX_CHATS_TRACKED) {
      const oldestKey = chatHistory.keys().next().value;
      if (oldestKey) chatHistory.delete(oldestKey);
    }
    list = [];
    chatHistory.set(key, list);
  }
  return list;
}

function recordChatPrompt(chatId, promptText) {
  const norm = normalizePromptKey(promptText);
  if (!norm) return;
  const list = getChatHistorySet(chatId);
  if (!list.includes(norm)) {
    list.push(norm);
    if (list.length > MAX_HISTORY_PER_CHAT) {
      list.splice(0, list.length - MAX_HISTORY_PER_CHAT);
    }
  }
}

function hasChatSeenPrompt(chatId, promptText) {
  const norm = normalizePromptKey(promptText);
  if (!norm) return true;
  const list = chatHistory.get(String(chatId || 'global'));
  return Boolean(list && list.includes(norm));
}

function clearTruthOrDareState() {
  chatHistory.clear();
  aiQueues.clear();
  inflightRefills.clear();
  pollinationsCooldownUntil = 0;
}

function parseTruthOrDareArgs(args, defaultMode = 'classic') {
  const tokens = (Array.isArray(args) ? args : String(args || '').split(/\s+/))
    .map((t) => String(t || '').trim())
    .filter(Boolean);

  let mode = VALID_MODES.includes(defaultMode) ? defaultMode : 'classic';
  let modeExplicit = false;
  const topicParts = [];

  for (const token of tokens) {
    // Ignore @mentions (handled separately by extractTargetPlayer)
    if (token.startsWith('@')) continue;
    const lower = token.toLowerCase().replace(/[^a-z0-9]/g, '');
    // Ignore pure language override flags from custom topic
    if (['en', 'eng', 'english'].includes(lower)) continue;
    if (!modeExplicit && MODE_ALIASES[lower]) {
      mode = MODE_ALIASES[lower];
      modeExplicit = true;
    } else {
      topicParts.push(token);
    }
  }

  const customTopic = topicParts.join(' ').trim().slice(0, 60);
  return { mode, customTopic };
}

function resolveTruthOrDareLanguage(args, sock, extra, mode = 'classic') {
  const explicitLang = detectExplicitLanguageArg(args);
  if (explicitLang) return explicitLang;
  if (mode === 'urdu') return 'urglish';
  return resolveBotFunLanguage(sock, extra);
}

function extractTargetPlayer(msg, extra) {
  const ctx =
    msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.imageMessage?.contextInfo ||
    msg?.message?.videoMessage?.contextInfo ||
    extra?.contextInfo ||
    null;

  const mentionedJid = Array.isArray(ctx?.mentionedJid) && ctx.mentionedJid.length > 0
    ? ctx.mentionedJid[0]
    : null;
  const quotedParticipant = ctx?.participant && ctx?.stanzaId ? ctx.participant : null;
  const targetJid = mentionedJid || quotedParticipant || null;

  if (!targetJid) {
    return { targetJid: null, mentionTag: null, mentions: [] };
  }

  const phone = String(targetJid).split('@')[0].split(':')[0];
  return {
    targetJid,
    mentionTag: phone ? `@${phone}` : null,
    mentions: [targetJid],
  };
}

function cleanSinglePrompt(raw) {
  let s = String(raw || '')
    .replace(/^\s*(?:[-*•]+|\d+[.):\-])\s*/, '')
    .replace(/^["'`“”]+|["'`“”]+$/g, '')
    .replace(/^(?:truth|dare)\s*[:\-–]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length < 12 || s.length > 280) return '';
  return s;
}

function parseAiBatchResponse(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const results = [];
  const seen = new Set();

  const pushClean = (item) => {
    const cleaned = cleanSinglePrompt(item);
    if (!cleaned) return;
    const key = normalizePromptKey(cleaned);
    if (!key || seen.has(key)) return;
    seen.add(key);
    results.push(cleaned);
  };

  // 1. Try JSON array extraction (handles fenced ```json [...] ``` or raw JSON)
  const fenced = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const arrayMatch = fenced.match(/\[[\s\S]*\]/);
  if (arrayMatch) {
    try {
      const parsed = JSON.parse(arrayMatch[0]);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string') pushClean(item);
          else if (item && typeof item === 'object') {
            pushClean(item.question || item.dare || item.truth || item.text || item.prompt || '');
          }
        }
      }
    } catch {}
  }

  // 2. Fallback: split by newlines if JSON parsing yielded nothing
  if (results.length === 0) {
    const lines = fenced.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      // Skip JSON scaffolding lines
      if (/^[\[\]{},]+$/.test(line)) continue;
      pushClean(line);
    }
  }

  return results;
}

function buildAiSystemAndUserPrompt(type, mode, { count = 10, recentItems = [], customTopic = '', language = 'english' } = {}) {
  const isTruth = type === 'truth';
  const isUrglish = language === 'urglish' || mode === 'urdu';
  const themeA = CREATIVE_THEMES[crypto.randomInt(CREATIVE_THEMES.length)];
  const themeB = CREATIVE_THEMES[crypto.randomInt(CREATIVE_THEMES.length)];
  const nonce = crypto.randomBytes(4).toString('hex');

  const modeInstructions = {
    classic: 'Engaging, clever, fun, relatable for friends in a WhatsApp chat or group.',
    funny: 'Hilarious, witty, playful, comedy-focused, guaranteed to make a WhatsApp group laugh.',
    hard: 'Bold, daring, deeply honest, spicy/savage, high-stakes yet safe and non-harmful.',
    couple: 'Romantic, sweet, flirty, playful crush/couple vibes suitable for partners or crushes.',
    urdu: 'Engaging, playful, witty Pakistani/Indian WhatsApp friends vibe.',
  };

  const languageLine = isUrglish
    ? 'LANGUAGE RULE (STRICT): Write EVERY item naturally in conversational Urglish (Roman Urdu / Hinglish using English A-Z letters only, e.g. "Sach batao..." / "Voice note bhejo..."). Do NOT write pure English and do NOT use Urdu/Devanagari script.'
    : 'LANGUAGE RULE (STRICT): Write EVERY item in natural, clear English.';

  const typeDesc = isTruth
    ? 'original Truth questions that spark interesting confessions or stories'
    : 'original Dare challenges that someone can realistically do right now in a WhatsApp chat (voice notes, texts, statuses, selfies, funny tasks, etc.)';

  const avoidSnippet = recentItems.length > 0
    ? `Avoid repeating or paraphrasing these recent prompts: ${recentItems.slice(-8).join(' | ')}.`
    : '';

  const topicLine = customTopic
    ? `Every item MUST specifically revolve around the topic: "${customTopic}".`
    : `Draw fresh creative inspiration from angles like "${themeA}" and "${themeB}".`;

  const systemPrompt = [
    'You are a creative Truth-or-Dare party game host for WhatsApp groups.',
    'Always respond with ONLY a valid JSON array of strings (no markdown, no intro, no numbering).',
    'Keep every item concise (1-2 sentences max), punchy, unique, and never cliché.',
  ].join(' ');

  const userPrompt = [
    `Generate ${count} completely fresh, unique ${typeDesc}.`,
    `Style/Mode: ${modeInstructions[mode] || modeInstructions.classic}`,
    languageLine,
    topicLine,
    avoidSnippet,
    `Session seed: ${nonce}. Return strictly a JSON array of ${count} strings.`,
  ]
    .filter(Boolean)
    .join('\n');

  return { systemPrompt, userPrompt };
}

async function fetchGeminiTruthOrDareBatch(systemPrompt, userPrompt, timeoutMs) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await axios.post(
    url,
    {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 1.0,
        responseMimeType: 'application/json',
      },
    },
    {
      httpsAgent: ipv4HttpsAgent,
      timeout: timeoutMs,
      headers: { 'Content-Type': 'application/json' },
    }
  );
  const rawContent = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const items = parseAiBatchResponse(rawContent);
  return items.length ? items : null;
}

async function fetchGroqTruthOrDareBatch(systemPrompt, userPrompt, timeoutMs) {
  const apiKey = String(process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) return null;
  const res = await axios.post(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      model: 'llama-3.1-8b-instant',
      temperature: 1.0,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    },
    {
      httpsAgent: ipv4HttpsAgent,
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
    }
  );
  const rawContent = res.data?.choices?.[0]?.message?.content || '';
  const items = parseAiBatchResponse(rawContent);
  return items.length ? items : null;
}

async function fetchAiTruthOrDareBatch(type, mode, options = {}) {
  const count = Math.max(1, Math.min(Number(options.count) || 10, 12));
  const timeoutMs = Number(options.timeout) || 8500;
  const { systemPrompt, userPrompt } = buildAiSystemAndUserPrompt(type, mode, {
    count,
    recentItems: options.recentItems || [],
    customTopic: options.customTopic || '',
    language: options.language || (mode === 'urdu' ? 'urglish' : 'english'),
  });

  // 1. Optional Groq / Gemini API keys if user configured them on Heroku (fastest, unlimited)
  if (process.env.GROQ_API_KEY) {
    try {
      const groqItems = await fetchGroqTruthOrDareBatch(systemPrompt, userPrompt, timeoutMs);
      if (groqItems?.length) return groqItems;
    } catch {}
  }

  if (process.env.GEMINI_API_KEY) {
    try {
      const geminiItems = await fetchGeminiTruthOrDareBatch(systemPrompt, userPrompt, timeoutMs);
      if (geminiItems?.length) return geminiItems;
    } catch {}
  }

  // 2. Zero-config free Pollinations OpenAI (batch of 10 items per call, smart 45s cooldown when keyless)
  const pollinationsKey = String(process.env.POLLINATIONS_API_KEY || '').trim();
  if (!pollinationsKey && Date.now() < pollinationsCooldownUntil) {
    throw new Error('Pollinations free-tier cooldown active');
  }

  const seed = crypto.randomInt(1, 999_999_999);
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': STD_UA,
  };
  if (pollinationsKey) {
    headers.Authorization = `Bearer ${pollinationsKey}`;
  }

  try {
    const res = await axios.post(
      POLLINATIONS_OPENAI_ENDPOINT,
      {
        model: 'openai',
        seed,
        temperature: 1.0,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      },
      {
        httpsAgent: ipv4HttpsAgent,
        timeout: timeoutMs,
        headers,
      }
    );

    if (!pollinationsKey) {
      // Respect Pollinations keyless 1 req / 45s per IP limit cleanly without noisy 402s
      pollinationsCooldownUntil = Date.now() + 46_000;
    }

    const rawContent =
      res.data?.choices?.[0]?.message?.content ||
      (typeof res.data === 'string' ? res.data : '');

    const items = parseAiBatchResponse(rawContent);
    if (!items.length) {
      throw new Error('AI returned no valid Truth/Dare prompts');
    }
    return items;
  } catch (err) {
    const status = err?.response?.status;
    if (status === 402 || status === 429) {
      pollinationsCooldownUntil = Date.now() + 46_000;
    }
    throw err;
  }
}

async function fetchLiveApiTruthOrDare(type, mode) {
  const endpoint = `${TRUTH_OR_DARE_API_BASE}/${type === 'dare' ? 'dare' : 'truth'}`;
  const rating = mode === 'hard' ? 'r' : 'pg13';
  const res = await axios.get(endpoint, {
    params: { rating },
    httpsAgent: ipv4HttpsAgent,
    timeout: 5500,
    headers: { 'User-Agent': STD_UA, Accept: 'application/json' },
  });
  const question = cleanSinglePrompt(res.data?.question || '');
  if (!question) {
    throw new Error('TruthOrDare API returned empty question');
  }
  return { question, source: 'api' };
}

function pickFromFallbackBank(type, mode, chatId, language = 'english') {
  const bucket = FALLBACK_BANK[type === 'dare' ? 'dare' : 'truth'];
  const isUrglish = language === 'urglish' || mode === 'urdu';
  const list = isUrglish ? bucket.urdu : bucket.english;
  const unseen = list.filter((q) => !hasChatSeenPrompt(chatId, q));
  const pool = unseen.length > 0 ? unseen : list;
  const picked = pool[crypto.randomInt(pool.length)];
  return { question: picked, source: 'fallback' };
}

function enqueueAiItems(queueKey, items) {
  let queue = aiQueues.get(queueKey);
  if (!queue) {
    queue = [];
    aiQueues.set(queueKey, queue);
  }
  const existingKeys = new Set(queue.map(normalizePromptKey));
  for (const item of items) {
    const k = normalizePromptKey(item);
    if (!k || existingKeys.has(k)) continue;
    existingKeys.add(k);
    queue.push(item);
    if (queue.length >= MAX_QUEUE_SIZE) break;
  }
}

function popUnseenFromQueue(queueKey, chatId) {
  const queue = aiQueues.get(queueKey);
  if (!queue || queue.length === 0) return null;
  for (let i = 0; i < queue.length; i++) {
    const candidate = queue[i];
    if (!hasChatSeenPrompt(chatId, candidate)) {
      queue.splice(i, 1);
      return candidate;
    }
  }
  return null;
}

function triggerBackgroundRefill(type, mode, recentItems = [], language = 'english') {
  const queueKey = `${type}:${mode}:${language}`;
  if (inflightRefills.has(queueKey)) return;
  const job = fetchAiTruthOrDareBatch(type, mode, { count: 10, recentItems, timeout: 9000, language })
    .then((items) => enqueueAiItems(queueKey, items))
    .catch(() => {})
    .finally(() => {
      inflightRefills.delete(queueKey);
    });
  inflightRefills.set(queueKey, job);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Main entrypoint: instant (<5ms warm, <350ms cold) fresh, non-repeating Truth or Dare.
 */
async function getTruthOrDare({
  type = 'truth',
  mode = 'classic',
  language = null,
  customTopic = '',
  chatId = 'global',
  disablePrefetch = false,
} = {}) {
  const safeType = type === 'dare' ? 'dare' : 'truth';
  const safeMode = VALID_MODES.includes(mode) ? mode : 'classic';
  const effectiveLang =
    language === 'urglish' || language === 'english'
      ? language
      : safeMode === 'urdu'
      ? 'urglish'
      : 'english';
  const isUrglish = effectiveLang === 'urglish';
  const queueKey = `${safeType}:${safeMode}:${effectiveLang}`;
  const recentItems = getChatHistorySet(chatId);

  // 1. Instant hit (<5ms) from AI prefetch queue (standard modes)
  if (!customTopic) {
    const cached = popUnseenFromQueue(queueKey, chatId);
    if (cached) {
      recordChatPrompt(chatId, cached);
      const remaining = aiQueues.get(queueKey)?.length || 0;
      if (!disablePrefetch && remaining <= 4) {
        triggerBackgroundRefill(safeType, safeMode, recentItems, effectiveLang);
      }
      return {
        type: safeType,
        mode: safeMode,
        language: effectiveLang,
        question: cached,
        source: 'ai',
      };
    }
  }

  // 2. Start Live AI batch generation (10 fresh unique items per call)
  let aiDone = false;
  let aiConsumedByCaller = false;
  const aiPromise = fetchAiTruthOrDareBatch(safeType, safeMode, {
    count: customTopic ? 2 : 10,
    recentItems,
    customTopic,
    language: effectiveLang,
    timeout: customTopic ? 5500 : 8500,
  })
    .then((batch) => {
      aiDone = true;
      // If caller already moved on via fast live API/fallback, stock ALL fresh AI items into the queue!
      if (!aiConsumedByCaller && !customTopic && Array.isArray(batch) && batch.length > 0) {
        enqueueAiItems(queueKey, batch);
      }
      return batch;
    })
    .catch((err) => {
      aiDone = true;
      throw err;
    });

  // Prevent unhandled rejection when AI runs in background after a fast hedged win
  aiPromise.catch(() => {});

  const pickFromAiBatch = (batch) => {
    aiConsumedByCaller = true;
    const unseenIndex = batch.findIndex((q) => !hasChatSeenPrompt(chatId, q));
    const chosenIndex = unseenIndex !== -1 ? unseenIndex : 0;
    const chosen = batch[chosenIndex];
    const leftovers = batch.filter((_, idx) => idx !== chosenIndex);
    if (!customTopic && leftovers.length > 0) {
      enqueueAiItems(queueKey, leftovers);
    }
    recordChatPrompt(chatId, chosen);
    return {
      type: safeType,
      mode: safeMode,
      language: effectiveLang,
      question: chosen,
      source: 'ai',
    };
  };

  // 3. Fast hedged race so cold calls NEVER feel slow!
  const activeTimers = [];
  let raceSettled = false;
  let wakeHedgeEarly = null;

  aiPromise.catch(() => {
    if (wakeHedgeEarly) wakeHedgeEarly();
  });

  const cancellableSleep = (ms, allowEarlyWake = false) =>
    new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(t);
        if (raceSettled) reject(new Error('cancelled'));
        else resolve();
      };
      const t = setTimeout(done, ms);
      if (allowEarlyWake) wakeHedgeEarly = done;
      activeTimers.push(t);
    });

  const raceCandidates = [
    aiPromise.then((batch) => pickFromAiBatch(batch)),
  ];

  // Only query the English-only TruthOrDareBot live API when language is English
  if (!disablePrefetch && !isUrglish && !customTopic) {
    raceCandidates.push(
      (async () => {
        await cancellableSleep(120, true);
        if (raceSettled) throw new Error('race settled');
        const live = await fetchLiveApiTruthOrDare(safeType, safeMode);
        if (raceSettled) throw new Error('race settled');
        if (live?.question && !hasChatSeenPrompt(chatId, live.question)) {
          recordChatPrompt(chatId, live.question);
          return {
            type: safeType,
            mode: safeMode,
            language: effectiveLang,
            question: live.question,
            source: 'api',
          };
        }
        const retry = await fetchLiveApiTruthOrDare(safeType, safeMode);
        if (raceSettled) throw new Error('race settled');
        if (retry?.question) {
          recordChatPrompt(chatId, retry.question);
          return {
            type: safeType,
            mode: safeMode,
            language: effectiveLang,
            question: retry.question,
            source: 'api',
          };
        }
        throw new Error('live api returned empty');
      })()
    );
  }

  // Soft speed cap for non-custom modes: never keep the user waiting > 1.4s on a slow network
  if (!disablePrefetch && !customTopic) {
    const softBudgetMs = isUrglish ? 1400 : 1200;
    raceCandidates.push(
      (async () => {
        await cancellableSleep(softBudgetMs, isUrglish);
        if (raceSettled) throw new Error('race settled');
        const fb = pickFromFallbackBank(safeType, safeMode, chatId, effectiveLang);
        recordChatPrompt(chatId, fb.question);
        return {
          type: safeType,
          mode: safeMode,
          language: effectiveLang,
          question: fb.question,
          source: 'fallback',
        };
      })()
    );
  }

  try {
    return await Promise.any(raceCandidates);
  } catch (aggErr) {
    const firstErr = Array.isArray(aggErr?.errors) ? aggErr.errors[0] : aggErr;
    if (!String(firstErr?.message || '').includes('cooldown')) {
      console.warn(`[truthOrDare] Fallback triggered (${safeType}/${safeMode}/${effectiveLang}):`, firstErr?.message || firstErr);
    }
  } finally {
    raceSettled = true;
    wakeHedgeEarly = null;
    for (const t of activeTimers) clearTimeout(t);
  }

  // 4. Direct live API fallback when disablePrefetch is true or race failed (English only)
  if (!isUrglish && !customTopic) {
    try {
      const live = await fetchLiveApiTruthOrDare(safeType, safeMode);
      if (live?.question) {
        recordChatPrompt(chatId, live.question);
        return {
          type: safeType,
          mode: safeMode,
          language: effectiveLang,
          question: live.question,
          source: 'api',
        };
      }
    } catch {}
  }

  // 5. Guaranteed non-repeating curated fallback bank (Urglish for PK/IN, English for others)
  const fb = pickFromFallbackBank(safeType, safeMode, chatId, effectiveLang);
  recordChatPrompt(chatId, fb.question);
  return {
    type: safeType,
    mode: safeMode,
    language: effectiveLang,
    question: fb.question,
    source: 'fallback',
  };
}

function formatTruthOrDareMessage({
  type = 'truth',
  mode = 'classic',
  question = '',
  targetPlayer = null,
  customTopic = '',
}) {
  const isDare = type === 'dare';
  const titles = isDare
    ? {
        classic: '😈 *DARE*',
        funny: '😂 *FUNNY DARE*',
        hard: '🔥 *HARD DARE*',
        couple: '💘 *COUPLE DARE*',
        urdu: '😈 *DARE*',
      }
    : {
        classic: '🎯 *TRUTH*',
        funny: '😂 *FUNNY TRUTH*',
        hard: '🔥 *HARD TRUTH*',
        couple: '💘 *COUPLE TRUTH*',
        urdu: '🎯 *TRUTH*',
      };

  const title = titles[mode] || (isDare ? '😈 *DARE*' : '🎯 *TRUTH*');
  const headerParts = [title];
  if (customTopic) headerParts.push(`(${customTopic})`);
  if (targetPlayer?.mentionTag) headerParts.push(`• ${targetPlayer.mentionTag}`);

  return `${headerParts.join(' ')}\n\n${question}`;
}

module.exports = {
  getTruthOrDare,
  parseTruthOrDareArgs,
  resolveTruthOrDareLanguage,
  extractTargetPlayer,
  parseAiBatchResponse,
  formatTruthOrDareMessage,
  fetchAiTruthOrDareBatch,
  fetchLiveApiTruthOrDare,
  clearTruthOrDareState,
  FALLBACK_BANK,
  POLLINATIONS_OPENAI_ENDPOINT,
  TRUTH_OR_DARE_API_BASE,
  VALID_MODES,
};
