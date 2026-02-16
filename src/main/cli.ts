import { app } from 'electron';
import process from 'node:process';
import path from 'node:path';
import type { CaptureDebugService } from './services/CaptureDebugService';
import type { ScreenCaptureService } from './services/ScreenCaptureService';

function getArgValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index < 0) {
    return undefined;
  }
  return args[index + 1];
}

export async function handleCaptureCliCommand(options: {
  screenCaptureService: ScreenCaptureService;
  captureDebugService: CaptureDebugService;
}): Promise<boolean> {
  const args = process.argv.slice(1);
  const shouldCapture = args.includes('--capture-active-window') || args.includes('--capture');

  if (!shouldCapture) {
    return false;
  }

  const outArg = getArgValue(args, '--out');
  const outputPath = outArg
    ? path.resolve(outArg)
    : path.join(app.getPath('userData'), 'debug', 'cli-capture.png');
  const shouldOpen = !args.includes('--no-open');

  try {
    const capture = await options.screenCaptureService.captureActiveWindow();
    options.captureDebugService.saveCaptureImage(capture.imageBase64, outputPath);

    if (shouldOpen) {
      await options.captureDebugService.openImage(outputPath);
    }

    console.log(`AILens capture saved: ${outputPath}`);
    if (capture.note) {
      console.log(`Capture note: ${capture.note}`);
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`AILens capture failed: ${message}`);
    app.exit(1);
    return true;
  }
}
