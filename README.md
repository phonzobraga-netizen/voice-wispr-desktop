# Screen Solver Desktop

Desktop app that captures your current screen, asks Gemini to solve what is shown, then types the answer into your currently focused app.

## Features

- Global hotkey trigger (`Ctrl+Alt+F1` by default)
- Screenshot capture (`screenshot-desktop`)
- Gemini vision solve (`@google/generative-ai`)
- Windows auto-typing into active app using `SendKeys`
- Configurable model chain, hotkey, solve prompt, typing speed, and send delay

## Setup

```powershell
cd "voice-wispr-desktop"
npm install
```

Optional env fallback:

```powershell
copy .env.example .env
```

Set `GEMINI_API_KEY` in `.env`, or enter API key in app settings.

## Run

```powershell
npm run start
```

## How to Use

1. Save settings (API key, model chain, hotkey, delay, auto-send).
2. Keep your target question/problem visible on screen.
3. Press hotkey (`Ctrl+Alt+F1` by default), or click `Solve Current Screen Now`.
4. Switch to target input quickly if needed; app waits for your delay, then types the answer.

## Notes

- Auto-typing currently supports Windows only.
- API key is stored locally in Electron `userData` JSON settings.
- Solver status and hotkey run updates are shown in the in-app activity log.
