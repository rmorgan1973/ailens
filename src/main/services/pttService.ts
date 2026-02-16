import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from 'uiohook-napi';
import type { AppSettings } from '../../shared/types';

type PttServiceOptions = {
  readSettings: () => Promise<AppSettings>;
  onPttStart: () => void;
  onPttStop: () => void;
};

type ParsedHotkey = {
  triggerKey: number;
  requiredKeys: Set<number>;
  display: string;
};

const FALLBACK_HOTKEY = process.platform === 'win32' ? 'RightAlt' : 'Control+Alt+Space';

const TOKEN_TO_KEYCODE: Record<string, number> = {
  ctrl: UiohookKey.Ctrl,
  control: UiohookKey.Ctrl,
  leftctrl: UiohookKey.Ctrl,
  rightctrl: UiohookKey.CtrlRight,
  alt: UiohookKey.Alt,
  leftalt: UiohookKey.Alt,
  rightalt: UiohookKey.AltRight,
  altgr: UiohookKey.AltRight,
  shift: UiohookKey.Shift,
  leftshift: UiohookKey.Shift,
  rightshift: UiohookKey.ShiftRight,
  command: UiohookKey.Meta,
  cmd: UiohookKey.Meta,
  meta: UiohookKey.Meta,
  space: UiohookKey.Space,
  printscreen: UiohookKey.PrintScreen,
  prtscr: UiohookKey.PrintScreen
};

function normalizeToken(token: string): string {
  return token.trim().toLowerCase().replace(/\s+/g, '');
}

function parseHotkeyOrFallback(rawHotkey: string): ParsedHotkey {
  const normalized = String(rawHotkey || '').trim();
  const candidate = normalized || FALLBACK_HOTKEY;
  const tokens = candidate.split('+').map((token) => normalizeToken(token)).filter(Boolean);

  const resolved = tokens
    .map((token) => TOKEN_TO_KEYCODE[token])
    .filter((value): value is number => Number.isFinite(value));

  if (resolved.length === 0) {
    const fallbackCode = TOKEN_TO_KEYCODE[normalizeToken(FALLBACK_HOTKEY)] || UiohookKey.AltRight;
    return {
      triggerKey: fallbackCode,
      requiredKeys: new Set<number>(),
      display: FALLBACK_HOTKEY
    };
  }

  const triggerKey = resolved[resolved.length - 1];
  const requiredKeys = new Set<number>(resolved.slice(0, -1));

  return {
    triggerKey,
    requiredKeys,
    display: candidate
  };
}

export class PttService {
  private readSettings: () => Promise<AppSettings>;
  private onPttStart: () => void;
  private onPttStop: () => void;
  private parsedHotkey: ParsedHotkey = parseHotkeyOrFallback(FALLBACK_HOTKEY);
  private enabled = false;
  private started = false;
  private recordingSignaled = false;
  private pressedKeys = new Set<number>();
  private keyDownHandler: (event: UiohookKeyboardEvent) => void;
  private keyUpHandler: (event: UiohookKeyboardEvent) => void;

  constructor(options: PttServiceOptions) {
    this.readSettings = options.readSettings;
    this.onPttStart = options.onPttStart;
    this.onPttStop = options.onPttStop;

    this.keyDownHandler = (event) => this.handleKeyDown(event);
    this.keyUpHandler = (event) => this.handleKeyUp(event);
  }

  async start(): Promise<void> {
    const settings = await this.readSettings();
    this.applySettings(settings);
    this.updateHookState();
  }

  async refreshFromSettings(): Promise<void> {
    const settings = await this.readSettings();
    this.applySettings(settings);
    this.updateHookState();
  }

  stop(): void {
    this.enabled = false;
    this.recordingSignaled = false;
    this.pressedKeys.clear();
    this.updateHookState();
  }

  private applySettings(settings: AppSettings) {
    this.enabled = Boolean(settings.enablePTT);
    this.parsedHotkey = parseHotkeyOrFallback(settings.pttHotkey);
    this.recordingSignaled = false;
    this.pressedKeys.clear();
  }

  private updateHookState() {
    if (this.enabled && !this.started) {
      uIOhook.on('keydown', this.keyDownHandler);
      uIOhook.on('keyup', this.keyUpHandler);
      uIOhook.start();
      this.started = true;
      console.info(`[PttService] Started with hotkey: ${this.parsedHotkey.display}`);
      return;
    }

    if (!this.enabled && this.started) {
      uIOhook.off('keydown', this.keyDownHandler);
      uIOhook.off('keyup', this.keyUpHandler);
      uIOhook.stop();
      this.started = false;
      console.info('[PttService] Stopped.');
    }
  }

  private isHotkeyActive(): boolean {
    if (!this.pressedKeys.has(this.parsedHotkey.triggerKey)) {
      return false;
    }

    for (const required of this.parsedHotkey.requiredKeys) {
      if (!this.pressedKeys.has(required)) {
        return false;
      }
    }

    return true;
  }

  private handleKeyDown(event: UiohookKeyboardEvent) {
    if (!this.enabled) {
      return;
    }

    this.pressedKeys.add(event.keycode);

    if (this.recordingSignaled) {
      return;
    }

    const triggerKeyPressed = event.keycode === this.parsedHotkey.triggerKey;
    if (!triggerKeyPressed) {
      return;
    }

    if (!this.isHotkeyActive()) {
      return;
    }

    this.recordingSignaled = true;
    this.onPttStart();
  }

  private handleKeyUp(event: UiohookKeyboardEvent) {
    if (!this.enabled) {
      return;
    }

    this.pressedKeys.delete(event.keycode);

    if (!this.recordingSignaled) {
      return;
    }

    if (this.isHotkeyActive()) {
      return;
    }

    this.recordingSignaled = false;
    this.onPttStop();
  }
}
