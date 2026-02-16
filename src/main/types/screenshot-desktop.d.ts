declare module 'screenshot-desktop' {
  interface ScreenshotDesktopOptions {
    format?: 'png' | 'jpg' | 'jpeg';
    screen?: string;
  }

  export default function screenshotDesktop(options?: ScreenshotDesktopOptions): Promise<Buffer>;
}
