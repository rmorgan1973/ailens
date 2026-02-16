jest.mock('electron', () => ({
  globalShortcut: {
    register: jest.fn(),
    unregister: jest.fn(),
    unregisterAll: jest.fn()
  }
}));

import { globalShortcut } from 'electron';
import { HotkeyService } from './HotkeyService';

describe('HotkeyService', () => {
  beforeEach(() => {
    (globalShortcut.register as jest.Mock).mockReset().mockReturnValue(true);
    (globalShortcut.unregister as jest.Mock).mockReset();
    (globalShortcut.unregisterAll as jest.Mock).mockReset();
  });

  it('normalizes common hotkey formats', () => {
    const service = new HotkeyService({
      readCaptureHotkey: async () => 'ctrl + shift + space',
      onCaptureHotkey: jest.fn()
    });

    expect(service.normalizeCaptureHotkey('ctrl + shift + space')).toBe('Control+shift+space');
    expect(service.normalizeCaptureHotkey('prtscr')).toBe('PrintScreen');
  });

  it('throws for invalid hotkey formats', () => {
    const service = new HotkeyService({
      readCaptureHotkey: async () => 'F9',
      onCaptureHotkey: jest.fn()
    });

    expect(() => service.validateCaptureHotkeyFormat('F9')).toThrow();
  });

  it('registers configured global hotkey', async () => {
    const service = new HotkeyService({
      readCaptureHotkey: async () => 'Control+Shift+Space',
      onCaptureHotkey: jest.fn()
    });

    await service.registerCaptureHotkey();
    expect(globalShortcut.register).toHaveBeenCalledWith('Control+Shift+Space', expect.any(Function));
  });
});
