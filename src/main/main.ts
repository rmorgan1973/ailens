import {
  app,
  BrowserWindow,
  Tray,
  shell
} from 'electron';
import process from 'node:process';
import { ScreenCaptureService } from './services/ScreenCaptureService';
import { OpenAIService } from './services/OpenAIService';
import { SettingsService } from './services/SettingsService';
import { HotkeyService } from './services/HotkeyService';
import { PttService } from './services/pttService';
import { CaptureDebugService } from './services/CaptureDebugService';
import { TranscriptionService } from './services/transcriptionService';
import { registerIpcHandlers } from './handlers';
import { WindowService } from './services/WindowService';
import { setupAppMenu } from './menu';
import { showAboutDialog } from './about';
import { setupTray } from './tray';
import { handleCaptureCliCommand } from './cli';

let tray: Tray | null = null;
const settingsService = new SettingsService();
const windowService = new WindowService({
  devServerUrl: process.env.VITE_DEV_SERVER_URL
});

const screenCaptureService = new ScreenCaptureService({
  getCaptureMode: () => settingsService.getCaptureMode(),
  getCursorZoomPercent: () => settingsService.getCursorZoomPercent()
});

const openAIService = new OpenAIService({
  readSettings: () => settingsService.readSettings(),
  getApiKeySecret: () => settingsService.getApiKeySecret()
});

const transcriptionService = new TranscriptionService({
  readSettings: () => settingsService.readSettings(),
  getApiKeySecret: () => settingsService.getApiKeySecret()
});

const captureDebugService = new CaptureDebugService({
  getUserDataPath: () => app.getPath('userData'),
  openPath: (targetPath) => shell.openPath(targetPath)
});

const hotkeyService = new HotkeyService({
  readCaptureHotkey: async () => (await settingsService.readSettings()).captureHotkey,
  onCaptureHotkey: () => {
    const mainWindow = windowService.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    const showChatAfterCapture = !mainWindow.isVisible() || mainWindow.isMinimized();
    mainWindow.webContents.send('hotkey:capture-ask', { showChatAfterCapture });
  }
});

const pttService = new PttService({
  readSettings: () => settingsService.readSettings(),
  onPttStart: () => {
    const mainWindow = windowService.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    mainWindow.webContents.send('ptt:start');
  },
  onPttStop: () => {
    const mainWindow = windowService.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    mainWindow.webContents.send('ptt:stop');
  }
});
app.whenReady().then(async () => {
  const cliCaptureHandled = await handleCaptureCliCommand({
    screenCaptureService,
    captureDebugService
  });
  if (cliCaptureHandled) {
    app.quit();
    return;
  }

  const quitApp = () => {
    windowService.setIsQuitting(true);
    app.quit();
  };

  setupAppMenu({
    minimizeToTray: () => windowService.minimizeToTray(),
    openSettingsWindow: () => windowService.openSettingsWindow(),
    getMainWindow: () => windowService.getMainWindow(),
    quitApp
  });
  tray = setupTray({
    showMainWindow: () => windowService.showMainWindow(),
    openSettingsWindow: () => windowService.openSettingsWindow(),
    showAboutDialog: () => showAboutDialog(windowService.getMainWindow()),
    quitApp
  });
  windowService.setTray(tray);
  windowService.openMainWindow();
  void hotkeyService.registerCaptureHotkey();
  void pttService.start();
  registerIpcHandlers({
    settingsService,
    screenCaptureService,
    captureDebugService,
    openAIService,
    openSettingsWindow: () => windowService.openSettingsWindow(),
    showMainWindow: () => windowService.showMainWindow(),
    hideMainWindowForCapture: () => windowService.hideMainWindowForCapture(),
    restoreMainWindowAfterCapture: () => windowService.restoreMainWindowAfterCapture(),
    registerCaptureHotkey: () => hotkeyService.registerCaptureHotkey(),
    normalizeCaptureHotkey: (input) => hotkeyService.normalizeCaptureHotkey(input),
    validateCaptureHotkeyFormat: (accelerator) => hotkeyService.validateCaptureHotkeyFormat(accelerator),
    validateCaptureHotkeyAvailability: (accelerator) =>
      hotkeyService.validateCaptureHotkeyAvailability(accelerator),
    restartPttService: () => pttService.refreshFromSettings(),
    transcribePttAudio: (audioBytes, mimeType) => transcriptionService.transcribe(audioBytes, mimeType),
    validateWhisperPaths: (input) => transcriptionService.validateWhisperPaths(input),
    getMainWindow: () => windowService.getMainWindow()
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      windowService.openMainWindow();
    }
  });
});

app.on('before-quit', () => {
  windowService.setIsQuitting(true);
  try {
    captureDebugService.deleteLatestCapture();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`Failed to clean up latest debug screenshot: ${message}`);
  }
});

app.on('will-quit', () => {
  pttService.stop();
  hotkeyService.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
