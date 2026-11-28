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

const DEV = new URLSearchParams(location.search).get("dev") === "1";

// The account's default female avatar. (InterviewCoach's cc007_female_hr
// returns 404 on this account's catalog.)
const AVATAR_ID = "01M60G62MRYYK6S1P60FXPEPY3"; // cc076a02_female_polo
const SCENE_ID = "01KQEJARWBCZ781TSPWB7KVZP8"; // sova_Interior_37_Inside_Training_B01_Chloe
// Temporary Perxona voice; replaced by ElevenLabs in [04].
const VOICE_ID = "0000000000QKV4DGV4Z155GNVZ"; // Female - warm and cheerful
const GREETING =
  "Hello! I'm your Japanese sensei. Say a sentence, and I'll help you get it right.";
const PRESENTER_UNAVAILABLE_REPLY =
  "The sensei isn't available right now. Please check back soon.";

/** @type {{role: "user"|"assistant", text: string}[]} */
const history = [];
const MAX_HISTORY_TURNS = 20;
const toConnectMessages = (turns) =>
  turns.map(({ role, text }) => ({ role, parts: [{ type: "text", text }] }));
let audioUnlocked = false;
let config = null;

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

/** Speak a line and log it to the dev transcript. */
async function say(text) {
  appendMessage("assistant", text);
  const result = await presenter.present(text);
  showRaw({ present: result, text });
  if (!result?.success)
    console.error(`Sensei: present() failed (${result?.code}): ${result?.message ?? ""}`);
  return result;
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
    history.push({ role: "assistant", text: GREETING });
    await say(GREETING);
    startBtn.hidden = true;
  } catch (err) {
    console.error(`Sensei: ${err.message}`);
  } finally {
    startBtn.disabled = false;
  }
});

// Dev Send: talks to the Connect chatbot if one is configured (the sensei
// chatbot arrives in [03]); otherwise the sensei simply speaks the text.
chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = "";
  appendMessage("user", text);
  sendBtn.disabled = chatInput.disabled = true;
  try {
    await unlockAudio();
    startBtn.hidden = true;
    if (!config?.chatbotId) {
      await say(text);
      return;
    }
    history.push({ role: "user", text });
    presenter.setThinking?.(true);
    const data = await request(`/api/chatbots/${config.chatbotId}/chat`, {
      messages: toConnectMessages(history.slice(-MAX_HISTORY_TURNS)),
    });
    presenter.setThinking?.(false);
    showRaw(data);
    if (!data.reply_text) throw new Error(`chatbot returned status "${data.status}"`);
    history.push({ role: "assistant", text: data.reply_text });
    await say(data.reply_text);
  } catch (err) {
    if (history.at(-1)?.role === "user") history.pop();
    presenter.setThinking?.(false);
    appendMessage("error", err.message);
    showRaw({ error: err.message, data: err.data });
  } finally {
    sendBtn.disabled = chatInput.disabled = false;
    chatInput.focus();
  }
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
