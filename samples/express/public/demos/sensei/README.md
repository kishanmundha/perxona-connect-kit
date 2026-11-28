# my-sensei

A Japanese sensei with a face who remembers your mistakes.

**Live:** <https://perxona-connect-kit-ivory.vercel.app/demos/sensei/> (Chrome, for push-to-talk)

## Project description

my-sensei is a Japanese tutor you talk to, not type at. Press Talk, say a sentence, and a 3D sensei answers in one or
two short sentences, showing with her face how close you got. Every mistake and every confusing word pair (橋/箸,
着る/切る, は/が) goes into her memory, so after a reload she brings it back, and she celebrates when you finally get it
right. Practise in scenes like a shop, a station or a restaurant, where she plays the clerk, and cut her off at any time
just by pressing Talk. Built on Perxona Connect Kit with an ElevenLabs multilingual voice.

## The problem

Language apps correct you in text, forget what you got wrong, and can't show you how close you were. Words that sound
alike keep tripping learners up, and nothing notices that it's the third time.

## How it works

- **Face:** every reply carries an emotion and an intensity. She looks caring when you slip, curious when you ask,
  joyful when you're right, and plays a celebration motion when you fix a mistake she remembered.
- **Voice:** she speaks Japanese and English in one voice (ElevenLabs Multilingual v2), lip-synced by the avatar.
- **Memory:** mistakes (`wrong → right`, with a tip) and confusing pairs are saved in the browser's `localStorage`
  and sent back with each message, so she follows up on them across sessions.
- **Interrupt:** pressing Talk while she speaks stops her at once and drops any reply still on its way.
- **Push-to-talk** with a 日本語 / EN toggle (Web Speech API), **scenes** (manual picker or Auto, where she moves you
  to a fitting scene), and a **full-screen** video-call mode with floating controls and captions.
- **Dev mode:** add `?dev=1` for a text box, the transcript, the raw JSON of each reply and the saved memory.

## How Perxona is used

- **`<sv-presenter>`** Web Component, loaded from the engine URL in `GET /api/config`, renders the avatar over our
  own scene backgrounds (`scenes/*.svg`) on a transparent Perxona scene.
- **`initializeWithConnectKey(connectKey, target)`** starts it with the publishable key from `GET /api/connect-key`
  and a fixed female avatar, scene and fallback voice.
- **A Connect-hosted chatbot created from code:** on first Start the page looks for `[app] my-sensei` and, if it is
  missing, creates it with `POST /api/chatbots` (named with `appManagedChatbotPrefix`, so Embed never picks it). It
  answers only in compact JSON: `say`, `emotion`, `intensity`, `mistake`, `confusable` and `scene`. Turns go through
  `POST /api/chatbots/:id/chat`. No LLM key of our own is needed.
- **`presentWithAudio(audio, text, { emotion, intensity })`** speaks the ElevenLabs audio with lip-sync and the
  reply's emotion; **`present(text, { emotion, intensity })`** is the fallback with a Perxona voice.
- **`playMotion()`** plays the celebration motion, and **`interruptPresentation()`** cuts her off when you press Talk.

## How ElevenLabs is used

- Multilingual JA+EN text-to-speech (`eleven_multilingual_v2`, speed 0.9) through a server-side route,
  `POST /api/tts { text } → audio/mpeg`, in `samples/express/server.mjs`. The ElevenLabs key never reaches the browser.
- The browser hands that audio to `presentWithAudio()`, and Perxona lip-syncs the avatar to it.
- If the route is not configured (`501`) or fails, she speaks with the Perxona voice instead, so the demo still runs.

## Run locally

From `samples/express/`:

```bash
cp .env.example .env
npm install
npm run dev
```

Then open <http://localhost:8083/demos/sensei/> in Chrome. Set these in `.env` (names only, never commit values):

| Variable | Needed for |
| --- | --- |
| `PERXONA_API_BASE_URL` | Connect API region, e.g. `https://console.perxona.ai/asia` |
| `PERXONA_CONNECT_SECRET_KEY` | server calls, including creating the chatbot |
| `PERXONA_CONNECT_PUBLISHABLE_KEY` | the avatar in the browser |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | optional: the ElevenLabs voice (else the Perxona voice) |
| `ELEVENLABS_MODEL`, `ELEVENLABS_SPEED` | optional: default `eleven_multilingual_v2`, `0.9` |
| `ADMIN_TOKEN` | on Vercel: protects chatbot create/edit/delete |

`LLM_API_KEY` is not needed: the sensei uses a Connect-hosted chatbot.
