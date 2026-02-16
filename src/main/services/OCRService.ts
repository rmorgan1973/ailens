import Tesseract from 'tesseract.js';

const OCR_TIMEOUT_MS = 4_000;

function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

export class OCRService {
  async extractText(imagePath: string): Promise<string> {
    const normalizedPath = String(imagePath || '').trim();
    if (!normalizedPath) {
      console.debug('[OCRService] Start OCR skipped: empty image path.');
      return '';
    }

    console.debug(`[OCRService] Start OCR: ${normalizedPath}`);

    let timeoutHandle: NodeJS.Timeout | null = null;
    const timeoutPromise = new Promise<string>((resolve) => {
      timeoutHandle = setTimeout(() => resolve(''), OCR_TIMEOUT_MS);
    });

    try {
      const recognizePromise = Tesseract.recognize(normalizedPath, 'eng').then((result) => {
        const rawText = result?.data?.text || '';
        return normalizeWhitespace(rawText);
      });

      const text = await Promise.race([recognizePromise, timeoutPromise]);
      console.debug(`[OCRService] OCR completion. Text length: ${text.length}`);
      return text;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.debug(`[OCRService] OCR failure: ${message}`);
      console.debug('[OCRService] OCR completion. Text length: 0');
      return '';
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }
}
