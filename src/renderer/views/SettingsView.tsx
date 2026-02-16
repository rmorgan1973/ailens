import { FormEvent, useEffect, useRef, useState } from 'react';
import type { CaptureMode, Theme } from '../../shared/types';

type ProviderPreset =
  | 'ollama-local'
  | 'ollama-network'
  | 'chatgpt'
  | 'anthropic-openrouter'
  | 'custom';

type SettingsTab = 'general' | 'openai' | 'debug';

export function SettingsView() {
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState('http://127.0.0.1:11434/v1');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('gemma3:4b');
  const [captureMode, setCaptureMode] = useState<CaptureMode>('active-window');
  const [theme, setTheme] = useState<Theme>('dark');
  const [cursorZoomPercent, setCursorZoomPercent] = useState(22);
  const [captureHotkey, setCaptureHotkey] = useState('Control+Shift+Space');
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [verboseOutput, setVerboseOutput] = useState(false);
  const [openScreenshotAfterCapture, setOpenScreenshotAfterCapture] = useState(true);
  const [enableExternalLookup, setEnableExternalLookup] = useState(false);
  const [enablePTT, setEnablePTT] = useState(false);
  const [pttHotkey, setPttHotkey] = useState('RightAlt');
  const [transcriptionProvider, setTranscriptionProvider] = useState<'openai' | 'whisper-cpp' | 'none'>('openai');
  const [whisperCppBinaryPath, setWhisperCppBinaryPath] = useState('');
  const [whisperCppModelPath, setWhisperCppModelPath] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [isTestingMicrophone, setIsTestingMicrophone] = useState(false);
  const [micStatus, setMicStatus] = useState<'unknown' | 'available' | 'unavailable'>('unknown');
  const [micStatusDetail, setMicStatusDetail] = useState('Not tested yet.');
  const [isOpeningDebugScreenshot, setIsOpeningDebugScreenshot] = useState(false);
  const [isOpeningDebugZoomScreenshot, setIsOpeningDebugZoomScreenshot] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [status, setStatus] = useState('');
  const [statusTone, setStatusTone] = useState<'neutral' | 'pending' | 'success' | 'error'>('neutral');
  const [logs, setLogs] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const logRef = useRef<HTMLTextAreaElement | null>(null);

  function appendLog(message: string) {
    const timestamp = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev, `[${timestamp}] ${message}`]);
  }

  function normalizeCaptureHotkey(input: string): string {
    const trimmed = input.trim();
    const lowered = trimmed.toLowerCase().replace(/\s+/g, '');
    if (['prtscr', 'printscreen', 'printscr', 'prt-sc', 'prt_sc'].includes(lowered)) {
      return 'PrintScreen';
    }

    return trimmed
      .replace(/\bcmd\b/gi, 'Command')
      .replace(/\bctrl\b/gi, 'Control')
      .replace(/\s*\+\s*/g, '+');
  }

  function validateCaptureHotkeyInput(value: string): string | null {
    if (!value.trim()) {
      return 'Capture hotkey is required.';
    }

    if (value !== 'PrintScreen' && !value.includes('+')) {
      return 'Use a combination like Control+Shift+Space, Command+Shift+Space, or PrintScreen.';
    }

    return null;
  }

  function formatUiError(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return raw
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^TypeError:\s*/i, '')
      .replace(/\s*\(.*?\)\s*$/g, '')
      .trim();
  }

  function deriveMicErrorMessage(rawError: unknown): string {
    const raw = formatUiError(rawError) || 'Unknown microphone test error';
    const normalized = raw.toLowerCase();

    if (normalized.includes('notallowederror') || normalized.includes('permission denied')) {
      return 'Permission denied. Enable microphone access in OS privacy settings.';
    }

    if (normalized.includes('notfounderror') || normalized.includes('no microphone')) {
      return 'No microphone device found. Connect a microphone and try again.';
    }

    if (normalized.includes('notreadableerror')) {
      return 'Microphone is in use by another app or unavailable right now.';
    }

    return raw;
  }

  function applyPreset(preset: ProviderPreset) {
    switch (preset) {
      case 'ollama-local':
        setOpenaiBaseUrl('http://127.0.0.1:11434/v1');
        setModel('gemma3:4b');
        appendLog('Preset applied: Ollama Local. Tip: click "Refresh models" then "Test connection".');
        break;
      case 'ollama-network':
        setOpenaiBaseUrl('http://192.168.1.100:11434/v1');
        setModel('gemma3:4b');
        appendLog(
          'Preset applied: Ollama Network. Replace 192.168.1.100 with the Ollama PC IP, then click "Test connection".'
        );
        break;
      case 'chatgpt':
        setOpenaiBaseUrl('https://api.openai.com/v1');
        setModel('gpt-4.1-mini');
        appendLog('Preset applied: ChatGPT. Enter your OpenAI API key, then test connection.');
        break;
      case 'anthropic-openrouter':
        setOpenaiBaseUrl('https://openrouter.ai/api/v1');
        setModel('anthropic/claude-3.5-sonnet');
        appendLog('Preset applied: Anthropic via OpenRouter. Enter your OpenRouter key, then test connection.');
        break;
      case 'custom':
        appendLog('Preset selected: Custom. Enter your own OpenAI-compatible Base URL, key, and model.');
        break;
      default:
        break;
    }
  }

  function applyWhisperPathPreset() {
    setWhisperCppBinaryPath('C:/tools/whisper');
    setWhisperCppModelPath('C:/tools/whisper/models');
    appendLog('Applied whisper path preset: C:/tools/whisper');
  }

  async function onPickWhisperBinaryPath() {
    try {
      const selectedPath = await window.api.browseWhisperBinaryPath();
      if (!selectedPath) {
        return;
      }
      setWhisperCppBinaryPath(selectedPath);
      appendLog(`Selected whisper binary path: ${selectedPath}`);
    } catch (error) {
      appendLog(`Could not select whisper binary path: ${formatUiError(error)}`);
    }
  }

  async function onPickWhisperModelPath() {
    try {
      const selectedPath = await window.api.browseWhisperModelPath();
      if (!selectedPath) {
        return;
      }
      setWhisperCppModelPath(selectedPath);
      appendLog(`Selected whisper model path: ${selectedPath}`);
    } catch (error) {
      appendLog(`Could not select whisper model path: ${formatUiError(error)}`);
    }
  }

  useEffect(() => {
    appendLog('Settings opened.');
    let cancelled = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicStatus('unavailable');
      setMicStatusDetail('Microphone API unavailable in this environment.');
    }

    void window.api.getSettings().then(async (settings) => {
      if (cancelled) {
        return;
      }
      setOpenaiBaseUrl(settings.openaiBaseUrl);
      setModel(settings.model);
      setCaptureMode(settings.captureMode);
      setTheme(settings.theme);
      setCursorZoomPercent(settings.cursorZoomPercent);
      setCaptureHotkey(settings.captureHotkey);
      setAutoSpeak(settings.autoSpeak);
      setVerboseOutput(settings.verboseOutput);
      setOpenScreenshotAfterCapture(settings.openScreenshotAfterCapture);
      setEnableExternalLookup(settings.enableExternalLookup);
      setEnablePTT(settings.enablePTT);
      setPttHotkey(settings.pttHotkey);
      setTranscriptionProvider(settings.transcriptionProvider);
      setWhisperCppBinaryPath(settings.whisperCppBinaryPath);
      setWhisperCppModelPath(settings.whisperCppModelPath);
      setHasApiKey(settings.hasApiKey);
      appendLog('Loaded saved settings.');

      if (settings.transcriptionProvider === 'whisper-cpp') {
        const validation = await window.api.validateWhisperPaths({
          binaryPath: settings.whisperCppBinaryPath,
          modelPath: settings.whisperCppModelPath
        });
        if (cancelled) {
          return;
        }

        if (validation.ok) {
          appendLog('Startup whisper path check passed.');
        } else {
          const message = `Startup whisper path check failed: ${validation.message}`;
          setStatus(message);
          setStatusTone('error');
          appendLog(message);
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  async function loadModels() {
    setIsLoadingModels(true);
    try {
      const availableModels = await window.api.listModels({
        openaiBaseUrl,
        apiKey: apiKey.trim().length > 0 ? apiKey.trim() : undefined
      });
      setModels(availableModels);
      if (availableModels.length > 0) {
        setModel((current) => (availableModels.includes(current) ? current : availableModels[0]));
      }
      appendLog(`Loaded ${availableModels.length} models from endpoint.`);
    } catch (error) {
      setModels([]);
      const message = error instanceof Error ? error.message : 'Unknown model refresh error';
      appendLog(`Model refresh failed: ${message}`);
    } finally {
      setIsLoadingModels(false);
    }
  }

  useEffect(() => {
    void loadModels();
  }, []);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setStatus('Saving...');
    setStatusTone('pending');
    const providedApiKey = apiKey.trim().length > 0 ? apiKey.trim() : undefined;
    const normalizedCaptureHotkey = normalizeCaptureHotkey(captureHotkey);
    const hotkeyValidationError = validateCaptureHotkeyInput(normalizedCaptureHotkey);
    if (hotkeyValidationError) {
      setStatus(hotkeyValidationError);
      setStatusTone('error');
      appendLog(`Save failed: ${hotkeyValidationError}`);
      return;
    }
    setCaptureHotkey(normalizedCaptureHotkey);

    try {
      const updated = await window.api.saveSettings({
        openaiBaseUrl,
        model,
        captureMode,
        theme,
        cursorZoomPercent,
        captureHotkey: normalizedCaptureHotkey,
        autoSpeak,
        verboseOutput,
        openScreenshotAfterCapture,
        enableExternalLookup,
        enablePTT,
        pttHotkey,
        transcriptionProvider,
        whisperCppBinaryPath,
        whisperCppModelPath,
        apiKey: providedApiKey
      });
      setHasApiKey(updated.hasApiKey);
      setAutoSpeak(updated.autoSpeak);
      setEnableExternalLookup(updated.enableExternalLookup);
      setEnablePTT(updated.enablePTT);
      setPttHotkey(updated.pttHotkey);
      setTranscriptionProvider(updated.transcriptionProvider);
      setWhisperCppBinaryPath(updated.whisperCppBinaryPath);
      setWhisperCppModelPath(updated.whisperCppModelPath);
      setApiKey('');

      const test = await window.api.testConnection({
        openaiBaseUrl,
        model,
        apiKey: providedApiKey
      });

      if (test.ok) {
        setStatus('Saved and connected. Returning to chat...');
        setStatusTone('success');
        appendLog('Settings saved and connection verified. Returning to chat.');
        await window.api.returnToChat(
          `Configuration looks good. Connected to ${openaiBaseUrl} with model ${model}. Press hotkey or click Capture + Ask to begin.`
        );
        return;
      }

      setStatus('Saved, but connection test failed. Check Settings and try again.');
      setStatusTone('error');
      appendLog(`Saved settings, but connection test failed: ${test.message}`);
    } catch (error) {
      const message = formatUiError(error) || 'Failed to save settings';
      setStatus(`Error: ${message}`);
      setStatusTone('error');
      appendLog(`Save failed: ${message}`);
    }
  }

  async function onTestConnection() {
    setIsTestingConnection(true);
    setStatus('Testing connection...');
    setStatusTone('pending');

    try {
      const result = await window.api.testConnection({
        openaiBaseUrl,
        model,
        apiKey: apiKey.trim().length > 0 ? apiKey.trim() : undefined
      });

      if (result.ok) {
        setStatus('Connection OK');
        setStatusTone('success');
      } else {
        setStatus('Connection failed');
        setStatusTone('error');
      }
      appendLog(`Connection test: ${result.message}`);
    } catch (error) {
      const message = formatUiError(error) || 'Unknown connection error';
      setStatus('Connection failed');
      setStatusTone('error');
      appendLog(`Connection test failed: ${message}`);
    } finally {
      setIsTestingConnection(false);
    }
  }

  async function onTestMicrophone() {
    setIsTestingMicrophone(true);
    setStatus('Testing microphone...');
    setStatusTone('pending');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone API is not available in this environment.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const tracks = stream.getAudioTracks();
      if (tracks.length === 0) {
        throw new Error('No microphone audio track was found.');
      }

      let hasInputDevice = true;
      if (navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        hasInputDevice = devices.some((device) => device.kind === 'audioinput');
      }

      tracks.forEach((track) => track.stop());

      if (!hasInputDevice) {
        throw new Error('No microphone input device detected.');
      }

      setStatus('Microphone is available');
      setStatusTone('success');
      setMicStatus('available');
      setMicStatusDetail('Microphone access granted and input device detected.');
      appendLog('Microphone test: microphone access granted and input device detected.');
    } catch (error) {
      const message = deriveMicErrorMessage(error);

      setStatus(message);
      setStatusTone('error');
      setMicStatus('unavailable');
      setMicStatusDetail(message);
      appendLog(`Microphone test failed: ${message}`);
    } finally {
      setIsTestingMicrophone(false);
    }
  }

  async function onOpenLastDebugScreenshot() {
    setIsOpeningDebugScreenshot(true);
    try {
      const opened = await window.api.openLastDebugScreenshot();
      if (opened) {
        appendLog('Opened latest debug screenshot.');
      } else {
        appendLog('No saved debug screenshot found yet. Capture once, then try again.');
      }
    } catch (error) {
      const message = formatUiError(error) || 'Unknown open screenshot error';
      appendLog(`Could not open latest debug screenshot: ${message}`);
    } finally {
      setIsOpeningDebugScreenshot(false);
    }
  }

  async function onOpenLastDebugZoomScreenshot() {
    setIsOpeningDebugZoomScreenshot(true);
    try {
      const opened = await window.api.openLastDebugZoomScreenshot();
      if (opened) {
        appendLog('Opened latest cursor-zoom debug screenshot.');
      } else {
        appendLog('No saved cursor-zoom screenshot found yet. Capture once, then try again.');
      }
    } catch (error) {
      const message = formatUiError(error) || 'Unknown open zoom screenshot error';
      appendLog(`Could not open latest cursor-zoom screenshot: ${message}`);
    } finally {
      setIsOpeningDebugZoomScreenshot(false);
    }
  }

  return (
    <div className="container settingsPage">
      <header className="header">
        <h1>Settings / Preferences</h1>
      </header>

      <form className="settingsForm" onSubmit={onSave}>
        <div className="settingsTabs" role="tablist" aria-label="Settings tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'general'}
            className={`settingsTab ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => setActiveTab('general')}
          >
            General
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'openai'}
            className={`settingsTab ${activeTab === 'openai' ? 'active' : ''}`}
            onClick={() => setActiveTab('openai')}
          >
            OpenAI
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'debug'}
            className={`settingsTab ${activeTab === 'debug' ? 'active' : ''}`}
            onClick={() => setActiveTab('debug')}
          >
            Debug
          </button>
        </div>

        <section className="settingsTabPanel" role="tabpanel">
          {activeTab === 'general' && (
            <>
              <label>
                Capture mode
                <select
                  value={captureMode}
                  onChange={(event) => setCaptureMode(event.target.value as CaptureMode)}
                >
                  <option value="active-window">Active Window</option>
                  <option value="full-screen">Full Screen</option>
                </select>
              </label>

              <label>
                Theme
                <select value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                </select>
              </label>

              <label>
                Capture hotkey
                <input
                  value={captureHotkey}
                  onChange={(event) => setCaptureHotkey(event.target.value)}
                  placeholder="Control+Shift+Space"
                />
                <small>
                  Examples: Control+Shift+Space (Windows/Linux), Command+Shift+Space (macOS)
                </small>
              </label>

              <label className="toggleField">
                <span className="toggleHeader">
                  <input
                    type="checkbox"
                    checked={autoSpeak}
                    onChange={(event) => setAutoSpeak(event.target.checked)}
                  />
                  <span>Auto speak assistant replies</span>
                </span>
                <small>Automatically read assistant responses aloud in chat.</small>
              </label>

              <label className="toggleField">
                <span className="toggleHeader">
                  <input
                    type="checkbox"
                    checked={enableExternalLookup}
                    onChange={(event) => setEnableExternalLookup(event.target.checked)}
                  />
                  <span>Enable external lookup</span>
                </span>
                <small>
                  Allows web searches to enrich uncertain answers (especially for games and unfamiliar content).
                </small>
                <small>
                  Warning: External snippets may be incomplete or inaccurate. Informational only — verify with official
                  sources before acting.
                </small>
              </label>

              <label className="toggleField">
                <span className="toggleHeader">
                  <input
                    type="checkbox"
                    checked={enablePTT}
                    onChange={(event) => setEnablePTT(event.target.checked)}
                  />
                  <span>Enable Push-to-Talk</span>
                </span>
                <small>Hold the configured global hotkey to record voice, release to transcribe and run capture + analysis.</small>
              </label>

              <label>
                Push-to-talk hotkey
                <input
                  value={pttHotkey}
                  onChange={(event) => setPttHotkey(event.target.value)}
                  placeholder="RightAlt"
                />
                <small>Examples: RightAlt, Control+Alt+Space, Command+Alt+Space</small>
              </label>

              <label>
                Transcription provider
                <select
                  value={transcriptionProvider}
                  onChange={(event) =>
                    setTranscriptionProvider(event.target.value as 'openai' | 'whisper-cpp' | 'none')
                  }
                >
                  <option value="openai">OpenAI (Whisper)</option>
                  <option value="whisper-cpp">Local whisper.cpp (CLI)</option>
                  <option value="none">None (disable transcription)</option>
                </select>
                <small>Microphone permission is required. If denied, enable it in OS privacy settings.</small>
              </label>

              {transcriptionProvider === 'whisper-cpp' && (
                <>
                  <div className="presetRow">
                    <button type="button" onClick={() => applyWhisperPathPreset()}>
                      Use C:/tools/whisper
                    </button>
                  </div>

                  <label>
                    whisper.cpp binary path
                    <input
                      value={whisperCppBinaryPath}
                      onChange={(event) => setWhisperCppBinaryPath(event.target.value)}
                      placeholder="C:/tools/whisper/build/bin/whisper-cli.exe"
                    />
                    <button type="button" onClick={() => void onPickWhisperBinaryPath()}>
                      ...
                    </button>
                    <small>
                      Path to whisper.cpp executable, or whisper.cpp root folder.
                    </small>
                  </label>

                  <label>
                    whisper.cpp model path
                    <input
                      value={whisperCppModelPath}
                      onChange={(event) => setWhisperCppModelPath(event.target.value)}
                      placeholder="C:/tools/whisper/models/ggml-base.en.bin"
                    />
                    <button type="button" onClick={() => void onPickWhisperModelPath()}>
                      ...
                    </button>
                    <small>Path to a GGML model file, or a folder containing ggml-*.bin models.</small>
                  </label>
                </>
              )}

              {transcriptionProvider === 'openai' &&
                /localhost|127\.0\.0\.1/i.test(openaiBaseUrl) && (
                  <small>
                    Warning: local OpenAI-compatible endpoints often do not support audio transcription. Use
                    OpenAI cloud or switch provider to whisper.cpp.
                  </small>
                )}

              <small className={`micStatusLine ${micStatus}`}>
                Mic status: {micStatusDetail}
              </small>
            </>
          )}

          {activeTab === 'openai' && (
            <>
              <div className="presetRow">
                <button type="button" onClick={() => applyPreset('ollama-local')}>
                  Use Local Ollama
                </button>
                <button type="button" onClick={() => applyPreset('ollama-network')}>
                  Use Network Ollama
                </button>
                <button type="button" onClick={() => applyPreset('chatgpt')}>
                  Use ChatGPT
                </button>
                <button type="button" onClick={() => applyPreset('anthropic-openrouter')}>
                  Use Anthropic
                </button>
                <button type="button" onClick={() => applyPreset('custom')}>
                  Custom
                </button>
              </div>

              <label>
                OpenAI Base URL
                <input value={openaiBaseUrl} onChange={(event) => setOpenaiBaseUrl(event.target.value)} />
              </label>

              <label>
                API Key
                <input
                  type="password"
                  placeholder={hasApiKey ? 'Stored in keychain/local encrypted store' : 'Enter API key'}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                />
              </label>

              <label>
                Model name
                <select value={model} onChange={(event) => setModel(event.target.value)}>
                  {model && !models.includes(model) && <option value={model}>{model}</option>}
                  {models.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <div>
                  <button type="button" onClick={() => void loadModels()} disabled={isLoadingModels}>
                    Refresh models
                  </button>
                </div>
                {isLoadingModels && <small>Loading available models...</small>}
                {!isLoadingModels && models.length === 0 && (
                  <small>Could not load model list from endpoint. Current value will still be saved.</small>
                )}
              </label>
            </>
          )}

          {activeTab === 'debug' && (
            <>
              <label className="toggleField">
                <span className="toggleHeader">
                  <input
                    type="checkbox"
                    checked={verboseOutput}
                    onChange={(event) => setVerboseOutput(event.target.checked)}
                  />
                  <span>Verbose output in chat</span>
                </span>
                <small>Show raw JSON/evidence and extra capture diagnostics in chat.</small>
              </label>

              <label className="toggleField">
                <span className="toggleHeader">
                  <input
                    type="checkbox"
                    checked={openScreenshotAfterCapture}
                    onChange={(event) => setOpenScreenshotAfterCapture(event.target.checked)}
                  />
                  <span>Open screenshot after capture</span>
                </span>
                <small>Automatically open the saved debug screenshot file after each capture.</small>
              </label>

              <label>
                Cursor zoom size: {cursorZoomPercent}%
                <input
                  type="range"
                  min={10}
                  max={80}
                  step={1}
                  value={cursorZoomPercent}
                  onChange={(event) => setCursorZoomPercent(Number(event.target.value))}
                />
                <small>Controls how large the cursor-centered zoom crop is.</small>
              </label>

              <label className="logField">
                Log
                <textarea ref={logRef} value={logs.join('\n')} readOnly rows={16} />
              </label>

              <div>
                <button
                  type="button"
                  onClick={() => void onOpenLastDebugScreenshot()}
                  disabled={isOpeningDebugScreenshot}
                >
                  Open Last Screenshot
                </button>
                <button
                  type="button"
                  onClick={() => void onOpenLastDebugZoomScreenshot()}
                  disabled={isOpeningDebugZoomScreenshot}
                >
                  Open Last Zoom Screenshot
                </button>
              </div>
            </>
          )}
        </section>

        <div className="buttonRow">
          <button type="button" onClick={() => void onTestConnection()} disabled={isTestingConnection}>
            Test connection
          </button>
          <button type="button" onClick={() => void onTestMicrophone()} disabled={isTestingMicrophone}>
            Test microphone
          </button>
          <button type="submit">Save</button>
          <button type="button" onClick={() => void window.api.closeSettingsWindow()}>
            Cancel
          </button>
        </div>

        <p className={`statusLine ${statusTone}`} aria-live="polite">
          {status}
        </p>
      </form>
    </div>
  );
}
