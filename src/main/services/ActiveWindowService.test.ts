describe('ActiveWindowService', () => {
  const originalPlatform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, 'platform', {
      value: originalPlatform
    });
    jest.resetModules();
  });

  it('returns empty metadata on non-Windows platforms', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const { ActiveWindowService } = await import('./ActiveWindowService');
    const service = new ActiveWindowService();
    await expect(service.getActiveWindowMetadata()).resolves.toEqual({});
  });

  it('returns best-effort metadata object on Windows', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const { ActiveWindowService } = await import('./ActiveWindowService');
    const service = new ActiveWindowService();
    const result = await service.getActiveWindowMetadata();
    expect(typeof result).toBe('object');
    if (result.processName !== undefined) {
      expect(typeof result.processName).toBe('string');
    }
    if (result.windowTitle !== undefined) {
      expect(typeof result.windowTitle).toBe('string');
    }
  });
});
