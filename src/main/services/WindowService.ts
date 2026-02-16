import { BrowserWindow, Tray } from 'electron';
import process from 'node:process';
import { createMainWindow } from '../windows/createMainWindow';
import { createSettingsWindow } from '../windows/createSettingsWindow';

export class WindowService {
  private mainWindow: BrowserWindow | null = null;
  private settingsWindow: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private isQuitting = false;
  private hasShownTrayBalloon = false;
  private devServerUrl: string | undefined;

  constructor(options: { devServerUrl?: string }) {
    this.devServerUrl = options.devServerUrl;
  }

  setTray(tray: Tray | null) {
    this.tray = tray;
  }

  setIsQuitting(isQuitting: boolean) {
    this.isQuitting = isQuitting;
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow;
  }

  openMainWindow() {
    this.mainWindow = createMainWindow({
      devServerUrl: this.devServerUrl
    });

    this.mainWindow.on('close', (event) => {
      if (this.isQuitting) {
        return;
      }
      event.preventDefault();
      this.minimizeToTray();
    });

    this.mainWindow.on('closed', () => {
      this.mainWindow = null;
    });
  }

  showMainWindow() {
    if (!this.mainWindow) {
      this.openMainWindow();
      return;
    }

    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore();
    }
    this.mainWindow.show();
    this.mainWindow.focus();
  }

  openSettingsWindow() {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.focus();
      return;
    }

    this.settingsWindow = createSettingsWindow({
      devServerUrl: this.devServerUrl
    });

    this.settingsWindow.on('closed', () => {
      this.settingsWindow = null;
    });
  }

  minimizeToTray() {
    if (!this.mainWindow) {
      return;
    }

    this.mainWindow.hide();

    if (!this.hasShownTrayBalloon && process.platform === 'win32' && this.tray) {
      this.tray.displayBalloon({
        iconType: 'info',
        title: 'AILens is still running',
        content: 'AILens was minimized to tray. Use the tray icon to reopen, or choose Quit to exit.'
      });
      this.hasShownTrayBalloon = true;
    }
  }

  hideMainWindowForCapture(): boolean {
    if (!this.mainWindow || !this.mainWindow.isVisible()) {
      return false;
    }

    this.mainWindow.hide();
    return true;
  }

  restoreMainWindowAfterCapture() {
    if (!this.mainWindow) {
      return;
    }

    this.mainWindow.show();
    this.mainWindow.focus();
  }
}
