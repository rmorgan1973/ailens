export type CaptureMode = 'active-window' | 'full-screen';
export type Theme = 'dark' | 'light';

export interface AppSettings {
  openaiBaseUrl: string;
  model: string;
  captureMode: CaptureMode;
  theme: Theme;
  cursorZoomPercent: number;
  captureHotkey: string;
  autoSpeak: boolean;
  verboseOutput: boolean;
  openScreenshotAfterCapture: boolean;
  enableExternalLookup: boolean;
  enablePTT: boolean;
  pttHotkey: string;
  transcriptionProvider: 'openai' | 'whisper-cpp' | 'none';
  whisperCppBinaryPath: string;
  whisperCppModelPath: string;
  hasApiKey: boolean;
}

export interface SaveSettingsInput {
  openaiBaseUrl: string;
  model: string;
  captureMode: CaptureMode;
  theme: Theme;
  cursorZoomPercent: number;
  captureHotkey: string;
  autoSpeak: boolean;
  verboseOutput: boolean;
  openScreenshotAfterCapture: boolean;
  enableExternalLookup: boolean;
  enablePTT: boolean;
  pttHotkey: string;
  transcriptionProvider: 'openai' | 'whisper-cpp' | 'none';
  whisperCppBinaryPath: string;
  whisperCppModelPath: string;
  apiKey?: string;
}

export interface PttAudioInput {
  audioBase64: string;
  mimeType: string;
}

export interface PttTranscriptionResult {
  text: string;
}

export interface TestConnectionInput {
  openaiBaseUrl: string;
  model: string;
  apiKey?: string;
}

export interface ListModelsInput {
  openaiBaseUrl?: string;
  apiKey?: string;
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
}

export interface WhisperPathValidationInput {
  binaryPath?: string;
  modelPath?: string;
}

export interface WhisperPathValidationResult {
  ok: boolean;
  message: string;
  resolvedBinaryPath?: string;
  resolvedModelPath?: string;
}

export interface CaptureResult {
  imageBase64: string;
  cursorZoomImageBase64?: string;
  cursorZoomImagesBase64?: string[];
  mimeType: 'image/png';
  note?: string;
  debugImagePath?: string;
  debugCursorZoomImagePath?: string;
  debugImageOpened?: boolean;
  activeWindowTitle?: string;
  activeWindowOwnerName?: string;
  mouseX?: number;
  mouseY?: number;
}

export interface CaptureActiveWindowInput {
  hideAppBeforeCapture?: boolean;
}

export interface AskResult {
  text: string;
  needsClarification?: boolean;
  searchUsed?: boolean;
  searchSummary?: string;
}

export interface ScreenContextMetadata {
  activeWindowTitle?: string;
  activeWindowOwnerName?: string;
  mouseX?: number;
  mouseY?: number;
}

export interface AskWithImageInput {
  promptText: string;
  imageBase64?: string;
  cursorZoomImageBase64?: string;
  cursorZoomImagesBase64?: string[];
  metadata?: ScreenContextMetadata;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  pending?: boolean;
}

export interface RendererApi {
  getSettings: () => Promise<AppSettings>;
  saveSettings: (input: SaveSettingsInput) => Promise<AppSettings>;
  listModels: (input?: ListModelsInput) => Promise<string[]>;
  testConnection: (input: TestConnectionInput) => Promise<TestConnectionResult>;
  browseWhisperBinaryPath: () => Promise<string>;
  browseWhisperModelPath: () => Promise<string>;
  validateWhisperPaths: (input?: WhisperPathValidationInput) => Promise<WhisperPathValidationResult>;
  captureActiveWindow: (input?: CaptureActiveWindowInput) => Promise<CaptureResult>;
  clearDebugScreenshot: () => Promise<boolean>;
  openLastDebugScreenshot: () => Promise<boolean>;
  openLastDebugZoomScreenshot: () => Promise<boolean>;
  askWithImage: (input: AskWithImageInput) => Promise<AskResult>;
  transcribePttAudio: (input: PttAudioInput) => Promise<PttTranscriptionResult>;
  cancelAsk: () => Promise<boolean>;
  openSettingsWindow: () => Promise<void>;
  showMainWindow: () => Promise<void>;
  closeSettingsWindow: () => Promise<void>;
  returnToChat: (message: string) => Promise<void>;
  onCaptureHotkey: (handler: (payload?: { showChatAfterCapture?: boolean }) => void) => () => void;
  onPttStart: (handler: () => void) => () => void;
  onPttStop: (handler: () => void) => () => void;
  onSystemMessage: (handler: (message: string) => void) => () => void;
}
