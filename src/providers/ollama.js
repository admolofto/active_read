/**
 * Ollama local AI provider
 * Connects to a running Ollama instance for question generation
 */

/**
 * Generates a quiz using Ollama API
 * @param {string} chunkText - The passage text to generate questions about
 * @param {string} chunkId - The unique identifier for this chunk
 * @param {Object} settings - Provider settings including ollama host/port and model
 * @returns {Promise<{chunkId, questions, keyIdeas}>}
 */
export async function generateQuiz(chunkText, chunkId, settings) {
  const host = settings.ollamaHost || "localhost";
  const port = settings.ollamaPort || 11434;
  const model = settings.ollamaModel || "llama2";

  const ollamaUrl = `http://${host}:${port}/api/generate`;
  console.log("[Ollama] Generating quiz with URL:", ollamaUrl, "Model:", model);

  // Simplified prompt that's easier for models to follow
  const userPrompt = `Generate ${settings.maxQuestionsPerChunk} multiple choice questions about this section context. Return ONLY valid JSON, no other text.

Rules:
- Use ONLY the context provided below.
- Do not reference any material from earlier or later sections.
- Focus on ideas that appear in this context above the checkpoint.

PASSAGE:
${chunkText}

Return this exact JSON structure:
{
  "questions": [
    {"prompt": "question?", "choices": ["A", "B", "C", "D"], "correctIndex": 0, "hint": "hint", "explanation": "explanation"}
  ],
  "keyIdeas": ["idea1", "idea2", "idea3"]
}`;

  try {
    console.log("[Ollama] Sending request to:", ollamaUrl);
    console.log("[Ollama] Request body:", { model, temperature: 0.5, stream: false });
    
    const response = await fetch(ollamaUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt: userPrompt,
        stream: false,
        temperature: 0.5,
      }),
    });

    console.log("[Ollama] Response status:", response.status, response.statusText);

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[Ollama] Error response body:", errorText);
      if (response.status === 403) {
        throw new Error(
          "Ollama rejected the extension origin (HTTP 403). Set OLLAMA_ORIGINS to allow chrome-extension://* and restart Ollama."
        );
      }
      throw new Error(`Ollama API error: ${response.status} ${response.statusText}. Body: ${errorText.substring(0, 200)}`);
    }

    const data = await response.json();
    console.log("[Ollama] Response received, text length:", data.response?.length || 0);
    const responseText = data.response.trim();
    console.log("[Ollama] Raw response (first 300 chars):", responseText.substring(0, 300));

    // Try to extract JSON - try multiple patterns
    let jsonMatch = responseText.match(/\{[\s\S]*\}/);
    
    // If no match, try removing markdown code blocks
    if (!jsonMatch) {
      const cleaned = responseText
        .replace(/```json\n?/g, "")
        .replace(/```\n?/g, "")
        .trim();
      jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    }

    if (!jsonMatch) {
      console.error("[Ollama] Could not find JSON in response. Raw text:", responseText);
      throw new Error(`Could not extract JSON from response. Got: ${responseText.substring(0, 200)}`);
    }

    console.log("[Ollama] Found JSON, parsing...");
    const jsonStr = jsonMatch[0];
    
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch (e) {
      console.error("[Ollama] JSON parse error:", e.message);
      console.error("[Ollama] Attempted to parse:", jsonStr.substring(0, 300));
      throw new Error(`Invalid JSON: ${e.message}`);
    }

    console.log("[Ollama] Parsed successfully - question count:", parsed.questions?.length);

    // Validate response structure
    if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
      console.error("[Ollama] Invalid questions array:", parsed.questions);
      throw new Error("No valid questions in response");
    }

    // Build questions with validation
    const questions = parsed.questions.slice(0, settings.maxQuestionsPerChunk).map((q, i) => {
      // Ensure choices is an array with exactly 4 items
      let choices = Array.isArray(q.choices) ? q.choices : [];
      if (choices.length === 0) {
        choices = ["Option A", "Option B", "Option C", "Option D"];
      }
      if (choices.length < 4) {
        choices = [...choices, ...["Option A", "Option B", "Option C", "Option D"].slice(choices.length)];
      }
      choices = choices.slice(0, 4).map(String);

      // Validate correctIndex
      let correctIndex = 0;
      if (typeof q.correctIndex === "number" && q.correctIndex >= 0 && q.correctIndex < 4) {
        correctIndex = q.correctIndex;
      }

      return {
        id: `${chunkId}-q${i + 1}`,
        prompt: String(q.prompt || "What is the main idea?").substring(0, 200),
        choices,
        correctIndex,
        hint: String(q.hint || "Review the key points.").substring(0, 100),
        explanation: String(q.explanation || "This answer best captures the main idea.").substring(0, 150),
      };
    });

    // Extract key ideas
    const keyIdeas = (Array.isArray(parsed.keyIdeas) ? parsed.keyIdeas : [])
      .slice(0, 3)
      .map(String)
      .filter(Boolean);
    
    if (keyIdeas.length === 0) {
      keyIdeas.push("Key insight from the passage");
    }

    const result = {
      chunkId,
      questions,
      keyIdeas,
    };

    console.log("[Ollama] Returning result with", questions.length, "questions");
    return result;
  } catch (error) {
    console.error("[Ollama] Error during generation:", error.message);
    throw new Error(`Ollama generation failed: ${error.message}`);
  }
}

/**
 * Selects checkpoint candidates using Ollama.
 * @param {Array<{id: string, sectionTitle: string, excerpt: string, sectionContextText: string}>} candidates
 * @param {string} frequency - low|medium|high
 * @param {Object} settings - Provider settings
 * @returns {Promise<string[]>}
 */
export async function selectCheckpointCandidates(candidates, frequency, settings) {
  const host = settings.ollamaHost || "localhost";
  const port = settings.ollamaPort || 11434;
  const model = settings.ollamaModel || "llama2";
  const ollamaUrl = `http://${host}:${port}/api/generate`;

  const targetCount = getTargetCount(candidates.length, frequency);
  const compactCandidates = candidates.map((candidate, index) => ({
    rank: index + 1,
    id: candidate.id,
    sectionTitle: candidate.sectionTitle || "Section",
    excerpt: String(candidate.excerpt || "").slice(0, 260),
  }));

  const prompt = `Select the most important reading checkpoints.

Rules:
- Choose exactly ${targetCount} checkpoint IDs.
- Prefer checkpoints after substantial explanatory text.
- Do not choose checkpoints that are redundant in the same section.
- Return ONLY valid JSON.

Candidates:
${JSON.stringify(compactCandidates, null, 2)}

Return this exact JSON structure:
{
  "selectedIds": ["chunk-2", "chunk-5"]
}`;

  try {
    const response = await fetch(ollamaUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        temperature: 0.2,
      }),
    });

    if (!response.ok) {
      throw new Error(`Ollama API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const responseText = (data.response || "").trim();
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("Could not extract JSON from placement response");
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const requestedIds = Array.isArray(parsed.selectedIds) ? parsed.selectedIds.map(String) : [];
    const validIds = new Set(candidates.map((item) => item.id));
    const selected = requestedIds.filter((id) => validIds.has(id));

    if (selected.length) {
      return selected.slice(0, targetCount);
    }

    return fallbackSelection(candidates, targetCount);
  } catch (error) {
    console.error("[Ollama] Placement selection failed:", error.message);
    return fallbackSelection(candidates, targetCount);
  }
}

function getTargetCount(total, frequency) {
  const ratioByFrequency = {
    low: 0.22,
    medium: 0.36,
    high: 0.52,
  };

  const ratio = ratioByFrequency[frequency] || ratioByFrequency.medium;
  return Math.max(1, Math.min(total, Math.round(total * ratio)));
}

function fallbackSelection(candidates, targetCount) {
  if (!candidates.length) {
    return [];
  }

  const step = Math.max(1, Math.floor(candidates.length / targetCount));
  const selected = [];

  for (let i = step - 1; i < candidates.length && selected.length < targetCount; i += step) {
    selected.push(candidates[i].id);
  }

  if (!selected.length) {
    selected.push(candidates[candidates.length - 1].id);
  }

  return selected;
}

/**
 * Test connection to Ollama instance
 * @param {string} host - Ollama host (default: localhost)
 * @param {number} port - Ollama port (default: 11434)
 * @returns {Promise<{ok: boolean, error?: string, models?: string[]}>}
 */
export async function testConnection(host = "localhost", port = 11434, preferredModel = "") {
  const tagsUrl = `http://${host}:${port}/api/tags`;
  console.log("[Ollama] Testing connection to:", tagsUrl);

  try {
    const response = await fetch(tagsUrl, {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });

    console.log("[Ollama] Test connection response status:", response.status);

    if (!response.ok) {
      const errorText = await response.text();
      const errorMsg = `HTTP ${response.status}: ${errorText.substring(0, 100)}`;
      console.error("[Ollama] Connection test failed:", errorMsg);
      return { ok: false, error: errorMsg };
    }

    const data = await response.json();
    const models = data.models ? data.models.map((m) => m.name) : [];

    if (!models.length) {
      return { ok: false, error: "Connected to Ollama, but no models are available." };
    }

    // Validate the same endpoint used by quiz generation to catch origin-policy issues early.
    const testModel = preferredModel && models.includes(preferredModel) ? preferredModel : models[0];
    const testBody = {
      model: testModel,
      prompt: "Respond with exactly: ok",
      stream: false,
    };
    const generateUrl = `http://${host}:${port}/api/generate`;
    const generateResponse = await fetch(generateUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(testBody),
      signal: AbortSignal.timeout(8000),
    });

    if (!generateResponse.ok) {
      if (generateResponse.status === 403) {
        return {
          ok: false,
          error:
            "Ollama is reachable, but /api/generate is forbidden for extension origin. Set OLLAMA_ORIGINS=chrome-extension://* and restart Ollama.",
          models,
        };
      }

      const body = await generateResponse.text();
      return {
        ok: false,
        error: `Generate check failed: HTTP ${generateResponse.status} ${body.substring(0, 120)}`,
        models,
      };
    }

    console.log("[Ollama] Connection successful. Models:", models);
    return { ok: true, models };
  } catch (error) {
    console.error("[Ollama] Connection test error:", error.message);
    return { ok: false, error: error.message };
  }
}
