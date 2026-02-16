import { BrowserWindow } from 'electron';
import path from 'node:path';

type CreateSettingsWindowOptions = {
  devServerUrl?: string;
};

export function createSettingsWindow(options: CreateSettingsWindowOptions): BrowserWindow {
  const settingsWindow = new BrowserWindow({
    width: 900,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    modal: false,
    minimizable: false,
    maximizable: true,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, '../../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.removeMenu();

  if (options.devServerUrl) {
    void settingsWindow.loadURL(`${options.devServerUrl}#/settings`);
  } else {
    void settingsWindow.loadFile(path.join(__dirname, '../../../dist/index.html'), {
      hash: '/settings'
    });
  }

  return settingsWindow;
}
