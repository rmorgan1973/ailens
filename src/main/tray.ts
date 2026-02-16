import { app, Menu, nativeImage, Tray } from 'electron';
import process from 'node:process';
import path from 'node:path';
import fs from 'node:fs';

type SetupTrayOptions = {
  showMainWindow: () => void;
  openSettingsWindow: () => void;
  showAboutDialog: () => void;
  quitApp: () => void;
};

function resolveTrayIcon() {
  const iconCandidates = [
    path.join(__dirname, '../../build/icon.ico'),
    path.join(__dirname, '../../build/icon.png'),
    path.join(app.getAppPath(), 'build', 'icon.ico'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath, 'icon.ico'),
    path.join(process.resourcesPath, 'icon.png'),
    process.execPath
  ];

  let trayIcon = nativeImage.createEmpty();
  for (const iconPath of iconCandidates) {
    if (iconPath === process.execPath || fs.existsSync(iconPath)) {
      const candidate = nativeImage.createFromPath(iconPath);
      if (!candidate.isEmpty()) {
        trayIcon = candidate;
        break;
      }
    }
  }

  return trayIcon;
}

export function setupTray(options: SetupTrayOptions) {
  const { showMainWindow, openSettingsWindow, showAboutDialog, quitApp } = options;
  const tray = new Tray(resolveTrayIcon());
  tray.setToolTip('AILens');

  const trayMenu = Menu.buildFromTemplate([
    {
      label: 'Show Chat',
      click: () => showMainWindow()
    },
    {
      label: 'Settings',
      click: () => openSettingsWindow()
    },
    {
      label: 'About AILens',
      click: () => showAboutDialog()
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => quitApp()
    }
  ]);

  tray.setContextMenu(trayMenu);
  tray.on('click', () => showMainWindow());

  return tray;
}
