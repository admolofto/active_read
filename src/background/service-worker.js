import * as providerModule from "../providers/index.js";

const ACTIVE_READ_PROGRESS_PREFIX = "activeReadProgress:";

const DEFAULT_MODEL_SETTINGS = {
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

chrome.runtime.onInstalled.addListener(async () => {
  const data = await chrome.storage.sync.get("settings");
  if (!data.settings) {
    await chrome.storage.sync.set({ settings: DEFAULT_MODEL_SETTINGS });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "active-read:get-settings") {
    chrome.storage.sync.get("settings").then((data) => {
      sendResponse({ ok: true, settings: { ...DEFAULT_MODEL_SETTINGS, ...(data.settings || {}) } });
    });
    return true;
  }

  if (message?.type === "active-read:save-settings") {
    chrome.storage.sync.set({ settings: message.payload }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message?.type === "active-read:generate-quiz") {
    handleGenerateQuiz(message.payload)
      .then((quiz) => sendResponse({ ok: true, quiz }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "active-read:test-provider") {
    handleTestProvider(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "active-read:select-checkpoints-ai") {
    handleSelectCheckpointsAI(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "active-read:clear-progress") {
    chrome.storage.local.get(null).then((allData) => {
      const progressKeys = Object.keys(allData).filter((k) =>
        k.startsWith(ACTIVE_READ_PROGRESS_PREFIX)
      );
      if (progressKeys.length === 0) {
        sendResponse({ ok: true, cleared: 0 });
        return;
      }
      chrome.storage.local.remove(progressKeys).then(() => {
        sendResponse({ ok: true, cleared: progressKeys.length });
      });
    });
    return true;
  }

  return false;
});

async function handleGenerateQuiz(payload) {
  const { chunkText, chunkId } = payload;
  const settingsData = await chrome.storage.sync.get("settings");
  const settings = { ...DEFAULT_MODEL_SETTINGS, ...(settingsData.settings || {}) };

  console.log("[Active Read] Generate quiz - Provider:", settings.provider);
  console.log("[Active Read] Settings:", {
    provider: settings.provider,
    ollamaHost: settings.ollamaHost,
    ollamaPort: settings.ollamaPort,
    ollamaModel: settings.ollamaModel,
  });

  if (settings.provider === "mock") {
    console.log("[Active Read] Using mock provider");
    return generateMockQuiz(chunkText, chunkId, settings);
  }

  if (settings.provider === "local") {
    console.log("[Active Read] Using local Ollama provider");
    try {
      const result = await providerModule.generateQuiz(chunkText, chunkId, settings);
      console.log("[Active Read] Ollama success - questions generated:", result.questions.length);
      return result;
    } catch (error) {
      console.error("[Active Read] Ollama provider error, falling back to mock:", error);
      return generateMockQuiz(chunkText, chunkId, settings);
    }
  }

  // Placeholder for future providers. For now fall back to mock.
  console.log("[Active Read] Unknown provider, falling back to mock");
  return generateMockQuiz(chunkText, chunkId, settings);
}

async function handleSelectCheckpointsAI(payload) {
  const settingsData = await chrome.storage.sync.get("settings");
  const settings = { ...DEFAULT_MODEL_SETTINGS, ...(settingsData.settings || {}) };
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  const frequency = payload?.frequency || settings.aiCheckpointFrequency;

  if (!candidates.length) {
    return { selectedIds: [] };
  }

  if (settings.provider !== "local" && settings.provider !== "ollama") {
    return { selectedIds: [] };
  }

  const selectedIds = await providerModule.selectCheckpointCandidates(candidates, frequency, settings);
  return { selectedIds };
}

async function handleTestProvider(payload) {
  const { provider, host, port, model } = payload;

  if (provider === "local" || provider === "ollama") {
    const result = await providerModule.providers.ollama.testConnection(host, port, model);
    return result;
  }

  return { ok: false, error: `Provider '${provider}' not yet implemented` };
}

function generateMockQuiz(chunkText, chunkId, settings) {
  const cleaned = normalizeText(chunkText);
  const sentences = splitSentences(cleaned);
  const complexityScore = Math.min(3, Math.max(1, Math.ceil(cleaned.split(/\s+/).length / 90)));

  const desiredCount =
    settings.questionsPerChunk === "adaptive"
      ? complexityScore
      : Math.min(settings.maxQuestionsPerChunk, Number(settings.questionsPerChunk) || 1);

  const questionCount = Math.max(1, Math.min(settings.maxQuestionsPerChunk, desiredCount));
  const questions = [];

  for (let i = 0; i < questionCount; i += 1) {
    const sentence = sentences[i % sentences.length] || cleaned;
    const answer = buildKeyPhrase(sentence);
    const distractors = buildDistractors(answer);
    const choices = shuffle([answer, ...distractors]);

    questions.push({
      id: `${chunkId}-q${i + 1}`,
      prompt: `Which option best captures a key idea from this passage?`,
      choices,
      correctIndex: choices.indexOf(answer),
      hint: `Focus on what the author emphasizes, not a side detail.`,
      explanation: `The best answer tracks the main claim from the passage.`,
    });
  }

  const keyIdeas = summarizeKeyIdeas(sentences, cleaned);

  return {
    chunkId,
    questions,
    keyIdeas,
  };
}

function normalizeText(text) {
  return (text || "")
    .replace(/\s+/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .trim();
}

function splitSentences(text) {
  const candidates = text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  return candidates.length ? candidates : [text.slice(0, 220)];
}

function buildKeyPhrase(sentence) {
  const trimmed = sentence.replace(/[.!?]+$/g, "").trim();
  const words = trimmed.split(/\s+/);

  if (words.length <= 14) {
    return capitalize(trimmed);
  }

  const snippet = `${words.slice(0, 14).join(" ")}...`;
  return capitalize(snippet);
}

function buildDistractors(correct) {
  const base = correct.replace(/\.\.\.$/, "");
  const words = base.split(/\s+/);
  const reversed = words.slice().reverse().join(" ");
  const narrowed = words.slice(0, Math.max(5, Math.floor(words.length / 2))).join(" ");
  const generic = "A minor detail that is less central to the passage";

  return [capitalize(reversed), capitalize(narrowed), generic];
}

function summarizeKeyIdeas(sentences, fallbackText) {
  const top = sentences.slice(0, 3);
  if (!top.length) {
    return [truncate(fallbackText, 110)];
  }

  return top.map((sentence) => truncate(sentence, 110));
}

function truncate(text, max) {
  if (text.length <= max) {
    return text;
  }

  return `${text.slice(0, max - 1).trim()}...`;
}

function shuffle(items) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function capitalize(value) {
  if (!value) {
    return "";
  }

  return value.charAt(0).toUpperCase() + value.slice(1);
}
