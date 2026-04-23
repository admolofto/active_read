# Ollama Setup Guide

This extension can use a local Ollama instance to generate AI-powered multiple choice questions.

## Prerequisites

- [Ollama](https://ollama.ai) installed and running on your machine or network
- A compatible model downloaded in Ollama (e.g., llama2, mistral, neural-chat)

## Installation

### 1. Install Ollama

Download and install Ollama from https://ollama.ai

### 2. Pull a Model

Open a terminal and pull a model:

```bash
ollama pull llama2
```

Other recommended models:

```bash
ollama pull mistral          # Faster, good quality
ollama pull neural-chat      # Optimized for conversational tasks
ollama pull orca-mini        # Smaller, faster
```

### 3. Start Ollama Server

Ollama runs as a service by default. If it's not running:

```bash
ollama serve
```

The server will be available at `http://localhost:11434` by default.

## Configuration in Active Read Coach

1. Open the extension options page (right-click extension → Options)
2. Select "Local Ollama" from the provider dropdown
3. Configure:
   - **Host**: `localhost` (or IP if Ollama is on another machine)
   - **Port**: `11434` (default)
   - **Model Name**: The model you pulled (e.g., `llama2`)
4. Click "Test Connection" to verify
5. Click "Save"

## Network Setup

If Ollama is on a different machine:

1. Start Ollama with network binding (on the Ollama machine):

   ```bash
   OLLAMA_HOST=0.0.0.0:11434 ollama serve
   ```

2. In extension options, set Host to the machine's IP address (e.g., `192.168.1.100`)

## Troubleshooting

### "Connection refused"

- Ensure Ollama is running
- Check that Host and Port are correct
- Make sure Ollama is listening on the network (not just localhost)

### "Model not found"

- Pull the model: `ollama pull llama2`
- Verify the model name exactly matches what you entered in settings

### Slow responses

- Try a smaller model like `orca-mini` or `neural-chat`
- Increase timeout in browser console if needed
- Ensure adequate system resources

### CORS/Network errors

- This extension uses direct HTTP calls which don't have CORS restrictions
- If using a remote machine, ensure the port is accessible

## Model Performance Notes

| Model       | Speed  | Quality   | VRAM  |
| ----------- | ------ | --------- | ----- |
| llama2      | Slow   | Excellent | 4GB+  |
| mistral     | Fast   | Good      | 3GB   |
| neural-chat | Medium | Good      | 3GB   |
| orca-mini   | Fast   | Fair      | 1.5GB |

## Fallback Behavior

If the Ollama provider fails for any reason, the extension will automatically fall back to the mock generator to ensure the quiz still loads.
