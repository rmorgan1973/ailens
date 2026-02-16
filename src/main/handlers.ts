import { BrowserWindow, dialog, ipcMain } from 'electron';
import type {
  AskWithImageInput,
  CaptureActiveWindowInput,
  ListModelsInput,
  PttAudioInput,
  SaveSettingsInput,
  TestConnectionInput,
  WhisperPathValidationInput
} from '../shared/types';
import type { CaptureDebugService } from './services/CaptureDebugService';
import type { OpenAIService } from './services/OpenAIService';
import type { ScreenCaptureService } from './services/ScreenCaptureService';
import type { SettingsService } from './services/SettingsService';

type RegisterIpcHandlersOptions = {
  settingsService: SettingsService;
  screenCaptureService: ScreenCaptureService;
  captureDebugService: CaptureDebugService;
  openAIService: OpenAIService;
  openSettingsWindow: () => void;
  showMainWindow: () => void;
  hideMainWindowForCapture: () => boolean;
  restoreMainWindowAfterCapture: () => void;
  registerCaptureHotkey: () => Promise<void>;
  normalizeCaptureHotkey: (input: string) => string;
  validateCaptureHotkeyFormat: (accelerator: string) => void;
  validateCaptureHotkeyAvailability: (accelerator: string) => void;
  restartPttService: () => Promise<void>;
  transcribePttAudio: (audioBytes: Buffer, mimeType: string) => Promise<string>;
  validateWhisperPaths: (
    input?: WhisperPathValidationInput
  ) => Promise<{ ok: boolean; message: string; resolvedBinaryPath?: string; resolvedModelPath?: string }>;
  getMainWindow: () => BrowserWindow | null;
};

export function registerIpcHandlers(options: RegisterIpcHandlersOptions) {
  const {
    settingsService,
    screenCaptureService,
    captureDebugService,
    openAIService,
    openSettingsWindow,
    showMainWindow,
    hideMainWindowForCapture,
    restoreMainWindowAfterCapture,
    registerCaptureHotkey,
    normalizeCaptureHotkey,
    validateCaptureHotkeyFormat,
    validateCaptureHotkeyAvailability,
    restartPttService,
    transcribePttAudio,
    validateWhisperPaths,
    getMainWindow
  } = options;

  ipcMain.handle('window:open-settings', async () => {
    openSettingsWindow();
  });

  ipcMain.handle('window:show-main', async () => {
    showMainWindow();
  });

  ipcMain.handle('window:close-self', async (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipcMain.handle('window:return-to-chat', async (event, payload: { message?: string }) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    senderWindow?.close();
    showMainWindow();
    getMainWindow()?.webContents.send('chat:system-message', {
      message: payload?.message || 'Settings updated successfully.'
    });
  });

  ipcMain.handle('settings:get', async () => settingsService.readSettings());

  ipcMain.handle('settings:save', async (_event, input: SaveSettingsInput) => {
    if (!input?.openaiBaseUrl || !input?.model || !input?.captureHotkey) {
      throw new Error('OpenAI Base URL, model, and capture hotkey are required.');
    }

    const normalizedCaptureHotkey = normalizeCaptureHotkey(input.captureHotkey);
    validateCaptureHotkeyFormat(normalizedCaptureHotkey);
    validateCaptureHotkeyAvailability(normalizedCaptureHotkey);

    const updated = await settingsService.writeSettings({
      ...input,
      captureHotkey: normalizedCaptureHotkey,
      enableExternalLookup: Boolean(input.enableExternalLookup)
    });
    await registerCaptureHotkey();
    await restartPttService();
    return updated;
  });

  ipcMain.handle('models:list', async (_event, input?: ListModelsInput) => {
    return openAIService.listAvailableModels(input);
  });

  ipcMain.handle('openai:test-connection', async (_event, input: TestConnectionInput) => {
    return openAIService.testConnection(input);
  });

  ipcMain.handle('openai:cancel-request', async () => {
    return openAIService.cancelActiveRequest();
  });

  ipcMain.handle('paths:select-whisper-binary', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select whisper.cpp binary or root folder',
      properties: ['openFile', 'openDirectory'],
      filters: [
        { name: 'Executable', extensions: ['exe'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    });
    if (result.canceled || result.filePaths.length === 0) {
      return '';
    }
    return result.filePaths[0];
  });

  ipcMain.handle('paths:select-whisper-model', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select whisper.cpp model file or model folder',
      properties: ['openFile', 'openDirectory'],
      filters: [
        { name: 'Whisper Model', extensions: ['bin'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    });
    if (result.canceled || result.filePaths.length === 0) {
      return '';
    }
    return result.filePaths[0];
  });

  ipcMain.handle('whisper:validate-paths', async (_event, input?: WhisperPathValidationInput) => {
    return validateWhisperPaths(input);
  });

  ipcMain.handle('capture:active-window', async (_event, input?: CaptureActiveWindowInput) => {
    const shouldHideMainWindow = Boolean(input?.hideAppBeforeCapture);
    let wasHiddenForCapture = false;

    if (shouldHideMainWindow) {
      wasHiddenForCapture = hideMainWindowForCapture();
      await new Promise((resolve) => setTimeout(resolve, 320));
    }

    try {
      const capture = await screenCaptureService.captureActiveWindow(
        shouldHideMainWindow
          ? {
              avoidProcessId: process.pid,
              avoidOwnerNames: ['electron', 'ailens.exe', 'ailens'],
              avoidTitleIncludes: ['ailens', 'chat'],
              waitForExternalWindowMs: 2200,
              pollIntervalMs: 90
            }
          : undefined
      );
      const debugImagePath = captureDebugService.saveCaptureImage(capture.imageBase64);
      const debugCursorZoomImagePath = capture.cursorZoomImageBase64
        ? captureDebugService.saveCaptureImage(
            capture.cursorZoomImageBase64,
            captureDebugService.getLatestCaptureZoomPath()
          )
        : undefined;
      if (!capture.cursorZoomImageBase64) {
        captureDebugService.deleteLatestCaptureZoom();
      }
      const settings = await settingsService.readSettings();
      let debugImageOpened = false;
      if (settings.openScreenshotAfterCapture) {
        await captureDebugService.openImage(debugImagePath);
        debugImageOpened = true;
      }

      return {
        ...capture,
        debugImagePath,
        debugCursorZoomImagePath,
        debugImageOpened
      };
    } finally {
      if (wasHiddenForCapture) {
        restoreMainWindowAfterCapture();
      }
    }
  });

  ipcMain.handle('capture:clear-debug-image', async () => captureDebugService.deleteLatestCapture());

  ipcMain.handle('capture:open-debug-image', async () => captureDebugService.openLatestCapture());

  ipcMain.handle('capture:open-debug-zoom-image', async () =>
    captureDebugService.openLatestCaptureZoom()
  );

  ipcMain.handle(
    'openai:ask-with-image',
    async (_event, payload: AskWithImageInput) => {
      const promptText = payload?.promptText?.trim();
      if (!promptText) {
        throw new Error('Prompt cannot be empty.');
      }
      return openAIService.askWithImage(payload);
    }
  );

  ipcMain.handle('ptt:audio', async (_event, payload: PttAudioInput) => {
    const mimeType = String(payload?.mimeType || '').trim();
    const audioBase64 = String(payload?.audioBase64 || '').trim();
    if (!mimeType || !audioBase64) {
      throw new Error('PTT audio payload is invalid.');
    }

    const audioBytes = Buffer.from(audioBase64, 'base64');
    if (audioBytes.length === 0) {
      throw new Error('PTT audio payload is empty.');
    }

    const text = await transcribePttAudio(audioBytes, mimeType);
    return { text };
  });
}
