# Jarvis Mobile

Jarvis on the iPhone: "Hey Jarvis" or a double clap wakes him (same openWakeWord model as PC Jarvis), he
hears you, thinks with Gemini through a Cloudflare Worker, answers in his ElevenLabs voice, and lives in the
Dynamic Island while he listens.

## Pieces
- `src/` – the Expo (React Native) app. Wake word: `src/wake/openWakeWord.ts` (matches the Python library to
  within 0.0000003). Clap wake: `src/wake/clap.ts` (port of listener.py). Voice loop: `src/engine/jarvis.ts`.
- `worker/` – the brain at https://jarvis-mobile.delnoa98.workers.dev (Gemini + ElevenLabs + memory in KV).
  Secrets: `APP_KEY`, `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`.
- `.github/workflows/build-ios.yml` – builds an unsigned `Jarvis.ipa` on GitHub's Macs and posts it as a Release.

## Installing on the iPhone (free Apple ID)
1. Download `Jarvis.ipa` from the latest Release.
2. On the gaming PC, open Sideloadly, plug in the iPhone, drag the .ipa in, enter your Apple ID, press Start.
3. iPhone: Settings > Privacy & Security > Developer Mode > On (restart), then
   Settings > General > VPN & Device Management > trust your Apple ID.
4. Open Jarvis > ⚙︎: brain address `https://jarvis-mobile.delnoa98.workers.dev` and your APP_KEY.
5. Every 7 days: plug in and press Start in Sideloadly again (keeps your data).

Keep Jarvis open in the background (don't swipe him away) so he can hear "Hey Jarvis".
