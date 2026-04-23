const toggleButton = document.getElementById("toggle");
const openOptionsButton = document.getElementById("openOptions");
const statusEl = document.getElementById("status");

init().catch(() => {
  statusEl.textContent = "Could not load extension settings.";
});

async function init() {
  const response = await sendMessage({ type: "active-read:get-settings" });
  if (!response?.ok) {
    throw new Error("Settings unavailable");
  }

  applyState(response.settings.enabled);

  toggleButton.addEventListener("click", async () => {
    const nextEnabled = toggleButton.dataset.enabled !== "true";
    const nextSettings = { ...response.settings, enabled: nextEnabled };

    const save = await sendMessage({
      type: "active-read:save-settings",
      payload: nextSettings,
    });

    if (!save?.ok) {
      statusEl.textContent = "Could not update state.";
      return;
    }

    response.settings = nextSettings;
    applyState(nextEnabled);
  });

  openOptionsButton.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });
}

function applyState(enabled) {
  toggleButton.dataset.enabled = String(enabled);
  toggleButton.textContent = enabled ? "Disable On Pages" : "Enable On Pages";
  statusEl.textContent = enabled ? "Active reading prompts are enabled." : "Prompts are disabled.";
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
