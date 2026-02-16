jest.mock('tesseract.js', () => ({
  __esModule: true,
  default: {
    recognize: jest.fn()
  }
}));

import Tesseract from 'tesseract.js';
import { OCRService } from './OCRService';

describe('OCRService', () => {
  it('normalizes whitespace and trims OCR output', async () => {
    (Tesseract.recognize as jest.Mock).mockResolvedValue({
      data: { text: '  Hello\n\n  world   from\tOCR  ' }
    });

    const service = new OCRService();
    const text = await service.extractText('fake-image.png');
    expect(text).toBe('Hello world from OCR');
  });

  it('returns empty string on OCR failure', async () => {
    (Tesseract.recognize as jest.Mock).mockRejectedValue(new Error('ocr failure'));
    const service = new OCRService();
    await expect(service.extractText('fake-image.png')).resolves.toBe('');
  });
});
