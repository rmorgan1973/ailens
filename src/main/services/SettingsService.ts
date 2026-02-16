import { safeStorage } from 'electron';
import Store from 'electron-store';
import type { AppSettings, SaveSettingsInput } from '../../shared/types';

const APP_KEYCHAIN_SERVICE = 'ailens-openai';
const APP_KEYCHAIN_ACCOUNT = 'api-key';

type StoredSchema = {
  openaiBaseUrl: string;
  model: string;
  captureMode: 'active-window' | 'full-screen';
  theme: 'dark' | 'light';
  cursorZoomPercent: number;
  captureHotkey: string;
  autoSpeak: boolean;
  verboseOutput: boolean;
  openScreenshotAfterCapture: boolean;
  enableExternalLookup: boolean;
  enablePTT: boolean;
  pttHotkey: string;
  transcriptionProvider: 'openai' | 'whisper-cpp' | 'none';
  whisperCppBinaryPath: string;
  whisperCppModelPath: string;
  encryptedApiKey: string;
};

export class SettingsService {
  private store: any;
  private cachedKeytar: {
    getPassword: (service: string, account: string) => Promise<string | null>;
    setPassword: (service: string, account: string, password: string) => Promise<void>;
  } | null = null;

  constructor() {
    const defaultCaptureHotkey = process.platform === 'darwin' ? 'Command+Shift+Space' : 'Control+Shift+Space';

    this.store = new Store<StoredSchema>({
      name: 'settings',
      defaults: {
        openaiBaseUrl: 'http://127.0.0.1:11434/v1',
        model: 'gemma3:4b',
        captureMode: 'active-window',
        theme: 'dark',
        cursorZoomPercent: 22,
        captureHotkey: defaultCaptureHotkey,
        autoSpeak: false,
        verboseOutput: false,
        openScreenshotAfterCapture: true,
        enableExternalLookup: false,
        enablePTT: false,
        pttHotkey: process.platform === 'win32' ? 'RightAlt' : 'Control+Alt+Space',
        transcriptionProvider: 'openai',
        whisperCppBinaryPath: '',
        whisperCppModelPath: '',
        encryptedApiKey: ''
      }
    });
  }

  getCaptureMode(): 'active-window' | 'full-screen' {
    return this.store.get('captureMode');
  }

  getCursorZoomPercent(): number {
    const value = Number(this.store.get('cursorZoomPercent'));
    if (Number.isFinite(value)) {
      return Math.min(80, Math.max(10, Math.round(value)));
    }
    return 22;
  }

  async readSettings(): Promise<AppSettings> {
    const hasApiKey = (await this.getApiKeySecret()).length > 0;
    return {
      openaiBaseUrl: this.store.get('openaiBaseUrl'),
      model: this.store.get('model'),
      captureMode: this.store.get('captureMode'),
      theme: this.store.get('theme'),
      cursorZoomPercent: this.getCursorZoomPercent(),
      captureHotkey: this.store.get('captureHotkey'),
      autoSpeak: Boolean(this.store.get('autoSpeak')),
      verboseOutput: this.store.get('verboseOutput'),
      openScreenshotAfterCapture: this.store.get('openScreenshotAfterCapture'),
      enableExternalLookup: Boolean(this.store.get('enableExternalLookup')),
      enablePTT: Boolean(this.store.get('enablePTT')),
      pttHotkey: this.store.get('pttHotkey'),
      transcriptionProvider: this.store.get('transcriptionProvider'),
      whisperCppBinaryPath: this.store.get('whisperCppBinaryPath'),
      whisperCppModelPath: this.store.get('whisperCppModelPath'),
      hasApiKey
    };
  }

  async writeSettings(input: SaveSettingsInput): Promise<AppSettings> {
    this.store.set('openaiBaseUrl', input.openaiBaseUrl.trim());
    this.store.set('model', input.model.trim());
    this.store.set('captureMode', input.captureMode);
    this.store.set('theme', input.theme);
    this.store.set('cursorZoomPercent', Math.min(80, Math.max(10, Math.round(input.cursorZoomPercent))));
    this.store.set('captureHotkey', input.captureHotkey.trim());
    this.store.set('autoSpeak', Boolean(input.autoSpeak));
    this.store.set('verboseOutput', Boolean(input.verboseOutput));
    this.store.set('openScreenshotAfterCapture', Boolean(input.openScreenshotAfterCapture));
    this.store.set('enableExternalLookup', Boolean(input.enableExternalLookup));
    this.store.set('enablePTT', Boolean(input.enablePTT));
    this.store.set('pttHotkey', input.pttHotkey.trim());
    this.store.set('transcriptionProvider', input.transcriptionProvider);
    this.store.set('whisperCppBinaryPath', input.whisperCppBinaryPath.trim());
    this.store.set('whisperCppModelPath', input.whisperCppModelPath.trim());

    if (typeof input.apiKey === 'string' && input.apiKey.length > 0) {
      await this.setApiKeySecret(input.apiKey);
    }

    return this.readSettings();
  }

  async getApiKeySecret(): Promise<string> {
    const keytar = await this.getKeytar();
    if (keytar) {
      const fromKeychain = await keytar.getPassword(APP_KEYCHAIN_SERVICE, APP_KEYCHAIN_ACCOUNT);
      if (fromKeychain) {
        return fromKeychain;
      }
    }

    return this.decryptFromStore(this.store.get('encryptedApiKey'));
  }

  private async setApiKeySecret(apiKey: string) {
    const keytar = await this.getKeytar();
    if (keytar) {
      await keytar.setPassword(APP_KEYCHAIN_SERVICE, APP_KEYCHAIN_ACCOUNT, apiKey);
      this.store.set('encryptedApiKey', '');
      return;
    }

    this.store.set('encryptedApiKey', this.encryptForStore(apiKey));
  }

  private async getKeytar() {
    if (this.cachedKeytar) {
      return this.cachedKeytar;
    }

    try {
      const imported = await import('keytar');
      this.cachedKeytar = imported.default;
      return this.cachedKeytar;
    } catch {
      return null;
    }
  }

  private encryptForStore(plain: string): string {
    if (!plain) {
      return '';
    }
    if (!safeStorage.isEncryptionAvailable()) {
      return plain;
    }

    return safeStorage.encryptString(plain).toString('base64');
  }

  private decryptFromStore(cipherText: string): string {
    if (!cipherText) {
      return '';
    }
    if (!safeStorage.isEncryptionAvailable()) {
      return cipherText;
    }

    try {
      return safeStorage.decryptString(Buffer.from(cipherText, 'base64'));
    } catch {
      return '';
    }
  }
}
