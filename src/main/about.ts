import { app, BrowserWindow, nativeImage } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

let aboutWindow: BrowserWindow | null = null;

export function showAboutDialog(mainWindow: BrowserWindow | null) {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.focus();
    return;
  }

  const escapeHtml = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const iconCandidates = [
    path.join(__dirname, '../../build/icon.png'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath, 'icon.png')
  ];

  let iconDataUrl = '';
  for (const iconPath of iconCandidates) {
    if (!fs.existsSync(iconPath)) {
      continue;
    }

    const icon = nativeImage.createFromPath(iconPath);
    if (!icon.isEmpty()) {
      iconDataUrl = icon.toDataURL();
      break;
    }
  }

  const versions = [
    ['AILens', app.getVersion()],
    ['Electron', process.versions.electron],
    ['Chromium', process.versions.chrome],
    ['Node.js', process.versions.node],
    ['V8', process.versions.v8],
    ['Platform', process.platform],
    ['OS Release', os.release()],
    ['Architecture', process.arch],
    ['User Data', app.getPath('userData')],
    ['App Path', app.getAppPath()]
  ]
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join('');

  const iconHtml = iconDataUrl
    ? `<img src="${iconDataUrl}" alt="AILens icon" style="width:96px;height:96px;" />`
    : '<div style="font-size:18px;font-weight:600;">AILens</div>';

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>About AILens</title>
    <style>
      body{margin:0;font-family:Segoe UI,Arial,sans-serif;background:#fff;color:#111}
      .wrap{display:flex;height:100vh}
      .left{width:180px;display:flex;align-items:center;justify-content:center;border-right:1px solid #ddd}
      .right{flex:1;padding:20px;display:flex;flex-direction:column;gap:12px}
      h1{margin:0;font-size:22px}
      table{border-collapse:collapse;width:100%}
      th,td{padding:6px 8px;border-bottom:1px solid #eee;text-align:left;font-size:13px}
      th{width:110px;color:#444;font-weight:600}
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="left">${iconHtml}</div>
      <div class="right">
        <h1>About AILens</h1>
        <table>
          <tbody>${versions}</tbody>
        </table>
      </div>
    </div>
  </body>
</html>`;

  aboutWindow = new BrowserWindow({
    width: 560,
    height: 320,
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: mainWindow ?? undefined,
    modal: Boolean(mainWindow),
    title: 'About AILens',
    autoHideMenuBar: true
  });

  aboutWindow.on('closed', () => {
    aboutWindow = null;
  });

  void aboutWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
  aboutWindow.show();
}