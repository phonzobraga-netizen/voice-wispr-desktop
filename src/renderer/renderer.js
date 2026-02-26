const settingsForm = document.getElementById("settings-form");
const apiKeyInput = document.getElementById("gemini-api-key");
const primaryModelInput = document.getElementById("primary-model");
const fallbackModelsInput = document.getElementById("fallback-models");
const hotkeyInput = document.getElementById("hotkey");
const solverPromptInput = document.getElementById("solver-prompt");
const sendDelayInput = document.getElementById("send-delay-ms");
const charDelayInput = document.getElementById("char-delay-ms");
const maxOutputCharsInput = document.getElementById("max-output-chars");
const autoSendInput = document.getElementById("auto-send");

const solveHintInput = document.getElementById("solve-hint");
const solveNowButton = document.getElementById("solve-now");
const lastAnswerInput = document.getElementById("last-answer");
const activityLogInput = document.getElementById("activity-log");
const statusEl = document.getElementById("status");

let appBusy = false;

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString();
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function appendLog(message) {
  const prefix = `[${formatTime(Date.now())}] `;
  activityLogInput.value = `${prefix}${message}\n${activityLogInput.value}`.trim();
}

function updateButtonStates() {
  solveNowButton.disabled = appBusy;
}

function setBusy(value) {
  appBusy = value;
  updateButtonStates();
}

function applySettings(settings) {
  apiKeyInput.value = settings.geminiApiKey || "";
  primaryModelInput.value = settings.primaryModel || "gemini-2.0-flash";
  fallbackModelsInput.value = settings.fallbackModels || "gemini-2.0-flash-lite,gemini-1.5-flash";
  hotkeyInput.value = settings.hotkey || "Control+Alt+F1";
  solverPromptInput.value = settings.solverPrompt || "";
  sendDelayInput.value = String(settings.sendDelayMs ?? 2800);
  charDelayInput.value = String(settings.charDelayMs ?? 8);
  maxOutputCharsInput.value = String(settings.maxOutputChars ?? 900);
  autoSendInput.checked = Boolean(settings.autoSend);
}

function collectSettings() {
  return {
    geminiApiKey: apiKeyInput.value.trim(),
    primaryModel: primaryModelInput.value.trim(),
    fallbackModels: fallbackModelsInput.value.trim(),
    hotkey: hotkeyInput.value.trim(),
    solverPrompt: solverPromptInput.value.trim(),
    sendDelayMs: Number(sendDelayInput.value),
    charDelayMs: Number(charDelayInput.value),
    maxOutputChars: Number(maxOutputCharsInput.value),
    autoSend: autoSendInput.checked
  };
}

async function saveSettings() {
  const saved = await window.voiceWispr.saveSettings(collectSettings());
  applySettings(saved);
  return saved;
}

function registerStatusFeed() {
  window.voiceWispr.onStatus((payload) => {
    const message = String(payload?.message ?? "Unknown status event");
    const level = String(payload?.level ?? "info");
    const isError = level === "error";
    if (typeof payload?.answer === "string" && payload.answer.trim()) {
      lastAnswerInput.value = payload.answer.trim();
    }
    setStatus(message, isError);
    appendLog(`${level.toUpperCase()}: ${message}`);
  });
}

async function runSolveNow() {
  setBusy(true);
  try {
    const saved = await saveSettings();
    if (!saved.hotkeyRegistered) {
      appendLog(`ERROR: Failed to register hotkey "${saved.hotkey}".`);
    }

    setStatus("Starting screen solve...", false);
    const result = await window.voiceWispr.solveNow({
      hint: solveHintInput.value.trim(),
      trigger: "manual"
    });

    lastAnswerInput.value = result.answer;
    appendLog(
      `SUCCESS: Solved with ${result.model}. Typed answer${result.autoSend ? " and submitted" : ""}.`
    );
    setStatus(`Solved with ${result.model}.`, false);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(message, true);
    appendLog(`ERROR: ${message}`);
  } finally {
    setBusy(false);
  }
}

async function boot() {
  try {
    const settings = await window.voiceWispr.getSettings();
    applySettings(settings);
    registerStatusFeed();
    updateButtonStates();
    setStatus("Ready. Press your hotkey or click Solve Current Screen Now.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(message, true);
    appendLog(`ERROR: ${message}`);
  }
}

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const saved = await saveSettings();
    if (saved.hotkeyRegistered) {
      setStatus(`Settings saved. Hotkey active: ${saved.hotkey}`, false);
      appendLog(`INFO: Settings saved. Hotkey active: ${saved.hotkey}`);
    } else {
      setStatus(`Settings saved, but hotkey failed: ${saved.hotkey}`, true);
      appendLog(`ERROR: Hotkey registration failed: ${saved.hotkey}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(message, true);
    appendLog(`ERROR: ${message}`);
  }
});

solveNowButton.addEventListener("click", runSolveNow);

boot();
