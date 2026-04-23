# Active Read Coach (MVP)

Chrome extension that inserts active-reading multiple choice checkpoints between passage chunks on article-like pages.

## What is implemented now

- Manifest V3 extension shell with background service worker
- Content script that detects article-like pages and builds passage chunks
- Inline quiz cards inserted between passages
- Multiple choice retry loop (wrong answer -> try again)
- Correct answer flow that reveals key ideas for the passage
- Per-page progress persistence in `chrome.storage.local`
- Popup toggle and options page
- **AI Provider System**: Pluggable providers with mock and Ollama support
  - **Mock Provider**: Local, no external calls (default)
  - **Local Ollama**: Real AI using Ollama for question generation (see [OLLAMA_SETUP.md](OLLAMA_SETUP.md))

## How to Use Local Ollama

For the best experience with real AI-generated questions:

1. [Install and setup Ollama](https://ollama.ai)
2. Pull a model: `ollama pull llama2` (or another model)
3. Start Ollama: `ollama serve`
4. Open extension options and select "Local Ollama"
5. Configure host/port/model and test the connection
6. Save and start reading!

See [OLLAMA_SETUP.md](OLLAMA_SETUP.md) for detailed setup instructions.

## Current limitations

- Ollama provider only (additional providers coming: backend API, user API keys)
- Inline insertion currently targets readable article-like pages only
- No advanced segmentation features yet

## Load in Chrome

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select this folder: `c:\Users\adamj\_main\active_read`

## Architecture

### Providers

- `src/providers/ollama.js` - Ollama integration
- `src/providers/index.js` - Provider registry and routing

### Core

- `src/background/service-worker.js` - Message handler and quiz generation orchestration
- `src/content/content-script.js` - Page analysis and quiz injection
- `src/ui/options/` - Settings interface with provider configuration

## Suggested next implementation steps

1. ✅ Add Ollama provider adapter
2. Cloud backend provider (for users without local GPU)
3. User API key provider (OpenAI, Anthropic, etc.)
4. Improve segmentation using heading-aware groups
5. Add fallback overlay mode for fragile page layouts
6. Move popup/options to Svelte components with build step
