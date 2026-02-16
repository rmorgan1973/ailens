jest.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: jest.fn(() => false),
    encryptString: jest.fn((value: string) => Buffer.from(value)),
    decryptString: jest.fn((value: Buffer) => value.toString())
  }
}));

jest.mock('electron-store', () => {
  return class MockStore {
    private state: Record<string, unknown>;

    constructor(options: { defaults: Record<string, unknown> }) {
      this.state = { ...options.defaults };
    }

    get(key: string) {
      return this.state[key];
    }

    set(key: string, value: unknown) {
      this.state[key] = value;
    }
  };
});

import { SettingsService } from './SettingsService';

describe('SettingsService', () => {
  it('returns default settings including external lookup disabled', async () => {
    const service = new SettingsService();
    const settings = await service.readSettings();
    expect(settings.enableExternalLookup).toBe(false);
  });

  it('persists and reads enableExternalLookup setting', async () => {
    const service = new SettingsService();
    await service.writeSettings({
      openaiBaseUrl: 'http://127.0.0.1:11434/v1',
      model: 'gemma3:4b',
      captureMode: 'active-window',
      theme: 'dark',
      cursorZoomPercent: 22,
      captureHotkey: 'Control+Shift+Space',
      autoSpeak: false,
      verboseOutput: false,
      openScreenshotAfterCapture: true,
      enableExternalLookup: true,
      enablePTT: false,
      pttHotkey: 'RightAlt',
      transcriptionProvider: 'openai',
      whisperCppBinaryPath: '',
      whisperCppModelPath: ''
    });

    const settings = await service.readSettings();
    expect(settings.enableExternalLookup).toBe(true);
  });
});
