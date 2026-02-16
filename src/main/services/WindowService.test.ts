jest.mock('../windows/createMainWindow', () => ({
  createMainWindow: jest.fn()
}));

jest.mock('../windows/createSettingsWindow', () => ({
  createSettingsWindow: jest.fn()
}));

import { createMainWindow } from '../windows/createMainWindow';
import { createSettingsWindow } from '../windows/createSettingsWindow';
import { WindowService } from './WindowService';

function buildFakeWindow() {
  const handlers: Record<string, (event?: any) => void> = {};
  return {
    on: jest.fn((event: string, callback: (event?: any) => void) => {
      handlers[event] = callback;
    }),
    isDestroyed: jest.fn(() => false),
    isMinimized: jest.fn(() => true),
    restore: jest.fn(),
    show: jest.fn(),
    focus: jest.fn(),
    hide: jest.fn(),
    __handlers: handlers
  };
}

describe('WindowService', () => {
  it('opens main window and restores/focuses when showing', () => {
    const fakeMain = buildFakeWindow();
    (createMainWindow as jest.Mock).mockReturnValue(fakeMain);

    const service = new WindowService({ devServerUrl: 'http://localhost:5173' });
    service.openMainWindow();
    service.showMainWindow();

    expect(createMainWindow).toHaveBeenCalled();
    expect(fakeMain.restore).toHaveBeenCalled();
    expect(fakeMain.show).toHaveBeenCalled();
    expect(fakeMain.focus).toHaveBeenCalled();
  });

  it('opens settings window and reuses existing one', () => {
    const fakeMain = buildFakeWindow();
    const fakeSettings = buildFakeWindow();
    (createMainWindow as jest.Mock).mockReturnValue(fakeMain);
    (createSettingsWindow as jest.Mock).mockReturnValue(fakeSettings);

    const service = new WindowService({ devServerUrl: undefined });
    service.openMainWindow();
    service.openSettingsWindow();
    service.openSettingsWindow();

    expect(createSettingsWindow).toHaveBeenCalledTimes(1);
    expect(fakeSettings.focus).toHaveBeenCalled();
  });
});
