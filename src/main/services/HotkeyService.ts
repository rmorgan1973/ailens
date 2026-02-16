import { globalShortcut } from 'electron';

type HotkeyServiceOptions = {
  readCaptureHotkey: () => Promise<string>;
  onCaptureHotkey: () => void;
};

export class HotkeyService {
  private activeHotkey: string | null = null;
  private readCaptureHotkey: () => Promise<string>;
  private onCaptureHotkey: () => void;

  constructor(options: HotkeyServiceOptions) {
    this.readCaptureHotkey = options.readCaptureHotkey;
    this.onCaptureHotkey = options.onCaptureHotkey;
  }

  normalizeCaptureHotkey(input: string): string {
    const trimmed = input.trim();
    const lowered = trimmed.toLowerCase().replace(/\s+/g, '');

    if (['prtscr', 'printscreen', 'printscr', 'prt-sc', 'prt_sc'].includes(lowered)) {
      return 'PrintScreen';
    }

    return trimmed
      .replace(/\bcmd\b/gi, 'Command')
      .replace(/\bctrl\b/gi, 'Control')
      .replace(/\s*\+\s*/g, '+');
  }

  validateCaptureHotkeyFormat(accelerator: string) {
    if (!accelerator) {
      throw new Error('Capture hotkey is required. Example: Control+Shift+Space');
    }

    if (accelerator !== 'PrintScreen' && !accelerator.includes('+')) {
      throw new Error(
        'Capture hotkey format looks invalid. Use keys like Control+Shift+Space, Command+Shift+Space, or PrintScreen.'
      );
    }
  }

  validateCaptureHotkeyAvailability(accelerator: string) {
    const previousHotkey = this.activeHotkey;
    if (previousHotkey) {
      globalShortcut.unregister(previousHotkey);
    }

    const ok = this.tryRegisterAccelerator(accelerator);
    if (ok) {
      globalShortcut.unregister(accelerator);
    }

    if (previousHotkey) {
      const restored = this.tryRegisterAccelerator(previousHotkey);
      this.activeHotkey = restored ? previousHotkey : null;
    }

    if (!ok) {
      throw new Error(
        `Hotkey "${accelerator}" is already in use by another app. Choose a different combination.`
      );
    }
  }

  async registerCaptureHotkey() {
    const configuredHotkey = await this.readCaptureHotkey();
    const accelerator = this.normalizeCaptureHotkey(configuredHotkey);
    this.validateCaptureHotkeyFormat(accelerator);

    if (this.activeHotkey) {
      globalShortcut.unregister(this.activeHotkey);
    }

    const ok = this.tryRegisterAccelerator(accelerator);

    if (!ok) {
      console.warn(`Could not register global hotkey because it is in use: ${accelerator}`);
      this.activeHotkey = null;
      return;
    }

    this.activeHotkey = accelerator;
  }

  unregisterAll() {
    globalShortcut.unregisterAll();
  }

  private tryRegisterAccelerator(accelerator: string): boolean {
    try {
      return globalShortcut.register(accelerator, this.onCaptureHotkey);
    } catch {
      throw new Error(
        `Hotkey "${accelerator}" is not a valid Electron accelerator. Try Control+Shift+Space, Command+Shift+Space, or PrintScreen.`
      );
    }
  }
}
