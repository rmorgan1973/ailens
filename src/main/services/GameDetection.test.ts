import { isGameProcess } from './GameDetection';

describe('GameDetection', () => {
  it('detects configured game process patterns case-insensitively', () => {
    expect(isGameProcess('Fallout4.exe')).toBe(true);
    expect(isGameProcess('UNITYPLAYER.DLL')).toBe(true);
    expect(isGameProcess('unrealeditor')).toBe(true);
  });

  it('returns false for unknown process names', () => {
    expect(isGameProcess('notepad.exe')).toBe(false);
    expect(isGameProcess(undefined)).toBe(false);
  });
});
