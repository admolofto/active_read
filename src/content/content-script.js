const ACTIVE_READ_ROOT_ATTR = "data-active-read-root";
const ACTIVE_READ_CARD_CLASS = "ar-card";
const ACTIVE_READ_CHUNK_CLASS = "ar-chunk-anchor";
const ACTIVE_READ_SETTINGS_KEY = "settings";
const ACTIVE_READ_PROGRESS_PREFIX = "activeReadProgress:";
const MIN_SECTION_WORDS_FOR_CHECKPOINT = 55;
const MIN_CHUNK_WORDS_FOR_CHECKPOINT = 35;
const MIN_END_OF_SECTION_CHUNK_WORDS = 12;
const MAX_TRAILING_WORDS_FOR_SECTION_SHIFT = 220;
const HEADER_LIKE_MAX_WORDS = 14;
const HEADER_LIKE_MAX_CHARS = 120;

const STATE = {
  settings: null,
  chunkStates: new Map(),
  pendingQuizzes: new Map(),
  initialized: false,
};

init().catch(() => {
  // Swallow startup errors to avoid breaking host pages.
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "sync" || !changes[ACTIVE_READ_SETTINGS_KEY]) {
    return;
  }

  STATE.settings = { ...STATE.settings, ...changes[ACTIVE_READ_SETTINGS_KEY].newValue };
  if (!STATE.settings.enabled) {
    clearInjectedCards();
  }
});

async function init() {
  const response = await sendRuntimeMessage({ type: "active-read:get-settings" });
  if (!response?.ok) {
    return;
  }

  STATE.settings = response.settings;

  if (!STATE.settings.enabled) {
    return;
  }

  const contentRoot = await waitForContentRoot(10000);
  if (!contentRoot) {
    return;
  }

  const chunks = extractChunks(contentRoot);
  if (!isArticleLikePage(chunks)) {
    return;
  }

  const selectedChunks = await selectCheckpointChunks(chunks);
  if (!selectedChunks.length) {
    return;
  }

  await restoreProgress(selectedChunks);
  injectCards(selectedChunks);
  STATE.initialized = true;

  if (STATE.settings.autoGenerateOnLoad) {
    prefetchQuizzes(selectedChunks);
  }
}

function isArticleLikePage(chunks) {
  if (!chunks?.length) {
    return false;
  }

  return chunks.length >= 3;
}

function extractChunks(root) {
  const units = getReadingUnits(root);
  const chunks = [];
  let sectionTitle = "Introduction";
  let sectionIndex = 0;
  let sectionTextParts = [];
  let index = 0;

  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i];

    if (unit.type === "header") {
      sectionTitle = unit.text;
      sectionIndex += 1;
      sectionTextParts = [];
      continue;
    }

    let chunkText = unit.text;
    let anchorElement = unit.element;

    const nextUnit = units[i + 1];
    const shouldMergeWithNext =
      unit.words < 70 && nextUnit && nextUnit.type === "text" && nextUnit.words < 90;

    if (shouldMergeWithNext) {
      chunkText = `${chunkText} ${nextUnit.text}`;
      anchorElement = nextUnit.element;
      i += 1;
    }

    const followingUnit = units[i + 1];
    const isSectionBoundaryChunk = !followingUnit || followingUnit.type === "header";

    const chunkWords = countWords(chunkText);
    const minWordsForExtraction = isSectionBoundaryChunk ? MIN_END_OF_SECTION_CHUNK_WORDS : 25;
    if (chunkWords < minWordsForExtraction || chunkWords > 420) {
      continue;
    }

    sectionTextParts.push(chunkText);
    index += 1;

    chunks.push({
      id: `chunk-${index}`,
      text: chunkText,
      sectionContextText: sectionTextParts.join(" "),
      sectionTitle,
      sectionIndex,
      anchorElement,
    });
  }

  return chunks;
}

async function selectCheckpointChunks(chunks) {
  if (!chunks.length) {
    return [];
  }

  const eligibleChunks = getEligibleCheckpointChunks(chunks);
  if (!eligibleChunks.length) {
    return [];
  }

  const mode = STATE.settings?.checkpointPlacementMode || "fixed";
  if (mode === "ai") {
    const aiSelected = await selectAICheckpointChunks(eligibleChunks);
    if (aiSelected.length) {
      return rebalanceSectionTailCheckpoints(chunks, aiSelected);
    }
  }

  const fixedSelected = selectFixedCheckpointChunks(eligibleChunks);
  return rebalanceSectionTailCheckpoints(chunks, fixedSelected);
}

function getEligibleCheckpointChunks(chunks) {
  const lastChunkIdBySection = new Map();
  for (const chunk of chunks) {
    lastChunkIdBySection.set(String(chunk.sectionIndex || 0), chunk.id);
  }

  return chunks.filter((chunk) => {
    const chunkWords = countWords(chunk.text || "");
    const sectionWords = countWords(chunk.sectionContextText || "");
    const sectionKey = String(chunk.sectionIndex || 0);
    const isLastInSection = lastChunkIdBySection.get(sectionKey) === chunk.id;
    const minChunkWords = isLastInSection
      ? MIN_END_OF_SECTION_CHUNK_WORDS
      : MIN_CHUNK_WORDS_FOR_CHECKPOINT;

    if (chunkWords < minChunkWords) {
      return false;
    }

    if (sectionWords < MIN_SECTION_WORDS_FOR_CHECKPOINT) {
      return false;
    }

    return true;
  });
}

function rebalanceSectionTailCheckpoints(allChunks, selectedChunks) {
  if (!selectedChunks.length) {
    return selectedChunks;
  }

  const selectedIds = new Set(selectedChunks.map((chunk) => chunk.id));
  const chunksBySection = new Map();

  for (const chunk of allChunks) {
    const key = String(chunk.sectionIndex || 0);
    if (!chunksBySection.has(key)) {
      chunksBySection.set(key, []);
    }

    chunksBySection.get(key).push(chunk);
  }

  for (const sectionChunks of chunksBySection.values()) {
    if (sectionChunks.length < 2) {
      continue;
    }

    const selectedInSection = sectionChunks.filter((chunk) => selectedIds.has(chunk.id));
    if (!selectedInSection.length) {
      continue;
    }

    const lastSectionChunk = sectionChunks[sectionChunks.length - 1];
    const lastSelectedChunk = selectedInSection[selectedInSection.length - 1];
    if (lastSelectedChunk.id === lastSectionChunk.id) {
      continue;
    }

    const lastSelectedIndex = sectionChunks.findIndex((chunk) => chunk.id === lastSelectedChunk.id);
    if (lastSelectedIndex < 0 || lastSelectedIndex >= sectionChunks.length - 1) {
      continue;
    }

    const trailingChunks = sectionChunks.slice(lastSelectedIndex + 1);
    const trailingWordCount = trailingChunks.reduce(
      (sum, chunk) => sum + countWords(chunk.text || ""),
      0
    );

    const shouldShiftToSectionEnd =
      trailingChunks.length === 1 || trailingWordCount <= MAX_TRAILING_WORDS_FOR_SECTION_SHIFT;

    if (!shouldShiftToSectionEnd) {
      continue;
    }

    selectedIds.delete(lastSelectedChunk.id);
    selectedIds.add(lastSectionChunk.id);
  }

  return allChunks.filter((chunk) => selectedIds.has(chunk.id));
}

function selectFixedCheckpointChunks(chunks) {
  const raw = Number(STATE.settings?.fixedCheckpointFrequency || 2);
  const step = Math.max(1, Math.min(3, raw));

  if (step === 1) {
    return chunks;
  }

  const selected = chunks.filter((_, index) => (index + 1) % step === 0);
  return selected.length ? selected : [chunks[Math.min(chunks.length - 1, step - 1)]];
}

async function selectAICheckpointChunks(chunks) {
  const response = await sendRuntimeMessage({
    type: "active-read:select-checkpoints-ai",
    payload: {
      frequency: STATE.settings?.aiCheckpointFrequency || "medium",
      candidates: chunks.map((chunk) => ({
        id: chunk.id,
        sectionTitle: chunk.sectionTitle,
        excerpt: chunk.text.slice(0, 260),
        sectionContextText: chunk.sectionContextText,
      })),
    },
  });

  if (!response?.ok) {
    return [];
  }

  const selectedIds = new Set(response.result?.selectedIds || []);
  return chunks.filter((chunk) => selectedIds.has(chunk.id));
}

function injectCards(chunks) {
  for (const chunk of chunks) {
    const anchor = document.createElement("div");
    anchor.className = ACTIVE_READ_CHUNK_CLASS;
    anchor.setAttribute(ACTIVE_READ_ROOT_ATTR, "true");
    chunk.anchorElement.insertAdjacentElement("afterend", anchor);

    const card = createCardShell(chunk);
    applyCardColumnLayout(card, chunk.anchorElement);
    applyCardTypography(card, chunk.anchorElement);
    anchor.insertAdjacentElement("afterend", card);

    const currentState = STATE.chunkStates.get(chunk.id);
    if (currentState?.status === "mastered") {
      renderMasteredState(card, currentState);
    }
  }
}

function applyCardColumnLayout(card, anchorElement) {
  if (!anchorElement) {
    return;
  }

  const rect = anchorElement.getBoundingClientRect();
  if (rect.width > 0) {
    card.style.setProperty("--ar-reference-width", `${Math.round(rect.width)}px`);
  }
}

function applyCardTypography(card, anchorElement) {
  if (!anchorElement) {
    return;
  }

  const styles = window.getComputedStyle(anchorElement);
  setCssVarIfPresent(card, "--ar-font-family", styles.fontFamily);
  setCssVarIfPresent(card, "--ar-font-size", styles.fontSize);
  setCssVarIfPresent(card, "--ar-line-height", styles.lineHeight);
  setCssVarIfPresent(card, "--ar-letter-spacing", styles.letterSpacing);
  setCssVarIfPresent(card, "--ar-word-spacing", styles.wordSpacing);
  setCssVarIfPresent(card, "--ar-text-color", styles.color);
}

function setCssVarIfPresent(element, name, value) {
  if (!value || value === "normal") {
    return;
  }

  element.style.setProperty(name, value);
}

async function waitForContentRoot(timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const root = selectPrimaryContentRoot();
    if (root) {
      return root;
    }

    await new Promise((resolve) => setTimeout(resolve, 350));
  }

  return null;
}

function selectPrimaryContentRoot() {
  const priorityRoots = [
    "#content-library-content-panel",
    "[id*='content-library-content-panel']",
    ".framework-perseus.perseus-article",
    "article",
    "main article",
    "main",
  ];

  for (const selector of priorityRoots) {
    const root = document.querySelector(selector);
    if (!root || !isVisible(root)) {
      continue;
    }

    const textLength = root.textContent.trim().replace(/\s+/g, " ").length;
    if (textLength >= 900) {
      return root;
    }
  }

  return null;
}

function getReadingUnits(root) {
  const selectors = [
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "[role='heading']",
    "p",
    "div.paragraph",
    "blockquote",
    "li",
    "[data-testid='paragraph']",
  ];

  const rawBlocks = Array.from(root.querySelectorAll(selectors.join(",")));
  const filtered = [];
  const seen = new Set();

  for (const block of rawBlocks) {
    if (isNoiseContainer(block)) {
      continue;
    }

    if (!isVisible(block)) {
      continue;
    }

    const text = block.textContent.trim().replace(/\s+/g, " ");
    if (!text) {
      continue;
    }

    const isHeader = isHeaderLikeBlock(block, text);
    if (!isHeader) {
      const words = countWords(text);
      if (words < 8 || words > 260) {
        continue;
      }
    }

    const signature = `${text.slice(0, 120)}::${text.length}`;
    if (seen.has(signature)) {
      continue;
    }

    seen.add(signature);
    filtered.push({
      type: isHeader ? "header" : "text",
      text,
      words: countWords(text),
      element: block,
    });
  }

  return filtered;
}

function isHeaderLikeBlock(block, text) {
  if (/^H[1-6]$/.test(block.tagName) || block.getAttribute("role") === "heading") {
    return true;
  }

  const normalized = String(text || "").trim();
  if (!normalized) {
    return false;
  }

  const className = typeof block.className === "string" ? block.className : "";
  const hasHeadingClass = /\b(heading|headline|title|section-title|khan-heading)\b/i.test(className);
  if (
    hasHeadingClass &&
    normalized.length <= HEADER_LIKE_MAX_CHARS &&
    countWords(normalized) <= HEADER_LIKE_MAX_WORDS &&
    !/[.!?]$/.test(normalized)
  ) {
    return true;
  }

  const strong = block.querySelector("strong");
  if (!strong) {
    return false;
  }

  const strongText = strong.textContent.trim().replace(/\s+/g, " ");
  if (!strongText) {
    return false;
  }

  const strongCoverage = strongText.length / Math.max(1, normalized.length);
  if (strongCoverage < 0.65) {
    return false;
  }

  const strongWords = countWords(strongText);
  const isShortTitle = strongWords > 0 && strongWords <= HEADER_LIKE_MAX_WORDS;
  const hasTitleLength = strongText.length <= HEADER_LIKE_MAX_CHARS;
  const looksSentenceLike = /[.!?]$/.test(strongText);
  const startsUpper = /^[A-Z]/.test(strongText);

  return isShortTitle && hasTitleLength && !looksSentenceLike && startsUpper;
}

function countWords(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function isNoiseContainer(element) {
  const skipSelectors = [
    "#onetrust-consent-sdk",
    "#onetrust-pc-sdk",
    "header",
    "footer",
    "nav",
    "aside",
    "[role='dialog']",
    "[aria-modal='true']",
    "[data-testid*='cookie']",
    "[id*='cookie']",
    "[class*='cookie']",
  ];

  return skipSelectors.some((selector) => element.closest(selector));
}

function createCardShell(chunk) {
  const card = document.createElement("section");
  card.className = ACTIVE_READ_CARD_CLASS;
  card.setAttribute(ACTIVE_READ_ROOT_ATTR, "true");
  card.dataset.chunkId = chunk.id;

  const header = document.createElement("div");
  header.className = "ar-header";

  const titleGroup = document.createElement("div");
  titleGroup.className = "ar-header-title";

  const actions = document.createElement("div");
  actions.className = "ar-header-actions";

  const title = document.createElement("h3");
  title.textContent = "Active Read Checkpoint";

  const subtitle = document.createElement("p");
  subtitle.className = "ar-header-subtitle";
  subtitle.textContent = "Pause and answer before moving on.";

  const toggleButton = document.createElement("button");
  toggleButton.className = "ar-button ar-button-secondary ar-toggle-button";
  toggleButton.type = "button";
  toggleButton.textContent = "Minimize";
  toggleButton.setAttribute("aria-expanded", "true");
  toggleButton.addEventListener("click", () => {
    const shouldCollapse = !card.classList.contains("ar-card-collapsed");
    setCardCollapsed(card, shouldCollapse);
  });

  const body = document.createElement("div");
  body.className = "ar-body";

  const startButton = document.createElement("button");
  startButton.className = "ar-button ar-button-primary";
  startButton.textContent = "Start Questions";
  startButton.addEventListener("click", async () => {
    startButton.disabled = true;
    subtitle.remove();
    revealCardToggle(card);
    setCardCollapsed(card, false);
    await runQuizFlow(card, chunk);
  });

  titleGroup.appendChild(title);
  titleGroup.appendChild(subtitle);
  actions.appendChild(toggleButton);
  header.appendChild(titleGroup);
  header.appendChild(actions);
  body.appendChild(startButton);
  card.appendChild(header);
  card.appendChild(body);

  return card;
}

function revealCardToggle(card) {
  const toggleButton = card.querySelector(".ar-toggle-button");
  if (!toggleButton) {
    return;
  }

  toggleButton.classList.add("is-visible");
}

function setCardCollapsed(card, isCollapsed) {
  card.classList.toggle("ar-card-collapsed", isCollapsed);

  const toggleButton = card.querySelector(".ar-toggle-button");
  if (!toggleButton) {
    return;
  }

  toggleButton.textContent = isCollapsed ? "Expand" : "Minimize";
  toggleButton.setAttribute("aria-expanded", String(!isCollapsed));
}

async function runQuizFlow(card, chunk) {
  revealCardToggle(card);
  const body = card.querySelector(".ar-body");
  body.replaceChildren();

  // Use pre-generated quiz if available, otherwise fetch now
  let quiz;
  const cached = STATE.pendingQuizzes.get(chunk.id);
  if (cached) {
    STATE.pendingQuizzes.delete(chunk.id);
    quiz = cached;
  } else {
    const loading = document.createElement("p");
    loading.className = "ar-status";
    const spinner = document.createElement("span");
    spinner.className = "ar-spinner";
    spinner.setAttribute("aria-hidden", "true");

    const loadingText = document.createElement("span");
    loadingText.textContent = "Generating questions...";

    loading.appendChild(spinner);
    loading.appendChild(loadingText);
    body.appendChild(loading);

    const response = await sendRuntimeMessage({
      type: "active-read:generate-quiz",
      payload: { chunkId: chunk.id, chunkText: chunk.sectionContextText || chunk.text },
    });

    if (!response?.ok) {
      loading.textContent = "Could not generate questions for this passage.";
      return;
    }

    quiz = response.quiz;
    body.replaceChildren();
  }
  let questionIndex = 0;
  const answers = [];
  const totalQuestions = quiz.questions.length;

  while (questionIndex < quiz.questions.length) {
    const question = quiz.questions[questionIndex];
    const result = await askQuestion(body, question, questionIndex + 1, totalQuestions);
    answers.push({ questionId: question.id, attempts: result.attempts, correct: true });
    questionIndex += 1;
  }

  const masteredState = {
    status: "mastered",
    keyIdeas: quiz.keyIdeas,
    completedAt: new Date().toISOString(),
    answers,
  };

  STATE.chunkStates.set(chunk.id, masteredState);
  await persistChunkProgress(chunk.id, masteredState);
  renderMasteredState(card, masteredState);
}

function askQuestion(container, question, currentQuestionNumber, totalQuestions) {
  return new Promise((resolve) => {
    container.replaceChildren();

    // Add progress display if there are multiple questions.
    if (totalQuestions > 1) {
      const progress = createQuestionProgress(currentQuestionNumber, totalQuestions);
      container.appendChild(progress);
    }

    const prompt = document.createElement("p");
    prompt.className = "ar-question";
    prompt.textContent = question.prompt;

    const choicesList = document.createElement("div");
    choicesList.className = "ar-choices";

    const feedback = document.createElement("p");
    feedback.className = "ar-feedback";

    let attempts = 0;
    let selectedIndex = null;

    question.choices.forEach((choiceText, index) => {
      const button = document.createElement("button");
      button.className = "ar-choice";
      button.type = "button";
      button.textContent = `${String.fromCharCode(65 + index)}. ${choiceText}`;

      button.addEventListener("click", () => {
        selectedIndex = index;
        for (const child of choicesList.children) {
          child.classList.remove("selected");
        }
        button.classList.add("selected");
      });

      choicesList.appendChild(button);
    });

    const submitButton = document.createElement("button");
    submitButton.className = "ar-button ar-button-primary";
    submitButton.textContent = "Submit Answer";

    submitButton.addEventListener("click", () => {
      if (selectedIndex === null) {
        feedback.textContent = "Choose an option first.";
        feedback.className = "ar-feedback ar-feedback-warn";
        return;
      }

      attempts += 1;
      const isCorrect = selectedIndex === question.correctIndex;

      if (isCorrect) {
        resolve({ attempts });
        return;
      }

      feedback.textContent = "❌ Try again.";
      feedback.className = "ar-feedback ar-feedback-error";
    });

    container.appendChild(prompt);
    container.appendChild(choicesList);
    container.appendChild(submitButton);
    container.appendChild(feedback);
  });
}

function createQuestionProgress(currentQuestionNumber, totalQuestions) {
  const wrapper = document.createElement("div");
  wrapper.className = "ar-progress";
  wrapper.setAttribute("role", "progressbar");
  wrapper.setAttribute("aria-label", "Question progress");
  wrapper.setAttribute("aria-valuemin", "1");
  wrapper.setAttribute("aria-valuemax", String(totalQuestions));
  wrapper.setAttribute("aria-valuenow", String(currentQuestionNumber));

  const steps = document.createElement("div");
  steps.className = "ar-progress-steps";

  for (let index = 1; index <= totalQuestions; index += 1) {
    const step = document.createElement("span");
    step.className = "ar-progress-step";

    if (index < currentQuestionNumber) {
      step.classList.add("is-complete");
    } else if (index === currentQuestionNumber) {
      step.classList.add("is-current");
    }
    step.setAttribute("aria-hidden", "true");
    steps.appendChild(step);
  }

  wrapper.appendChild(steps);
  return wrapper;
}

function renderMasteredState(card, state) {
  revealCardToggle(card);
  const body = card.querySelector(".ar-body");
  body.replaceChildren();

  const success = document.createElement("p");
  success.className = "ar-feedback ar-feedback-success";
  success.textContent = "You got it right. Key ideas from this passage:";

  const list = document.createElement("ul");
  list.className = "ar-key-ideas";

  for (const idea of state.keyIdeas || []) {
    const normalizedIdea = String(idea || "")
      .replace(/^\s*(?:[-*•]+|\d+[.)])\s+/, "")
      .trim();
    if (!normalizedIdea) {
      continue;
    }

    const item = document.createElement("li");
    item.textContent = normalizedIdea;
    list.appendChild(item);
  }

  body.appendChild(success);
  body.appendChild(list);
}

async function restoreProgress(chunks) {
  const key = getProgressKey();
  const data = await chrome.storage.local.get(key);
  const saved = data[key]?.chunks || {};

  for (const chunk of chunks) {
    if (saved[chunk.id]) {
      STATE.chunkStates.set(chunk.id, saved[chunk.id]);
    }
  }
}

async function persistChunkProgress(chunkId, chunkState) {
  const key = getProgressKey();
  const data = await chrome.storage.local.get(key);
  const current = data[key] || { url: location.href, chunks: {} };

  current.chunks[chunkId] = chunkState;
  await chrome.storage.local.set({ [key]: current });
}

function getProgressKey() {
  return `${ACTIVE_READ_PROGRESS_PREFIX}${location.origin}${location.pathname}`;
}

async function prefetchQuizzes(chunks) {
  for (const chunk of chunks) {
    if (STATE.chunkStates.get(chunk.id)?.status === "mastered") {
      continue;
    }

    const response = await sendRuntimeMessage({
      type: "active-read:generate-quiz",
      payload: { chunkId: chunk.id, chunkText: chunk.sectionContextText || chunk.text },
    });

    if (response?.ok) {
      STATE.pendingQuizzes.set(chunk.id, response.quiz);
    }
  }
}

function isVisible(element) {
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

function clearInjectedCards() {
  const all = document.querySelectorAll(`[${ACTIVE_READ_ROOT_ATTR}]`);
  for (const node of all) {
    node.remove();
  }
}

function sendRuntimeMessage(message) {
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
