jest.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: jest.fn(() => ({ x: 10, y: 20 })),
    getDisplayNearestPoint: jest.fn(() => ({ scaleFactor: 1 }))
  }
}));

jest.mock('screenshot-desktop', () => jest.fn());

import screenshotDesktop from 'screenshot-desktop';
import { ScreenCaptureService } from './ScreenCaptureService';

describe('ScreenCaptureService', () => {
  it('returns full-screen capture with cursor zoom images', async () => {
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO2M9vQAAAAASUVORK5CYII=';
    (screenshotDesktop as unknown as jest.Mock).mockResolvedValue(Buffer.from(tinyPngBase64, 'base64'));

    const service = new ScreenCaptureService({
      getCaptureMode: () => 'full-screen',
      getCursorZoomPercent: () => 22
    });

    const result = await service.captureActiveWindow();
    expect(result.imageBase64.length).toBeGreaterThan(0);
    expect(Array.isArray(result.cursorZoomImagesBase64)).toBe(true);
    expect((result.cursorZoomImagesBase64 || []).length).toBeGreaterThan(0);
    expect(result.mouseX).toBe(10);
    expect(result.mouseY).toBe(20);
  });
});
