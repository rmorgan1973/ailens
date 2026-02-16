# Local Setup Guide (Ollama + whisper.cpp)

This guide helps you run AILens fully or mostly local on Windows, including:

- Local LLM inference with Ollama
- Local voice transcription with whisper.cpp
- Push-to-talk configuration
- Common troubleshooting

---

## 1) Prerequisites

- Windows 10/11
- Node.js LTS and npm
- AILens project dependencies installed (`npm install`)
- Microphone available and enabled in Windows privacy settings

Optional but recommended:

- Git
- Visual Studio Build Tools (for native builds)
- CMake (if building whisper.cpp yourself)

---

## 2) Run AILens locally

From project root:

```bash
npm install
npm run dev
```

Or, if already built:

```bash
npm run start
```

---

## 3) Ollama setup (local model)

### Install and start

1. Install Ollama from the official site.
2. Ensure Ollama is running.

Default local endpoint:

- `http://127.0.0.1:11434`

### Pull a model

Example:

```bash
ollama pull gemma3:4b
```

You can use another model, but keep one model that follows instructions well.

### Verify endpoint

```bash
curl http://127.0.0.1:11434/v1/models
```

If this returns model data, Ollama is reachable.

### Configure AILens Settings

In AILens Settings:

- OpenAI Base URL: `http://127.0.0.1:11434/v1`
- API key: `ollama` (or any non-empty string)
- Model: your pulled model (for example `gemma3:4b`)

Notes:

- Some local models are better than others for dense reasoning.
- If output quality is weak, try a stronger local model first.

---

## 4) whisper.cpp setup (local transcription)

You can use either prebuilt binaries or build from source.

### Option A: Prebuilt binaries (easier)

1. Download whisper.cpp release binaries for Windows.
2. Place runtime files in one folder, for example:

- `C:\tools\whisper\`

3. Ensure the folder contains:

- `whisper-cli.exe`
- required DLLs that ship with the release

4. Download a GGML model file (example):

- `ggml-base.en.bin`

5. Place model file, for example:

- `C:\tools\whisper\models\ggml-base.en.bin`

### Option B: Build from source

If building yourself, ensure CMake and compiler tools are installed and on `PATH`.

Example checks:

```bash
cmake --version
where cmake
```

Build whisper.cpp and confirm `whisper-cli.exe` exists.

---

## 5) Configure Push-to-Talk in AILens

In Settings → General:

- Enable Push-to-Talk
- Set PTT hotkey (example: `RightAlt`)
- Transcription provider: `Local whisper.cpp (CLI)`
- whisper.cpp binary path: point to `whisper-cli.exe` or its folder
- whisper.cpp model path: point to model file or model folder

Then test by holding PTT, speaking, and releasing.

---

## 6) Recommended local workflow

- Use PTT for speech input
- Use screenshot + OCR capture as normal
- Let local transcription + local model handle most requests
- Keep external lookup enabled when answers depend on external facts

---

## 7) Troubleshooting

### Ollama model list fails

- Confirm Ollama process is running
- Confirm base URL is exactly `http://127.0.0.1:11434/v1`
- Test with `curl http://127.0.0.1:11434/v1/models`

### Transcription fails with 404 on local endpoint

- This usually means your configured provider endpoint does not implement transcription
- Use `Local whisper.cpp (CLI)` provider for local transcription

### whisper binary not found / ENOENT

- Verify `whisper-cli.exe` path exists
- If setting a folder path, ensure it contains `whisper-cli.exe`
- Confirm DLL dependencies are in the same folder or resolvable

### whisper model not found

- Verify model file path exists
- If using folder path, ensure expected `.bin` model file is present

### PTT records but transcript is empty

- Check microphone input device in Windows
- Check app microphone permission
- Try a larger or English-specific model (`ggml-base.en.bin`)
- Speak longer before releasing PTT

### Screen capture seems wrong/blank

- Verify display scaling permissions and capture permissions
- On macOS, enable Screen Recording permission

---

## 8) Quality tips for better answers

- Ask explicit questions (for example, include exact decision or risk)
- Include any known context in your prompt if OCR is noisy
- Use models with better instruction-following for decision-heavy tasks

---

## 9) Privacy notes

- whisper.cpp mode keeps transcription local
- Ollama mode keeps generation local
- External lookup may still use web retrieval depending on app settings

If you need fully offline operation, disable external lookup in Settings.
