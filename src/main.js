const path = require("node:path");
const fs = require("node:fs/promises");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { app, BrowserWindow, ipcMain, globalShortcut } = require("electron");
const screenshot = require("screenshot-desktop");
const { GoogleGenerativeAI } = require("@google/generative-ai");
require("dotenv").config();

const DEFAULT_SETTINGS = {
  geminiApiKey: "",
  primaryModel: "gemini-2.0-flash",
  fallbackModels: "gemini-2.0-flash-lite,gemini-1.5-flash",
  hotkey: "Control+Alt+F1",
  solverPrompt:
    "Solve the problem shown on this screen. Return only the final answer unless the prompt explicitly asks for explanation.",
  sendDelayMs: 2800,
  charDelayMs: 8,
  autoSend: true,
  maxOutputChars: 900
};

let mainWindow = null;
let cachedSettings = null;
let registeredHotkey = null;
let solverBusy = false;

function clampNumber(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function normalizeSettings(source = {}) {
  const fallbackModels = String(source.fallbackModels ?? DEFAULT_SETTINGS.fallbackModels)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .join(",");

  const solverPrompt =
    String(source.solverPrompt ?? source.systemPrompt ?? DEFAULT_SETTINGS.solverPrompt).trim() ||
    DEFAULT_SETTINGS.solverPrompt;

  return {
    geminiApiKey: String(source.geminiApiKey ?? "").trim(),
    primaryModel: String(source.primaryModel ?? DEFAULT_SETTINGS.primaryModel).trim() || DEFAULT_SETTINGS.primaryModel,
    fallbackModels: fallbackModels || DEFAULT_SETTINGS.fallbackModels,
    hotkey: String(source.hotkey ?? DEFAULT_SETTINGS.hotkey).trim() || DEFAULT_SETTINGS.hotkey,
    solverPrompt,
    sendDelayMs: clampNumber(source.sendDelayMs, 800, 15000, DEFAULT_SETTINGS.sendDelayMs),
    charDelayMs: clampNumber(source.charDelayMs, 0, 120, DEFAULT_SETTINGS.charDelayMs),
    autoSend: typeof source.autoSend === "boolean" ? source.autoSend : DEFAULT_SETTINGS.autoSend,
    maxOutputChars: clampNumber(source.maxOutputChars, 80, 4000, DEFAULT_SETTINGS.maxOutputChars)
  };
}

function settingsPath() {
  return path.join(app.getPath("userData"), "voice-wispr-settings.json");
}

async function loadSettings() {
  if (cachedSettings) {
    return cachedSettings;
  }

  try {
    const raw = await fs.readFile(settingsPath(), "utf8");
    const parsed = JSON.parse(raw);
    cachedSettings = normalizeSettings({ ...DEFAULT_SETTINGS, ...parsed });
    return cachedSettings;
  } catch {
    cachedSettings = normalizeSettings(DEFAULT_SETTINGS);
    return cachedSettings;
  }
}

async function saveSettings(partial = {}) {
  const current = await loadSettings();
  const merged = normalizeSettings({ ...current, ...partial });
  await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
  await fs.writeFile(settingsPath(), JSON.stringify(merged, null, 2), "utf8");
  cachedSettings = merged;
  return merged;
}

function emitStatus(message, level = "info", extra = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send("voice-wispr:status", {
    message: String(message),
    level,
    time: Date.now(),
    ...extra
  });
}

function modelChain(settings) {
  const candidates = [
    settings.primaryModel,
    ...settings.fallbackModels
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
  ];
  return [...new Set(candidates)];
}

function isRateOrQuotaError(error) {
  if (!error || typeof error !== "object") {
    return false;
  }
  const message = `${error.message ?? ""} ${error.statusText ?? ""}`.toLowerCase();
  return (
    error.status === 429 ||
    message.includes("quota") ||
    message.includes("too many requests") ||
    message.includes("rate limit")
  );
}

function cleanModelText(value) {
  return String(value ?? "")
    .replace(/```(?:json|text|markdown)?/gi, "")
    .replace(/```/g, "")
    .trim();
}

function asErrorMessage(error, fallback) {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === "string" && error) {
    return error;
  }
  return fallback;
}

async function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stderr = "";

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(stderr.trim() || `${command} exited with code ${code}`));
    });
  });
}

async function sendToActiveWindow(text) {
  if (process.platform !== "win32") {
    throw new Error("Auto typing currently supports Windows only.");
  }

  const settings = await loadSettings();
  const scriptPath = path.join(__dirname, "..", "scripts", "type-message.ps1");
  const tempPath = path.join(app.getPath("temp"), `voice-wispr-${randomUUID()}.txt`);
  await fs.writeFile(tempPath, text, "utf8");

  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-TextFile",
    tempPath,
    "-DelayMs",
    String(settings.sendDelayMs),
    "-CharDelayMs",
    String(settings.charDelayMs)
  ];

  if (settings.autoSend) {
    args.push("-AutoSend");
  }

  try {
    await runCommand("powershell.exe", args);
    return {
      scheduledAfterMs: settings.sendDelayMs,
      autoSend: settings.autoSend
    };
  } finally {
    await fs.unlink(tempPath).catch(() => {});
  }
}

async function captureScreenPng() {
  const png = await screenshot({ format: "png" });
  if (!Buffer.isBuffer(png)) {
    throw new Error("Failed to capture screenshot as PNG buffer.");
  }
  return png;
}

function solvePrompt(settings, hint) {
  const userHint = String(hint ?? "").trim();
  const hintSection = userHint ? `User hint/context:\n${userHint}\n\n` : "";
  return `${settings.solverPrompt}

${hintSection}Rules:
- Reply with the final answer only unless explanation is explicitly requested.
- Keep it concise and directly usable.
- Max ${settings.maxOutputChars} characters.`;
}

async function solveScreen(payload = {}) {
  if (solverBusy) {
    throw new Error("Solver already running. Wait for the current run to finish.");
  }

  solverBusy = true;
  try {
    const settings = await loadSettings();
    const apiKey = settings.geminiApiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("Gemini API key missing. Add it in Settings or GEMINI_API_KEY.");
    }

    emitStatus("Capturing current screen...", "info");
    const imageBuffer = await captureScreenPng();
    const imageBase64 = imageBuffer.toString("base64");

    emitStatus("Solving screen content with Gemini...", "info");
    const gemini = new GoogleGenerativeAI(apiKey);
    const prompt = solvePrompt(settings, payload.hint);
    let lastError = null;

    for (const modelName of modelChain(settings)) {
      const model = gemini.getGenerativeModel({ model: modelName });

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const response = await model.generateContent({
            contents: [
              {
                role: "user",
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: "image/png",
                      data: imageBase64
                    }
                  }
                ]
              }
            ]
          });

          const text = cleanModelText(response?.response?.text?.());
          if (!text) {
            throw new Error("Gemini returned empty output.");
          }

          const answer = text.slice(0, settings.maxOutputChars);
          emitStatus(`Solved with ${modelName}. Typing answer into active window...`, "info", { model: modelName });
          const sent = await sendToActiveWindow(answer);
          emitStatus(`Done. Answer typed${sent.autoSend ? " and submitted." : "."}`, "success", {
            model: modelName,
            answer
          });

          return {
            answer,
            model: modelName,
            ...sent
          };
        } catch (error) {
          lastError = error;
          if (isRateOrQuotaError(error)) {
            break;
          }
        }
      }
    }

    throw new Error(`Gemini solve failed. ${asErrorMessage(lastError, "Unknown model error.")}`);
  } catch (error) {
    emitStatus(asErrorMessage(error, "Solver failed."), "error");
    throw error;
  } finally {
    solverBusy = false;
  }
}

function registerHotkey(settings) {
  if (registeredHotkey && globalShortcut.isRegistered(registeredHotkey)) {
    globalShortcut.unregister(registeredHotkey);
  }

  const accelerator = settings.hotkey || DEFAULT_SETTINGS.hotkey;
  let ok = false;
  try {
    ok = globalShortcut.register(accelerator, () => {
      void solveScreen({ trigger: "hotkey" });
    });
  } catch (error) {
    const message = asErrorMessage(error, `Invalid hotkey: ${accelerator}`);
    registeredHotkey = null;
    emitStatus(message, "error");
    return { ok: false, hotkey: accelerator };
  }

  if (!ok) {
    registeredHotkey = null;
    emitStatus(`Failed to register hotkey: ${accelerator}`, "error");
    return { ok: false, hotkey: accelerator };
  }

  registeredHotkey = accelerator;
  emitStatus(`Hotkey ready: ${accelerator}`, "success", { hotkey: accelerator });
  return { ok: true, hotkey: accelerator };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 860,
    autoHideMenuBar: true,
    backgroundColor: "#0b0f14",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
}

function registerIpc() {
  ipcMain.handle("voice-wispr:get-settings", async () => loadSettings());

  ipcMain.handle("voice-wispr:save-settings", async (_event, partial) => {
    const saved = await saveSettings(partial);
    const hotkeyResult = registerHotkey(saved);
    return { ...saved, hotkeyRegistered: hotkeyResult.ok };
  });

  ipcMain.handle("voice-wispr:solve-now", async (_event, payload) => solveScreen(payload));
}

app.whenReady().then(async () => {
  registerIpc();
  const settings = await loadSettings();
  createWindow();
  registerHotkey(settings);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
