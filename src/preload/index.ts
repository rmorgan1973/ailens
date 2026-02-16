import { contextBridge, ipcRenderer } from 'electron';
import type {
  AskWithImageInput,
  CaptureActiveWindowInput,
  ListModelsInput,
  PttAudioInput,
  RendererApi,
  SaveSettingsInput,
  TestConnectionInput
} from '../shared/types';

const api: RendererApi = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (input: SaveSettingsInput) => ipcRenderer.invoke('settings:save', input),
  listModels: (input?: ListModelsInput) => ipcRenderer.invoke('models:list', input),
  testConnection: (input: TestConnectionInput) => ipcRenderer.invoke('openai:test-connection', input),
  browseWhisperBinaryPath: () => ipcRenderer.invoke('paths:select-whisper-binary'),
  browseWhisperModelPath: () => ipcRenderer.invoke('paths:select-whisper-model'),
  validateWhisperPaths: (input) => ipcRenderer.invoke('whisper:validate-paths', input),
  captureActiveWindow: (input?: CaptureActiveWindowInput) =>
    ipcRenderer.invoke('capture:active-window', input),
  clearDebugScreenshot: () => ipcRenderer.invoke('capture:clear-debug-image'),
  openLastDebugScreenshot: () => ipcRenderer.invoke('capture:open-debug-image'),
  openLastDebugZoomScreenshot: () => ipcRenderer.invoke('capture:open-debug-zoom-image'),
  askWithImage: (input: AskWithImageInput) => ipcRenderer.invoke('openai:ask-with-image', input),
  transcribePttAudio: (input: PttAudioInput) => ipcRenderer.invoke('ptt:audio', input),
  cancelAsk: () => ipcRenderer.invoke('openai:cancel-request'),
  openSettingsWindow: () => ipcRenderer.invoke('window:open-settings'),
  showMainWindow: () => ipcRenderer.invoke('window:show-main'),
  closeSettingsWindow: () => ipcRenderer.invoke('window:close-self'),
  returnToChat: (message: string) => ipcRenderer.invoke('window:return-to-chat', { message }),
  onCaptureHotkey: (handler: (payload?: { showChatAfterCapture?: boolean }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload?: { showChatAfterCapture?: boolean }) =>
      handler(payload);
    ipcRenderer.on('hotkey:capture-ask', listener);
    return () => ipcRenderer.off('hotkey:capture-ask', listener);
  },
  onPttStart: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on('ptt:start', listener);
    return () => ipcRenderer.off('ptt:start', listener);
  },
  onPttStop: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on('ptt:stop', listener);
    return () => ipcRenderer.off('ptt:stop', listener);
  },
  onSystemMessage: (handler: (message: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { message?: string }) => {
      handler(payload?.message || '');
    };
    ipcRenderer.on('chat:system-message', listener);
    return () => ipcRenderer.off('chat:system-message', listener);
  }
};

contextBridge.exposeInMainWorld('api', api);
