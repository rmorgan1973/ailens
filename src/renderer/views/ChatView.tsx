import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { CaptureResult, ChatMessage } from '../../shared/types';
import { PttRecorder } from '../pttRecorder';

const MAX_VISIBLE_MESSAGES = 40;
const MAX_CAPTURES_PER_SESSION = 5;

function newMessage(role: ChatMessage['role'], content: string, pending = false): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role,
    content,
    pending
  };
}

export function ChatView() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [captureCount, setCaptureCount] = useState(0);
  const [lastScreenshotContext, setLastScreenshotContext] = useState('');
  const [connectionState, setConnectionState] = useState<'checking' | 'connected' | 'disconnected'>(
    'checking'
  );
  const [activeModel, setActiveModel] = useState('');
  const [activeBaseUrl, setActiveBaseUrl] = useState('');
  const [captureHotkey, setCaptureHotkey] = useState('');
  const [pttHotkey, setPttHotkey] = useState('');
  const [enablePTT, setEnablePTT] = useState(false);
  const [isRecordingPtt, setIsRecordingPtt] = useState(false);
  const [statusDetail, setStatusDetail] = useState('');
  const [verboseOutput, setVerboseOutput] = useState(false);
  const [openScreenshotAfterCapture, setOpenScreenshotAfterCapture] = useState(true);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const hasWarnedNoSpeechRef = useRef(false);
  const pttRecorderRef = useRef(new PttRecorder());
  const pttCapturePromiseRef = useRef<Promise<CaptureResult> | null>(null);

  const canSubmit = useMemo(() => prompt.trim().length > 0 && !isBusy, [prompt, isBusy]);
  const canCapture = useMemo(() => !isBusy, [isBusy]);

  function trimMessages(next: ChatMessage[]): ChatMessage[] {
    if (next.length <= MAX_VISIBLE_MESSAGES) {
      return next;
    }
    return next.slice(next.length - MAX_VISIBLE_MESSAGES);
  }

  function simplifyAssistantText(text: string): string {
    let output = text.trim();

    output = output.replace(/^Assistant:\s*/i, '');
    output = output.replace(/^```json\s*/i, '');
    output = output.replace(/```$/i, '');

    const sectionMarker =
      '(Visible content summary|What this is|What values\\/labels mean|Possible next actions|Caution checks|Need from you)';

    output = output.replace(
      new RegExp(`^\\{\\s*"app"\\s*:[\\s\\S]*?\\}\\s*(?=${sectionMarker}\\s*:|$)`, 'i'),
      ''
    );

    output = output.replace(
      new RegExp(`^Observed evidence:[\\s\\S]*?(?=${sectionMarker}\\s*:|$)`, 'i'),
      ''
    );

    output = output.replace(/\s+(Visible content summary|What this is|What values\/labels mean|Possible next actions|Caution checks|Need from you)\s*:/gi, '\n$1:');
    output = output.replace(/\n{3,}/g, '\n\n');
    output = output.replace(/\n{3,}/g, '\n\n').trim();
    return output || text;
  }

  function buildHelpMessage(): string {
    const hotkeyHint = captureHotkey ? `Global capture hotkey: ${captureHotkey}.` : '';
    return [
      'Quick help:',
      '- Type a question and press Send for follow-up answers using recent screenshot context.',
      '- Click Capture + Ask to grab your current window and analyze it.',
      hotkeyHint,
      '- Cancel stops the active request and any current voice playback.',
      '- Auto Speak is in Settings → General.',
      '- Use Clear Chat to reset conversation and screenshot context.',
      '- Open Settings to change provider, model, or debug options.'
    ]
      .filter(Boolean)
      .join('\n');
  }

  function toConciseSpeechText(text: string): string {
    const cleaned = text
      .replace(/^Assistant:\s*/i, '')
      .replace(/\*\*/g, '')
      .replace(/`/g, '')
      .replace(/\r/g, '')
      .trim();

    const directLine = cleaned
      .split(/\n+/)
      .map((line) => line.trim())
      .find((line) => /direct\s*answer\s*:/i.test(line));

    if (directLine) {
      const spokenDirect = directLine
        .replace(/^[-*]\s*/, '')
        .replace(/\s+/g, ' ')
        .trim();
      return spokenDirect.length > 240 ? `${spokenDirect.slice(0, 237)}...` : spokenDirect;
    }

    const normalized = cleaned.replace(/\s+/g, ' ').trim();

    const lines = cleaned
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter(
        (line) =>
          !/^(What I see|Helpful answer|Confidence and uncertainty|Next steps|Possible outcomes|Safety checks|Rewording|Compare next)\s*:/i.test(
            line
          )
      );

    const bulletParts = lines
      .filter((line) => /^[-*]\s+/.test(line))
      .map((line) => line.replace(/^[-*]\s+/, '').trim())
      .slice(0, 4);

    const sentenceSource = bulletParts.length > 0 ? bulletParts.join('. ') : lines.join(' ');
    const sentences = sentenceSource
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(' ');

    const concise = sentences || normalized;
    return concise.length > 360 ? `${concise.slice(0, 357)}...` : concise;
  }

  function speakText(text: string) {
    if (!text.trim()) {
      return;
    }

    if (!('speechSynthesis' in window)) {
      if (!hasWarnedNoSpeechRef.current) {
        hasWarnedNoSpeechRef.current = true;
        setMessages((prev) =>
          trimMessages([...prev, newMessage('assistant', 'Text-to-speech is not available on this system.')])
        );
      }
      return;
    }

    const synth = window.speechSynthesis;
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(toConciseSpeechText(text));
    utterance.rate = 1.03;
    utterance.pitch = 1;
    utterance.volume = 1;
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => {
      setIsSpeaking(false);
      utteranceRef.current = null;
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
      utteranceRef.current = null;
    };

    utteranceRef.current = utterance;
    synth.speak(utterance);
  }

  function stopSpeaking() {
    if (!('speechSynthesis' in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    utteranceRef.current = null;
    setIsSpeaking(false);
  }

  function onMessagesScroll() {
    const container = messagesRef.current;
    if (!container) {
      return;
    }

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 48;
  }

  function formatUiError(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return raw
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^TypeError:\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .trim();
  }

  function formatPttError(error: unknown): string {
    const message = formatUiError(error);
    const lower = message.toLowerCase();

    if (lower.includes('notallowederror') || lower.includes('permission denied')) {
      return 'Microphone access denied. Enable microphone permission in your OS privacy settings for AILens/Electron.';
    }

    if (lower.includes('notfounderror') || lower.includes('no microphone') || lower.includes('no audio input')) {
      return 'No microphone device found. Connect a microphone and try again.';
    }

    return message || 'Push-to-talk failed.';
  }

  async function refreshStatus() {
    setConnectionState('checking');
    setStatusDetail('Checking connection...');
    try {
      const settings = await window.api.getSettings();
      setActiveModel(settings.model);
      setActiveBaseUrl(settings.openaiBaseUrl);
      setCaptureHotkey(settings.captureHotkey);
      setPttHotkey(settings.pttHotkey);
      setEnablePTT(settings.enablePTT);
      setAutoSpeak(settings.autoSpeak);
      setVerboseOutput(settings.verboseOutput);
      setOpenScreenshotAfterCapture(settings.openScreenshotAfterCapture);
      const test = await window.api.testConnection({
        openaiBaseUrl: settings.openaiBaseUrl,
        model: settings.model
      });
      setConnectionState(test.ok ? 'connected' : 'disconnected');
      setStatusDetail(test.message);
    } catch {
      setConnectionState('disconnected');
      setStatusDetail('Unable to check connection. Open Settings to verify endpoint, model, and key.');
    }
  }

  async function sendPrompt(
    withCapture: boolean,
    hideAppBeforeCapture = false,
    showChatAfterCapture = false,
    promptOverride?: string,
    preCaptured?: CaptureResult
  ) {
    const trimmed = (promptOverride ?? prompt).trim();
    if (isBusy) {
      return;
    }

    const effectivePrompt = withCapture
      ? trimmed || 'Describe what is on this screen and highlight key context.'
      : lastScreenshotContext
        ? `Use this latest screenshot context to answer follow-up questions:\n${lastScreenshotContext}\n\nUser follow-up: ${trimmed}`
        : trimmed;
    if (!effectivePrompt) {
      return;
    }

    const shouldResetForNewCapture = withCapture && captureCount >= MAX_CAPTURES_PER_SESSION;
    const resetNotice = shouldResetForNewCapture
      ? newMessage('assistant', 'Started a fresh capture session to keep context concise.')
      : null;

    const userMessage = newMessage(
      'user',
      withCapture
        ? trimmed || '[Capture] Analyze this screenshot and summarize what is happening.'
        : trimmed
    );
    const pendingMessage = newMessage('assistant', withCapture ? 'Capturing screen…' : 'Thinking…', true);

    setMessages((prev) => {
      const base = shouldResetForNewCapture ? (resetNotice ? [resetNotice] : []) : prev;
      return trimMessages([...base, userMessage, pendingMessage]);
    });
    setIsBusy(true);

    try {
      let imageBase64: string | undefined;
      let cursorZoomImageBase64: string | undefined;
      let cursorZoomImagesBase64: string[] | undefined;
      let captureNote: string | undefined;
      let captureDebugImagePath: string | undefined;
      let captureDebugCursorZoomImagePath: string | undefined;
      let captureDebugImageOpened = false;
      let activeWindowTitle: string | undefined;
      let activeWindowOwnerName: string | undefined;
      let mouseX: number | undefined;
      let mouseY: number | undefined;
      let modelPrompt = effectivePrompt;
      if (withCapture) {
        const capture = preCaptured || (await window.api.captureActiveWindow({ hideAppBeforeCapture }));
        imageBase64 = capture.imageBase64;
        cursorZoomImageBase64 = capture.cursorZoomImageBase64;
        cursorZoomImagesBase64 = capture.cursorZoomImagesBase64;
        captureNote = capture.note;
        captureDebugImagePath = capture.debugImagePath;
        captureDebugCursorZoomImagePath = capture.debugCursorZoomImagePath;
        captureDebugImageOpened = Boolean(capture.debugImageOpened);
        activeWindowTitle = capture.activeWindowTitle;
        activeWindowOwnerName = capture.activeWindowOwnerName;
        mouseX = capture.mouseX;
        mouseY = capture.mouseY;
        setCaptureCount((prev) => (shouldResetForNewCapture ? 1 : prev + 1));

        const metadataParts = [
          activeWindowOwnerName ? `owner: ${activeWindowOwnerName}` : null,
          activeWindowTitle ? `title: ${activeWindowTitle}` : null,
          mouseX !== undefined && mouseY !== undefined ? `mouse: (${mouseX}, ${mouseY})` : null
        ].filter(Boolean);
        if (metadataParts.length > 0) {
          modelPrompt = `${effectivePrompt}\n\nActive window metadata (OS-level): ${metadataParts.join(' | ')}`;
        }

        setMessages((prev) =>
          trimMessages(
            prev.map((msg) => {
              if (msg.id === pendingMessage.id) {
                return {
                  ...msg,
                  content: 'Screenshot captured. Processing…'
                };
              }
              return msg;
            })
          )
        );
      }

      const response = await window.api.askWithImage({
        promptText: modelPrompt,
        imageBase64,
        cursorZoomImageBase64,
        cursorZoomImagesBase64,
        metadata: withCapture
          ? {
              activeWindowTitle,
              activeWindowOwnerName,
              mouseX,
              mouseY
            }
          : undefined
      });
      const renderedResponseText = verboseOutput ? response.text : simplifyAssistantText(response.text);
      setMessages((prev) =>
        trimMessages(
          prev.map((msg) => {
            if (msg.id === pendingMessage.id) {
              return {
                ...msg,
                content: renderedResponseText,
                pending: false
              };
            }
            return msg;
          })
        )
      );
      if (withCapture) {
        setLastScreenshotContext(renderedResponseText.slice(0, 1200));

        if (verboseOutput && captureNote) {
          setMessages((prev) => trimMessages([...prev, newMessage('assistant', `Note: ${captureNote}`)]));
        }

        if (verboseOutput && captureDebugCursorZoomImagePath) {
          setMessages((prev) =>
            trimMessages([
              ...prev,
              newMessage('assistant', `Debug cursor-zoom screenshot saved: ${captureDebugCursorZoomImagePath}`)
            ])
          );
        }

        if (captureDebugImageOpened && captureDebugImagePath) {
          setMessages((prev) =>
            trimMessages([
              ...prev,
              newMessage('assistant', `Debug screenshot saved and opened: ${captureDebugImagePath}`)
            ])
          );
        }
      }
      if (!verboseOutput && response.needsClarification) {
        setMessages((prev) =>
          trimMessages([
            ...prev,
            newMessage('assistant', 'If you want, I can give a tighter answer if you share your exact goal in one sentence.')
          ])
        );
      }
      if (autoSpeak) {
        speakText(renderedResponseText);
      }
      setPrompt('');
    } catch (error) {
      const message = formatUiError(error) || 'Unknown error';
      const normalizedMessage = message.trim().toLowerCase();
      const renderedError = normalizedMessage.includes('timed out')
        ? 'The request took too long and timed out. Try a smaller model or retry.'
        : normalizedMessage.includes('cancelled') || normalizedMessage.includes('canceled')
          ? 'Request cancelled.'
          : `Error: ${message}`;
      setMessages((prev) =>
        trimMessages(
          prev.map((msg) => {
            if (msg.id === pendingMessage.id) {
              return {
                ...msg,
                content: renderedError,
                pending: false
              };
            }
            return msg;
          })
        )
      );
    } finally {
      setIsBusy(false);
      if (withCapture && showChatAfterCapture) {
        void window.api.showMainWindow();
      }
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await sendPrompt(false);
  }

  async function clearChatAndScreenshot() {
    setMessages([]);
    setPrompt('');
    setCaptureCount(0);
    setLastScreenshotContext('');

    try {
      await window.api.clearDebugScreenshot();
    } catch {
      setMessages((prev) =>
        trimMessages([...prev, newMessage('assistant', 'Could not delete the latest debug screenshot.')])
      );
    }
  }

  async function cancelCurrentRequest() {
    stopSpeaking();

    if (!isBusy) {
      return;
    }

    try {
      const cancelled = await window.api.cancelAsk();
      if (!cancelled) {
        return;
      }

      setMessages((prev) => trimMessages([...prev, newMessage('assistant', 'Cancelling current request...')]));
    } catch {
      setMessages((prev) =>
        trimMessages([...prev, newMessage('assistant', 'Could not cancel the current request.')])
      );
    }
  }

  useEffect(() => {
    const dispose = window.api.onCaptureHotkey((payload) => {
      void sendPrompt(true, true, Boolean(payload?.showChatAfterCapture));
    });

    return dispose;
  }, [prompt, isBusy, captureCount, lastScreenshotContext]);

  useEffect(() => {
    if (!enablePTT) {
      setIsRecordingPtt(false);
      return;
    }

    const disposeStart = window.api.onPttStart(() => {
      if (isBusy || isRecordingPtt) {
        return;
      }

      void (async () => {
        try {
          const capturePromise = window.api.captureActiveWindow({ hideAppBeforeCapture: true });
          pttCapturePromiseRef.current = capturePromise;
          void capturePromise
            .then(() => window.api.showMainWindow())
            .catch(() => undefined);
          await pttRecorderRef.current.start();
          setIsRecordingPtt(true);
        } catch (error) {
          setIsRecordingPtt(false);
          pttCapturePromiseRef.current = null;
          setMessages((prev) => trimMessages([...prev, newMessage('assistant', formatPttError(error))]));
        }
      })();
    });

    const disposeStop = window.api.onPttStop(() => {
      if (!pttRecorderRef.current.isRecording()) {
        setIsRecordingPtt(false);
        return;
      }

      void (async () => {
        try {
          const capturePromise = pttCapturePromiseRef.current;
          pttCapturePromiseRef.current = null;
          let capturedAtPress: CaptureResult | undefined;
          if (capturePromise) {
            try {
              capturedAtPress = await capturePromise;
            } catch {
              capturedAtPress = undefined;
            }
          }

          const recorded = await pttRecorderRef.current.stop();
          setIsRecordingPtt(false);

          let transcript = '';
          try {
            const transcription = await window.api.transcribePttAudio({
              audioBase64: recorded.audioBase64,
              mimeType: recorded.mimeType
            });
            transcript = String(transcription.text || '').trim();
          } catch (error) {
            const warning = formatPttError(error);
            setMessages((prev) =>
              trimMessages([
                ...prev,
                newMessage('assistant', `${warning} Continuing with fallback prompt: "Explain this screen."`)
              ])
            );
          }

          const voicePrompt = transcript ? `Voice prompt: ${transcript}` : 'Explain this screen.';
          setPrompt(transcript);
          await sendPrompt(true, true, false, voicePrompt, capturedAtPress);
        } catch (error) {
          setIsRecordingPtt(false);
          pttCapturePromiseRef.current = null;
          setMessages((prev) => trimMessages([...prev, newMessage('assistant', formatPttError(error))]));
        }
      })();
    });

    return () => {
      disposeStart();
      disposeStop();
    };
  }, [enablePTT, isBusy, isRecordingPtt, prompt, captureCount, lastScreenshotContext]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F1') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setMessages((prev) => trimMessages([...prev, newMessage('assistant', buildHelpMessage())]));
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [captureHotkey]);

  useEffect(() => {
    void refreshStatus();

    const onFocus = () => {
      void refreshStatus();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  useEffect(() => {
    const container = messagesRef.current;
    if (!container || !shouldAutoScrollRef.current) {
      return;
    }

    container.scrollTop = container.scrollHeight;
  }, [messages]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      if (pttRecorderRef.current.isRecording()) {
        void pttRecorderRef.current.stop().catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    const dispose = window.api.onSystemMessage((message) => {
      if (!message) {
        return;
      }
      setMessages((prev) => trimMessages([...prev, newMessage('assistant', message)]));
      void refreshStatus();
    });

    return dispose;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const pendingIntro = newMessage('assistant', 'Checking connection and preparing quick start...', true);
    setMessages((prev) => trimMessages([...prev, pendingIntro]));

    void (async () => {
      try {
        const settings = await window.api.getSettings();
        let whisperPathValidation: { ok: boolean; message: string } | null = null;
        if (settings.transcriptionProvider === 'whisper-cpp') {
          whisperPathValidation = await window.api.validateWhisperPaths({
            binaryPath: settings.whisperCppBinaryPath,
            modelPath: settings.whisperCppModelPath
          });
        }
        const test = await window.api.testConnection({
          openaiBaseUrl: settings.openaiBaseUrl,
          model: settings.model
        });
        setActiveModel(settings.model);
        setActiveBaseUrl(settings.openaiBaseUrl);
        setCaptureHotkey(settings.captureHotkey);
        setPttHotkey(settings.pttHotkey);
        setEnablePTT(settings.enablePTT);
        setAutoSpeak(settings.autoSpeak);
        setVerboseOutput(settings.verboseOutput);
        setOpenScreenshotAfterCapture(settings.openScreenshotAfterCapture);
        setConnectionState(test.ok ? 'connected' : 'disconnected');
        setStatusDetail(test.message);

        if (cancelled) {
          return;
        }

        if (test.ok) {
          setMessages((prev) =>
            trimMessages(
              prev.map((msg) => {
                if (msg.id === pendingIntro.id) {
                  const whisperWarning =
                    whisperPathValidation && !whisperPathValidation.ok
                      ? ` Whisper path check failed: ${whisperPathValidation.message}`
                      : '';
                  return {
                    ...msg,
                    content:
                      `Ready. Connected to ${settings.model}. Press the hotkey to capture your screen, then ask follow-up questions in chat. Use File → Settings anytime to change provider/model.${whisperWarning}`,
                    pending: false
                  };
                }
                return msg;
              })
            )
          );
          return;
        }

        setMessages((prev) =>
          trimMessages(
            prev.map((msg) => {
              if (msg.id === pendingIntro.id) {
                return {
                  ...msg,
                  content:
                    'Connection is not ready yet. I opened Settings for you. Click "Use Local Ollama", then "Refresh models", "Test connection", and "Save".',
                  pending: false
                };
              }
              return msg;
            })
          )
        );
        void window.api.openSettingsWindow();
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown startup error';
        setConnectionState('disconnected');
        setStatusDetail(message);
        if (cancelled) {
          return;
        }
        setMessages((prev) =>
          trimMessages(
            prev.map((msg) => {
              if (msg.id === pendingIntro.id) {
                return {
                  ...msg,
                  content:
                    `Startup check failed: ${message}. I opened Settings so you can configure connection and model.`,
                  pending: false
                };
              }
              return msg;
            })
          )
        );
        void window.api.openSettingsWindow();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="container">
      <header className="header">
        <h1>Chat</h1>
        <div className="statusBadge" title={statusDetail || 'Connection status'}>
          <span
            className={`statusDot ${
              connectionState === 'connected'
                ? 'connected'
                : connectionState === 'checking'
                  ? 'checking'
                  : 'disconnected'
            }`}
          />
          <span>
            {connectionState === 'connected'
              ? 'Connected'
              : connectionState === 'checking'
                ? 'Checking…'
                : 'Disconnected'}
          </span>
          {activeModel && <span>• {activeModel}</span>}
          {activeBaseUrl && <span>• {activeBaseUrl}</span>}
          {enablePTT && <span>• PTT: {pttHotkey || 'enabled'}</span>}
          {isRecordingPtt && <span>• Recording…</span>}
        </div>
      </header>

      <section className="messages" ref={messagesRef} onScroll={onMessagesScroll}>
        {messages.length === 0 ? (
          <div className="message assistant">Assistant messages will appear here.</div>
        ) : (
          messages.map((message) => (
            <div key={message.id} className={`message ${message.role}`}>
              <strong>{message.role === 'user' ? 'You' : 'Assistant'}:</strong> {message.content}
            </div>
          ))
        )}
      </section>

      <form onSubmit={onSubmit} className="inputRow">
        <input
          type="text"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Ask a question..."
          disabled={isBusy}
        />
        <button type="submit" disabled={!canSubmit}>
          Send
        </button>
        <button
          type="button"
          disabled={!canCapture}
          onClick={() => void sendPrompt(true, true)}
          title={captureHotkey ? `Hotkey: ${captureHotkey}` : 'Capture current window and ask'}
        >
          Capture + Ask
        </button>
        <button type="button" disabled={!isBusy} onClick={() => void cancelCurrentRequest()}>
          Cancel
        </button>
        <button type="button" onClick={() => stopSpeaking()} disabled={!isSpeaking}>
          Stop Voice
        </button>
        <button type="button" disabled={isBusy} onClick={() => void clearChatAndScreenshot()}>
          Clear Chat
        </button>
      </form>
    </div>
  );
}
