/**
 * Provider registry and factory
 */

import * as ollama from "./ollama.js";

export async function generateQuiz(chunkText, chunkId, settings) {
  const provider = settings.provider || "mock";

  if (provider === "local" || provider === "ollama") {
    return ollama.generateQuiz(chunkText, chunkId, settings);
  }

  // Fallback for future providers (backend, api-key, mock)
  throw new Error(`Provider '${provider}' not yet implemented`);
}

export async function selectCheckpointCandidates(candidates, frequency, settings) {
  const provider = settings.provider || "mock";

  if (provider === "local" || provider === "ollama") {
    return ollama.selectCheckpointCandidates(candidates, frequency, settings);
  }

  return [];
}

export const providers = {
  ollama,
};
