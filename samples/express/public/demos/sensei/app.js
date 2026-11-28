/**
 * my-sensei — a Japanese tutor with a face. Scaffolded from demos/embed/:
 * same bootstrap order and request() wrapper, with a fixed female avatar,
 * a Start button, and a dev panel behind ?dev=1.
 * Zero dependencies — plain ESM, no build step required.
 */

/** @typedef {import('@perxona/presenter-types').PresenterStatusEvent} PresenterStatusEvent */

/** @type {HTMLElement & import('@perxona/presenter-types').IPresentationWidget} */
const presenter = document.querySelector("sv-presenter");
/** @type {HTMLButtonElement} */
const startBtn = document.querySelector("#start-btn");
const devPanel = document.getElementById("dev");
const chatForm = document.getElementById("chat-form");
/** @type {HTMLInputElement} */
const chatInput = document.querySelector("#chat-input");
/** @type {HTMLButtonElement} */
const sendBtn = document.querySelector("#send-btn");
const chatLog = document.getElementById("chat-log");
const rawJson = document.getElementById("raw-json");
const talkRow = document.getElementById("talk-row");
/** @type {HTMLButtonElement} */
const talkBtn = document.querySelector("#talk-btn");
/** @type {HTMLButtonElement} */
const langBtn = document.querySelector("#lang-btn");

const DEV = new URLSearchParams(location.search).get("dev") === "1";
// Web Speech: Chrome has it. Without it, Talk stays hidden and the text box shows.
const SR =
  /** @type {any} */ (window).SpeechRecognition ||
  /** @type {any} */ (window).webkitSpeechRecognition;

// The account's default female avatar. (InterviewCoach's cc007_female_hr
// returns 404 on this account's catalog.)
const AVATAR_ID = "01M60G62MRYYK6S1P60FXPEPY3"; // cc076a02_female_polo
const SCENE_ID = "01KQEJARWBCZ781TSPWB7KVZP8"; // sova_Interior_37_Inside_Training_B01_Chloe
// Perxona voice: the fallback when /api/tts (ElevenLabs) is unavailable.
const VOICE_ID = "0000000000QKV4DGV4Z155GNVZ"; // Female - warm and cheerful
const GREETING =
  "Hello! I'm your Japanese sensei. Say a sentence, and I'll help you get it right.";
const PRESENTER_UNAVAILABLE_REPLY =
  "The sensei isn't available right now. Please check back soon.";

// Named with GET /api/config's appManagedChatbotPrefix so Embed never
// auto-picks this JSON-only bot.
const CHATBOT_NAME = "my-sensei";
const CUSTOM_INSTRUCTIONS = `You are a patient Japanese teacher for a beginner, English-speaking learner.
Rules:
- At most 2 short sentences per reply.
- Explain in English. Give target phrases in Japanese script only (no romaji).
- If the learner makes a mistake, correct it gently and fill "mistake".
- For a confusing point (e.g. similar words), give exactly one simple contrast and one example, and fill "confusable".
- emotion is one of: joy, caring, curiosity, excitement, disappointment. intensity is one of: low, neutral, high.
Always reply with ONLY this compact JSON, no markdown:
{"say":"...","emotion":"...","intensity":"...","mistake":{"wrong":"...","right":"...","tip":"..."} or null,"confusable":{"a":"...","b":"...","tip":"..."} or null}`;
const RETRY_REPLY = "もう一度お願いします";

// The app checks the model's emotion against this list. disappointment is
// only ever low; anything unknown becomes caring / neutral.
const ALLOWED_EMOTIONS = new Set(["joy", "caring", "curiosity", "excitement", "disappointment"]);
const INTENSITIES = new Set(["low", "neutral", "high"]);
const DEFAULT_TONE = { emotion: "caring", intensity: "neutral" };

/** @type {{role: "user"|"assistant", text: string}[]} */
const history = [];
let chatbotId = null;
const MAX_HISTORY_TURNS = 20;
const toConnectMessages = (turns) =>
  turns.map(({ role, text }) => ({ role, parts: [{ type: "text", text }] }));
let audioUnlocked = false;
let config = null;
// Bumped by every Talk press and every turn: a reply or fallback from an
// older turn is dropped instead of being spoken over the new one.
let turn = 0;

// ── Memory of mistakes and confusing pairs (localStorage, per browser) ─────
const MEMORY_KEY = "sensei.memory";
const memoryJson = document.getElementById("memory-json");
const emptyMemory = () => ({ mistakes: [], confusables: [] });

function loadMemory() {
  try {
    const m = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? "null");
    if (Array.isArray(m?.mistakes) && Array.isArray(m?.confusables)) return m;
  } catch {
    /* private mode or bad JSON: start empty */
  }
  return emptyMemory();
}

let memory = loadMemory();

function saveMemory() {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch {
    /* storage blocked: memory lasts this page only */
  }
  memoryJson.textContent = JSON.stringify(memory, null, 2);
}

const norm = (s) => String(s ?? "").trim();

/** Merge a reply's non-null mistake / confusable; repeats bump count. */
function remember({ mistake, confusable }) {
  const now = Date.now();
  if (mistake && norm(mistake.wrong) && norm(mistake.right)) {
    const wrong = norm(mistake.wrong),
      right = norm(mistake.right);
    const hit = memory.mistakes.find((m) => m.wrong === wrong && m.right === right);
    if (hit) Object.assign(hit, { count: hit.count + 1, last: now, tip: norm(mistake.tip) || hit.tip });
    else memory.mistakes.push({ wrong, right, tip: norm(mistake.tip), count: 1, last: now });
  }
  if (confusable && norm(confusable.a) && norm(confusable.b)) {
    const [a, b] = [norm(confusable.a), norm(confusable.b)];
    const hit = memory.confusables.find(
      (c) => (c.a === a && c.b === b) || (c.a === b && c.b === a),
    );
    if (hit) Object.assign(hit, { count: hit.count + 1, last: now, tip: norm(confusable.tip) || hit.tip });
    else memory.confusables.push({ a, b, tip: norm(confusable.tip), count: 1, last: now });
  }
  if (mistake || confusable) saveMemory();
}

/** Top items by count, then by how recent. */
function topMemory(n = 5) {
  const items = [
    ...memory.mistakes.map((m) => ({ ...m, line: `mistake: "${m.wrong}" → "${m.right}" (${m.tip})` })),
    ...memory.confusables.map((c) => ({ ...c, line: `confusable: ${c.a} vs ${c.b} (${c.tip})` })),
  ];
  return items
    .sort((x, y) => y.count - x.count || (y.last ?? 0) - (x.last ?? 0))
    .slice(0, n);
}

function memoryPrefix() {
  const top = topMemory();
  if (!top.length) return "";
  return `[Student memory: ${top.map((i) => `${i.line} ×${i.count}`).join("; ")}. Bring these up when relevant.]\n`;
}

function topMistake() {
  return [...memory.mistakes].sort((x, y) => y.count - x.count || y.last - x.last)[0];
}

/** Same wrapper as Embed: GET without body, POST JSON with it; throws on non-2xx. */
async function request(path, body) {
  const res = await fetch(
    path,
    body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      (Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail) ??
      data.details ??
      data.error ??
      res.statusText;
    throw Object.assign(new Error(message), { status: res.status, data });
  }
  return data;
}

function appendMessage(role, text) {
  const li = document.createElement("li");
  li.className = `msg msg--${role}`;
  li.textContent = text;
  chatLog.append(li);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function showRaw(obj) {
  rawJson.textContent = JSON.stringify(obj, null, 2);
}

/** ElevenLabs audio from POST /api/tts; throws on any non-2xx (501 = no key). */
async function fetchTts(text) {
  const res = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`/api/tts ${res.status}: ${data.error ?? res.statusText}`);
  }
  return res.arrayBuffer();
}

/**
 * Speak a line in the ElevenLabs multilingual voice (JA+EN in one voice);
 * fall back to present() with the Perxona voice and note why in the dev panel.
 */
async function say(text, tone = DEFAULT_TONE, raw = undefined) {
  const myTurn = turn;
  appendMessage("assistant", text);
  appendMessage("emotion", `${tone.emotion} · ${tone.intensity}`);
  let result, fallback;
  try {
    const audio = await fetchTts(text);
    result = await presenter.presentWithAudio(audio, text, tone);
    if (!result?.success)
      throw new Error(`presentWithAudio failed (${result?.code}): ${result?.message ?? ""}`);
  } catch (err) {
    if (myTurn !== turn) return { success: false, code: "INTERRUPTED" }; // Talk pressed: no fallback
    fallback = err.message;
    appendMessage("error", `TTS fallback to Perxona voice: ${fallback}`);
    result = await presenter.present(text, tone);
  }
  showRaw({ reply: raw, tone, tts: fallback ? `fallback: ${fallback}` : "elevenlabs", present: result });
  if (!result?.success)
    console.error(`Sensei: present() failed (${result?.code}): ${result?.message ?? ""}`);
  return result;
}

/** Find or create "[app] my-sensei". One per account; reused across sessions. */
async function ensureChatbot() {
  // GET /api/chatbots returns the first page (up to 50) — enough here.
  if (!config?.appManagedChatbotPrefix)
    throw new Error("GET /api/config has no appManagedChatbotPrefix");
  const name = `${config.appManagedChatbotPrefix}${CHATBOT_NAME}`;
  const { items } = await request("/api/chatbots");
  const existing = items.find((c) => c.name === name && c.status !== "disabled");
  if (existing) return existing.id;
  const created = await request("/api/chatbots", {
    name,
    custom_instructions: CUSTOM_INSTRUCTIONS,
  });
  return created.id;
}

/** Map the model's emotion onto the allowed list. */
function checkTone(emotion, intensity) {
  if (!ALLOWED_EMOTIONS.has(emotion)) return DEFAULT_TONE;
  if (emotion === "disappointment") return { emotion, intensity: "low" };
  return { emotion, intensity: INTENSITIES.has(intensity) ? intensity : "neutral" };
}

/** Parse the JSON reply; on bad JSON regex out "say", else a fixed retry line. */
function parseReply(raw) {
  const text = String(raw ?? "").trim();
  const start = text.indexOf("{"),
    end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const j = JSON.parse(text.slice(start, end + 1));
      if (typeof j.say === "string" && j.say.trim())
        return {
          say: j.say.trim(),
          ...checkTone(j.emotion, j.intensity),
          mistake: j.mistake ?? null,
          confusable: j.confusable ?? null,
        };
    } catch {
      /* fall through */
    }
  }
  const m = text.match(/"say"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  let said = RETRY_REPLY;
  if (m) {
    try {
      said = JSON.parse(`"${m[1]}"`);
    } catch {
      said = m[1];
    }
  }
  return { say: said, ...DEFAULT_TONE, mistake: null, confusable: null };
}

// The engine runs with this page's full rights: Perxona's CDN over https, or
// a build you serve locally. Your own CDN? Add its exact host to this list.
// Going live? Drop ...LOCAL_HOSTS, so the page never runs code from a
// visitor's own machine.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const ALLOWED_PRESENTER_HOSTS = new Set(["cdn.perxona.ai", ...LOCAL_HOSTS]);

/**
 * The presenter URL, resolved; throws unless it may load the engine.
 * @param {string} raw
 * @returns {string}
 */
function requireTrustedPresenterUrl(raw) {
  const url = new URL(raw, document.baseURI);
  const { hostname, protocol } = url;
  const refused = `Refusing the presenter engine from ${protocol}//${hostname}`;
  if (!ALLOWED_PRESENTER_HOSTS.has(hostname))
    throw new Error(
      `${refused}: add its host to ALLOWED_PRESENTER_HOSTS in app.js`,
    );
  const local = LOCAL_HOSTS.has(hostname) && protocol === "http:";
  if (protocol !== "https:" && !local)
    throw new Error(`${refused}: it must load over https`);
  return url.href;
}

async function loadPresenterEngine(url) {
  const src = requireTrustedPresenterUrl(url);
  await new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement("script"), {
      type: "module",
      src,
      onload: resolve,
      onerror: () => reject(new Error(`Presenter failed to load: ${url}`)),
    });
    document.head.append(script);
  });
}

function showStageError(reason) {
  document.getElementById("stage-loading")?.remove();
  startBtn.hidden = true;
  const stageError = document.getElementById("stage-error");
  stageError.textContent = PRESENTER_UNAVAILABLE_REPLY;
  stageError.parentElement.hidden = false;
  console.error(`Sensei: ${reason}`);
}

presenter.addEventListener("PRESENTER_STATUS", (/** @type {CustomEvent<PresenterStatusEvent>} */ event) => {
  if (event.detail?.status === "Failed") showStageError(event.detail.message);
  if (event.detail?.status !== "Ready") return;
  document.getElementById("stage-loading")?.remove();
  startBtn.hidden = false;
  devPanel.hidden = !DEV;
  chatForm.hidden = !DEV && Boolean(SR);
});

async function unlockAudio() {
  if (audioUnlocked) return;
  await presenter.resumeAudioPlayback?.();
  audioUnlocked = true;
}

startBtn.addEventListener("click", async () => {
  startBtn.disabled = true;
  try {
    // Must run inside the click: autoplay policy.
    await unlockAudio();
    chatbotId ??= await ensureChatbot();
    const top = topMistake();
    startBtn.hidden = true;
    talkRow.hidden = !SR;
    if (top) {
      // Open by revisiting the top remembered mistake.
      await sendTurn(
        `(New session. In one short line, welcome me back and ask me to try again: last time I said "${top.wrong}" instead of "${top.right}". Don't give the answer.)`,
        { log: false, learn: false },
      );
    } else {
      history.push({ role: "assistant", text: GREETING });
      await say(GREETING, { emotion: "joy", intensity: "neutral" });
    }
  } catch (err) {
    console.error(`Sensei: ${err.message}`);
  } finally {
    startBtn.disabled = false;
  }
});

/** One student turn, from the text box or from Talk. */
async function sendTurn(text, { log = true, learn = true } = {}) {
  const myTurn = ++turn;
  if (log) appendMessage("user", text);
  sendBtn.disabled = chatInput.disabled = true;
  try {
    await unlockAudio();
    startBtn.hidden = true;
    chatbotId ??= await ensureChatbot();
    history.push({ role: "user", text });
    presenter.setThinking?.(true);
    // Only the outgoing copy of this message carries the memory prefix.
    const turns = history.slice(-MAX_HISTORY_TURNS);
    turns[turns.length - 1] = { role: "user", text: memoryPrefix() + text };
    const data = await request(`/api/chatbots/${chatbotId}/chat`, {
      messages: toConnectMessages(turns),
    });
    presenter.setThinking?.(false);
    if (!data.reply_text) throw new Error(`chatbot returned status "${data.status}"`);
    history.push({ role: "assistant", text: data.reply_text });
    if (myTurn !== turn) return; // Talk pressed while she was thinking
    const reply = parseReply(data.reply_text);
    if (learn) remember(reply);
    const { say: spoken, emotion, intensity } = reply;
    await say(spoken, { emotion, intensity }, { ...reply, raw: data.reply_text });
  } catch (err) {
    if (history.at(-1)?.role === "user") history.pop();
    presenter.setThinking?.(false);
    appendMessage("error", err.message);
    showRaw({ error: err.message, data: err.data });
  } finally {
    sendBtn.disabled = chatInput.disabled = false;
  }
}

document.getElementById("reset-memory").addEventListener("click", () => {
  memory = emptyMemory();
  saveMemory();
});
saveMemory(); // render what was loaded into the dev panel

// Dev Send (and the fallback when the browser has no Web Speech).
chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = "";
  sendTurn(text).finally(() => chatInput.focus());
});

// ── Push-to-talk (Web Speech API, as in demos/interview/) ──────────────────
const SPEECH_LANGS = [
  { lang: "ja-JP", label: "日本語" },
  { lang: "en-US", label: "EN" },
];
let speechLang = 0; // default ja-JP
let rec = null;

langBtn.addEventListener("click", () => {
  speechLang = (speechLang + 1) % SPEECH_LANGS.length;
  langBtn.textContent = SPEECH_LANGS[speechLang].label;
});

talkBtn.addEventListener("click", () => {
  if (rec) {
    rec.stop(); // second press: done talking
    return;
  }
  // Cut her off at once, and drop any reply still on its way.
  turn++;
  presenter.interruptPresentation();
  presenter.setThinking?.(false);
  rec = new SR();
  rec.lang = SPEECH_LANGS[speechLang].lang;
  rec.interimResults = false;
  let heard = "";
  rec.onresult = (ev) => {
    heard = Array.from(ev.results)
      .map((r) => r[0].transcript)
      .join("");
  };
  rec.onend = () => {
    talkBtn.classList.remove("on");
    talkBtn.textContent = "🎤 Talk";
    rec = null;
    if (heard.trim()) sendTurn(heard.trim());
  };
  rec.onerror = (ev) => appendMessage("error", `speech: ${ev.error}`);
  talkBtn.classList.add("on");
  talkBtn.textContent = "● Listening… (tap to stop)";
  rec.start();
});

// Called last: a rejection in top-level await would abort module evaluation
// and leave every handler above unregistered.
async function start() {
  const cfg = await request("/api/config");
  if (cfg.mock) throw new Error("mock mode cannot drive the presenter");
  await loadPresenterEngine(cfg.presenterUrl);
  const { connect_key: connectKey } = await request("/api/connect-key");
  await presenter.initializeWithConnectKey(connectKey, {
    avatarId: AVATAR_ID,
    sceneId: SCENE_ID,
    voiceId: VOICE_ID,
  });
  return cfg;
}

config = await start().catch((err) => {
  showStageError(err.message);
  return {};
});
