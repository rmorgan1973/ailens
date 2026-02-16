import { screen } from 'electron';
import screenshotDesktop from 'screenshot-desktop';
import sharp from 'sharp';
import type { CaptureResult } from '../../shared/types';

type CaptureMode = 'active-window' | 'full-screen';

type ScreenCaptureServiceOptions = {
  getCaptureMode: () => CaptureMode;
  getCursorZoomPercent: () => number;
};

type CaptureActiveWindowOptions = {
  avoidProcessId?: number;
  avoidOwnerNames?: string[];
  avoidTitleIncludes?: string[];
  waitForExternalWindowMs?: number;
  pollIntervalMs?: number;
};

type ActiveWindowInfo = {
  title?: string;
  bounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  owner?: {
    name?: string;
    processId?: number;
  };
};

type GetWindowsModule = {
  activeWindow: () => Promise<ActiveWindowInfo | undefined>;
};

const dynamicImport = new Function('modulePath', 'return import(modulePath)') as (
  modulePath: string
) => Promise<GetWindowsModule>;

let getWindowsPromise: Promise<GetWindowsModule> | null = null;

async function getActiveWindowInfo(): Promise<ActiveWindowInfo | undefined> {
  if (!getWindowsPromise) {
    getWindowsPromise = dynamicImport('get-windows');
  }

  const mod = await getWindowsPromise;
  return mod.activeWindow();
}

export class ScreenCaptureService {
  private getCaptureMode: () => CaptureMode;
  private getCursorZoomPercent: () => number;

  constructor(options: ScreenCaptureServiceOptions) {
    this.getCaptureMode = options.getCaptureMode;
    this.getCursorZoomPercent = options.getCursorZoomPercent;
  }

  async captureActiveWindow(options?: CaptureActiveWindowOptions): Promise<CaptureResult> {
    const captureMode = this.getCaptureMode();
    const cursor = screen.getCursorScreenPoint();
    const mouseX = cursor.x;
    const mouseY = cursor.y;

    if (captureMode === 'full-screen') {
      const fullPngBuffer = await screenshotDesktop({ format: 'png' });
      const cursorZoomImagesBase64 = await this.buildCursorZoomImages(fullPngBuffer, mouseX, mouseY);
      const cursorZoomImageBase64 = cursorZoomImagesBase64[0];
      return {
        imageBase64: fullPngBuffer.toString('base64'),
        cursorZoomImageBase64,
        cursorZoomImagesBase64,
        mimeType: 'image/png',
        mouseX,
        mouseY
      };
    }

    const windowInfo = await this.resolveWindowInfo(options);
    const fullPngBuffer = await screenshotDesktop({ format: 'png' });
    const cursorZoomImagesBase64 = await this.buildCursorZoomImages(fullPngBuffer, mouseX, mouseY);
    const cursorZoomImageBase64 = cursorZoomImagesBase64[0];
    const activeWindowTitle = windowInfo?.title?.trim() || undefined;
    const activeWindowOwnerName = windowInfo?.owner?.name?.trim() || undefined;

    if (!windowInfo?.bounds) {
      return {
        imageBase64: fullPngBuffer.toString('base64'),
        cursorZoomImageBase64,
        cursorZoomImagesBase64,
        mimeType: 'image/png',
        activeWindowTitle,
        activeWindowOwnerName,
        mouseX,
        mouseY,
        note:
          'Active window bounds were not available, so full-screen capture was used. This can happen due to OS/permission limitations.'
      };
    }

    const bounds = windowInfo.bounds;
    const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y });
    const scale = display.scaleFactor || 1;

    const imageMeta = await sharp(fullPngBuffer).metadata();
    const imageWidth = imageMeta.width ?? 0;
    const imageHeight = imageMeta.height ?? 0;

    const left = Math.max(0, Math.round(bounds.x * scale));
    const top = Math.max(0, Math.round(bounds.y * scale));
    const width = Math.max(1, Math.round(bounds.width * scale));
    const height = Math.max(1, Math.round(bounds.height * scale));

    const maxWidth = Math.max(1, imageWidth - left);
    const maxHeight = Math.max(1, imageHeight - top);

    const cropped = await sharp(fullPngBuffer)
      .extract({
        left,
        top,
        width: Math.min(width, maxWidth),
        height: Math.min(height, maxHeight)
      })
      .png()
      .toBuffer();

    return {
      imageBase64: cropped.toString('base64'),
      cursorZoomImageBase64,
      cursorZoomImagesBase64,
      mimeType: 'image/png',
      activeWindowTitle,
      activeWindowOwnerName,
      mouseX,
      mouseY,
      note:
        'Active-window capture is implemented via full-screen capture + crop and may vary by display scaling/permissions.'
    };
  }

  private async resolveWindowInfo(options?: CaptureActiveWindowOptions) {
    const hasExclusions = Boolean(
      options?.avoidProcessId || options?.avoidOwnerNames?.length || options?.avoidTitleIncludes?.length
    );

    if (!hasExclusions) {
      return getActiveWindowInfo();
    }

    const timeoutMs = options?.waitForExternalWindowMs ?? 1400;
    const pollIntervalMs = options?.pollIntervalMs ?? 80;
    const deadline = Date.now() + timeoutMs;

    let windowInfo = await getActiveWindowInfo();
    while (Date.now() < deadline && this.isExcludedWindow(windowInfo, options)) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      windowInfo = await getActiveWindowInfo();
    }

    if (this.isExcludedWindow(windowInfo, options)) {
      return null;
    }

    return windowInfo;
  }

  private isExcludedWindow(
    windowInfo: ActiveWindowInfo | undefined,
    options?: CaptureActiveWindowOptions
  ): boolean {
    if (!windowInfo) {
      return false;
    }

    if (options?.avoidProcessId && windowInfo.owner?.processId === options.avoidProcessId) {
      return true;
    }

    const ownerName = (windowInfo.owner?.name || '').toLowerCase();
    const title = (windowInfo.title || '').toLowerCase();

    const avoidOwnerNames = (options?.avoidOwnerNames || []).map((name) => name.toLowerCase());
    if (ownerName && avoidOwnerNames.includes(ownerName)) {
      return true;
    }

    const avoidTitleIncludes = (options?.avoidTitleIncludes || []).map((value) => value.toLowerCase());
    if (title && avoidTitleIncludes.some((value) => value && title.includes(value))) {
      return true;
    }

    return false;
  }

  private getCursorZoomPercentLevels(): number[] {
    const baseZoomPercent = Math.min(80, Math.max(10, this.getCursorZoomPercent()));
    const nearZoomPercent = Math.min(80, Math.max(10, Math.round(baseZoomPercent * 0.7)));
    const wideZoomPercent = Math.min(80, Math.max(10, Math.round(baseZoomPercent * 1.35)));
    return Array.from(new Set([nearZoomPercent, baseZoomPercent, wideZoomPercent])).sort((a, b) => a - b);
  }

  private async buildCursorZoomImages(
    fullPngBuffer: Buffer,
    cursorX: number,
    cursorY: number
  ): Promise<string[]> {
    const imageMeta = await sharp(fullPngBuffer).metadata();
    const imageWidth = imageMeta.width ?? 0;
    const imageHeight = imageMeta.height ?? 0;
    if (imageWidth <= 0 || imageHeight <= 0) {
      return [];
    }

    const display = screen.getDisplayNearestPoint({ x: cursorX, y: cursorY });
    const scale = display.scaleFactor || 1;
    const cursorPxX = Math.max(0, Math.round(cursorX * scale));
    const cursorPxY = Math.max(0, Math.round(cursorY * scale));

    const zoomPercentLevels = this.getCursorZoomPercentLevels();
    const zoomImages: string[] = [];

    for (const zoomPercent of zoomPercentLevels) {
      const zoomPercentRatio = zoomPercent / 100;
      const maxRegionWidth = Math.max(1, Math.round(imageWidth * 0.9));
      const maxRegionHeight = Math.max(1, Math.round(imageHeight * 0.9));
      const regionWidth = Math.min(maxRegionWidth, Math.max(320, Math.round(imageWidth * zoomPercentRatio)));
      const regionHeight = Math.min(maxRegionHeight, Math.max(220, Math.round(imageHeight * zoomPercentRatio)));

      const left = Math.max(0, Math.min(imageWidth - 1, cursorPxX - Math.floor(regionWidth / 2)));
      const top = Math.max(0, Math.min(imageHeight - 1, cursorPxY - Math.floor(regionHeight / 2)));
      const width = Math.max(1, Math.min(regionWidth, imageWidth - left));
      const height = Math.max(1, Math.min(regionHeight, imageHeight - top));

      const zoomBuffer = await sharp(fullPngBuffer)
        .extract({
          left,
          top,
          width,
          height
        })
        .png()
        .toBuffer();

      zoomImages.push(zoomBuffer.toString('base64'));
    }

    return zoomImages;
  }
}
