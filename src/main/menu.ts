import { app, BrowserWindow, Menu } from 'electron';
import process from 'node:process';
import { showAboutDialog } from './about';

type SetupAppMenuOptions = {
  minimizeToTray: () => void;
  openSettingsWindow: () => void;
  getMainWindow: () => BrowserWindow | null;
  quitApp: () => void;
};

export function setupAppMenu(options: SetupAppMenuOptions) {
  const { minimizeToTray, openSettingsWindow, getMainWindow, quitApp } = options;
  const isMac = process.platform === 'darwin';

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { label: 'Quit AILens', click: () => quitApp() }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [

        { type: 'separator' as const },
        {
          label: 'Settings',
          accelerator: isMac ? 'Command+,' : 'Ctrl+,',
          click: () => openSettingsWindow()
        },
        { type: 'separator' as const },
        {
          label: 'Minimize to Tray',
          accelerator: isMac ? 'Command+M' : 'Ctrl+M',
          click: () => minimizeToTray()
        },
        { type: 'separator' as const },
        { label: 'Quit AILens', click: () => quitApp() }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About AILens',
          click: () => showAboutDialog(getMainWindow())
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}
""