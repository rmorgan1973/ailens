import fs from 'node:fs';
import path from 'node:path';

type CaptureDebugServiceOptions = {
  getUserDataPath: () => string;
  openPath: (targetPath: string) => Promise<string>;
};

export class CaptureDebugService {
  private getUserDataPath: () => string;
  private openPath: (targetPath: string) => Promise<string>;

  constructor(options: CaptureDebugServiceOptions) {
    this.getUserDataPath = options.getUserDataPath;
    this.openPath = options.openPath;
  }

  getLatestCapturePath(): string {
    return path.join(this.getUserDataPath(), 'debug', 'latest-capture.png');
  }

  getLatestCaptureZoomPath(): string {
    return path.join(this.getUserDataPath(), 'debug', 'latest-capture-zoom.png');
  }

  getCliCapturePath(): string {
    return path.join(this.getUserDataPath(), 'debug', 'cli-capture.png');
  }

  saveCaptureImage(imageBase64: string, targetPath?: string): string {
    const outputPath = targetPath ?? this.getLatestCapturePath();
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, Buffer.from(imageBase64, 'base64'));
    return outputPath;
  }

  async openImage(imagePath: string): Promise<void> {
    await this.openPath(imagePath);
  }

  async openLatestCapture(): Promise<boolean> {
    const latestPath = this.getLatestCapturePath();
    if (!fs.existsSync(latestPath)) {
      return false;
    }

    await this.openImage(latestPath);
    return true;
  }

  async openLatestCaptureZoom(): Promise<boolean> {
    const latestZoomPath = this.getLatestCaptureZoomPath();
    if (!fs.existsSync(latestZoomPath)) {
      return false;
    }

    await this.openImage(latestZoomPath);
    return true;
  }

  deleteLatestCapture(): boolean {
    const mainDeleted = this.deleteFile(this.getLatestCapturePath());
    const zoomDeleted = this.deleteFile(this.getLatestCaptureZoomPath());
    return mainDeleted || zoomDeleted;
  }

  deleteLatestCaptureZoom(): boolean {
    return this.deleteFile(this.getLatestCaptureZoomPath());
  }

  deleteCliCapture(): boolean {
    return this.deleteFile(this.getCliCapturePath());
  }

  private deleteFile(filePath: string): boolean {
    if (!fs.existsSync(filePath)) {
      return false;
    }
    fs.unlinkSync(filePath);
    return true;
  }
}
