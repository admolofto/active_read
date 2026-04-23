const DEFAULT_SETTINGS = {
  provider: "mock",
  questionsPerChunk: "adaptive",
  maxQuestionsPerChunk: 3,
  checkpointPlacementMode: "fixed",
  fixedCheckpointFrequency: "2",
  aiCheckpointFrequency: "medium",
  retriesBeforeReveal: 3,
  enabled: true,
  autoGenerateOnLoad: false,
  ollamaHost: "localhost",
  ollamaPort: 11434,
  ollamaModel: "llama2",
};

const providerEl = document.getElementById("provider");
const questionsPerChunkEl = document.getElementById("questionsPerChunk");
const checkpointPlacementModeEl = document.getElementById("checkpointPlacementMode");
const fixedCheckpointFrequencyEl = document.getElementById("fixedCheckpointFrequency");
const aiCheckpointFrequencyEl = document.getElementById("aiCheckpointFrequency");
const fixedFrequencyFieldEl = document.getElementById("fixedFrequencyField");
const aiFrequencyFieldEl = document.getElementById("aiFrequencyField");
const retriesEl = document.getElementById("retriesBeforeReveal");
const autoGenerateOnLoadEl = document.getElementById("autoGenerateOnLoad");
const saveButton = document.getElementById("save");
const resetButton = document.getElementById("reset");
const clearProgressButton = document.getElementById("clearProgress");
const testButton = document.getElementById("testOllama");
const statusEl = document.getElementById("status");
const testStatusEl = document.getElementById("testStatus");
const clearStatusEl = document.getElementById("clearStatus");
const localConfigEl = document.getElementById("local-config");

const ollamaHostEl = document.getElementById("ollamaHost");
const ollamaPortEl = document.getElementById("ollamaPort");
const ollamaModelEl = document.getElementById("ollamaModel");

let currentSettings = { ...DEFAULT_SETTINGS };

init().catch(() => {
  statusEl.textContent = "Could not load settings.";
});

async function init() {
  const response = await sendMessage({ type: "active-read:get-settings" });
  if (!response?.ok) {
    throw new Error("Settings unavailable");
  }

  currentSettings = { ...DEFAULT_SETTINGS, ...response.settings };
  hydrateForm(currentSettings);
  updateProviderVisibility();

  providerEl.addEventListener("change", updateProviderVisibility);
  checkpointPlacementModeEl.addEventListener("change", updatePlacementVisibility);

  saveButton.addEventListener("click", async () => {
    const nextSettings = collectFormSettings();
    console.log("[Options] Saving settings:", nextSettings);
    const saveResponse = await sendMessage({
      type: "active-read:save-settings",
      payload: nextSettings,
    });

    if (!saveResponse?.ok) {
      statusEl.textContent = "Could not save settings.";
      statusEl.className = "error";
      return;
    }

    currentSettings = nextSettings;
    statusEl.textContent = "Settings saved.";
    statusEl.className = "success";
    console.log("[Options] Settings saved successfully");
    setTimeout(() => {
      statusEl.textContent = "";
      statusEl.className = "";
    }, 3000);
  });

  resetButton.addEventListener("click", async () => {
    const saveResponse = await sendMessage({
      type: "active-read:save-settings",
      payload: DEFAULT_SETTINGS,
    });

    if (!saveResponse?.ok) {
      statusEl.textContent = "Could not reset settings.";
      statusEl.className = "error";
      return;
    }

    currentSettings = { ...DEFAULT_SETTINGS };
    hydrateForm(currentSettings);
    updateProviderVisibility();
    statusEl.textContent = "Defaults restored.";
    statusEl.className = "success";
    setTimeout(() => {
      statusEl.textContent = "";
      statusEl.className = "";
    }, 3000);
  });

  testButton.addEventListener("click", testOllamaConnection);

  clearProgressButton.addEventListener("click", async () => {
    clearProgressButton.disabled = true;
    const response = await sendMessage({ type: "active-read:clear-progress" });
    clearProgressButton.disabled = false;

    if (!response?.ok) {
      clearStatusEl.textContent = "Could not clear progress data.";
      clearStatusEl.className = "error";
    } else {
      const count = response.cleared;
      clearStatusEl.textContent =
        count === 0 ? "No saved progress to clear." : `Cleared progress for ${count} page(s).`;
      clearStatusEl.className = "success";
    }

    setTimeout(() => {
      clearStatusEl.textContent = "";
      clearStatusEl.className = "";
    }, 4000);
  });
}

function updateProviderVisibility() {
  const provider = providerEl.value;
  if (provider === "local") {
    localConfigEl.classList.add("active");
  } else {
    localConfigEl.classList.remove("active");
  }
}

async function testOllamaConnection() {
  testButton.disabled = true;
  testStatusEl.textContent = "Testing connection...";
  testStatusEl.className = "";

  try {
    const host = ollamaHostEl.value || "localhost";
    const port = Number(ollamaPortEl.value) || 11434;

    const response = await sendMessage({
      type: "active-read:test-provider",
      payload: {
        provider: "local",
        host,
        port,
        model: ollamaModelEl.value || "",
      },
    });

    if (!response?.ok) {
      testStatusEl.textContent = `Connection failed: ${response?.error || "Unknown error"}`;
      testStatusEl.className = "error";
      return;
    }

    const result = response.result;
    if (!result.ok) {
      testStatusEl.textContent = `Connection failed: ${result.error}`;
      testStatusEl.className = "error";
      return;
    }

    const modelList = result.models?.join(", ") || "No models available";
    testStatusEl.textContent = `✓ Connected! Available models: ${modelList}`;
    testStatusEl.className = "success";
  } catch (error) {
    testStatusEl.textContent = `Error: ${error.message}`;
    testStatusEl.className = "error";
  } finally {
    testButton.disabled = false;
  }
}

function hydrateForm(settings) {
  providerEl.value = settings.provider;
  questionsPerChunkEl.value = String(settings.questionsPerChunk);
  checkpointPlacementModeEl.value = settings.checkpointPlacementMode || "fixed";
  fixedCheckpointFrequencyEl.value = String(settings.fixedCheckpointFrequency || "2");
  aiCheckpointFrequencyEl.value = settings.aiCheckpointFrequency || "medium";
  retriesEl.value = String(settings.retriesBeforeReveal);
  autoGenerateOnLoadEl.checked = Boolean(settings.autoGenerateOnLoad);
  ollamaHostEl.value = settings.ollamaHost || "localhost";
  ollamaPortEl.value = settings.ollamaPort || 11434;
  ollamaModelEl.value = settings.ollamaModel || "llama2";
  updatePlacementVisibility();
}

function updatePlacementVisibility() {
  const mode = checkpointPlacementModeEl.value || "fixed";
  fixedFrequencyFieldEl.style.display = mode === "fixed" ? "block" : "none";
  aiFrequencyFieldEl.style.display = mode === "ai" ? "block" : "none";
}

function collectFormSettings() {
  const density = questionsPerChunkEl.value;
  const retries = Number(retriesEl.value) || 3;

  const newSettings = {
    ...currentSettings,
    provider: providerEl.value,
    questionsPerChunk: density,
    checkpointPlacementMode: checkpointPlacementModeEl.value || "fixed",
    fixedCheckpointFrequency: fixedCheckpointFrequencyEl.value || "2",
    aiCheckpointFrequency: aiCheckpointFrequencyEl.value || "medium",
    retriesBeforeReveal: Math.max(1, Math.min(10, retries)),
    maxQuestionsPerChunk: 3,
    autoGenerateOnLoad: autoGenerateOnLoadEl.checked,
    ollamaHost: ollamaHostEl.value || "localhost",
    ollamaPort: Number(ollamaPortEl.value) || 11434,
    ollamaModel: ollamaModelEl.value || "llama2",
  };

  console.log("[Options] Collected form settings:", newSettings);
  return newSettings;
}

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }

      resolve(response);
    });
  });
}
