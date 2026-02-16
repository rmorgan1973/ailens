import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CaptureDebugService } from './CaptureDebugService';

describe('CaptureDebugService', () => {
  it('saves, opens, and deletes latest capture files', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ailens-capture-debug-'));
    const openPath = jest.fn().mockResolvedValue('');
    const service = new CaptureDebugService({
      getUserDataPath: () => tempDir,
      openPath
    });

    const outputPath = service.saveCaptureImage(Buffer.from('image-bytes').toString('base64'));
    expect(fs.existsSync(outputPath)).toBe(true);

    await expect(service.openLatestCapture()).resolves.toBe(true);
    expect(openPath).toHaveBeenCalledWith(outputPath);

    expect(service.deleteLatestCapture()).toBe(true);
    expect(service.deleteLatestCapture()).toBe(false);
  });
});
