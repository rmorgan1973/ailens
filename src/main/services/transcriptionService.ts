import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import OpenAI from 'openai';
import type { AppSettings, WhisperPathValidationInput, WhisperPathValidationResult } from '../../shared/types';

type TranscriptionServiceOptions = {
  readSettings: () => Promise<AppSettings>;
  getApiKeySecret: () => Promise<string>;
};

const DEFAULT_TRANSCRIPTION_MODEL = 'whisper-1';
const WHISPER_CPP_TIMEOUT_MS = 90_000;

function extensionFromMimeType(mimeType: string): string {
  const normalized = String(mimeType || '').toLowerCase();
  if (normalized.includes('webm')) {
    return 'webm';
  }
  if (normalized.includes('ogg')) {
    return 'ogg';
  }
  if (normalized.includes('mpeg') || normalized.includes('mp3')) {
    return 'mp3';
  }
  if (normalized.includes('wav')) {
    return 'wav';
  }
  return 'bin';
}

export class TranscriptionService {
  private readSettings: () => Promise<AppSettings>;
  private getApiKeySecret: () => Promise<string>;

  constructor(options: TranscriptionServiceOptions) {
    this.readSettings = options.readSettings;
    this.getApiKeySecret = options.getApiKeySecret;
  }

  private isLocalEndpoint(baseURL: string): boolean {
    return /localhost|127\.0\.0\.1/i.test(baseURL);
  }

  private resolveApiKey(baseURL: string, storedApiKey?: string): string {
    if (storedApiKey?.trim()) {
      return storedApiKey.trim();
    }

    if (this.isLocalEndpoint(baseURL)) {
      return 'ollama';
    }

    throw new Error('No API key found for transcription. Configure API key in Settings.');
  }

  private async getPathKind(targetPath: string): Promise<'file' | 'directory' | 'missing'> {
    try {
      const stats = await fs.stat(targetPath);
      if (stats.isDirectory()) {
        return 'directory';
      }
      if (stats.isFile()) {
        return 'file';
      }
      return 'missing';
    } catch {
      return 'missing';
    }
  }

  private async resolveWhisperBinaryPath(configuredPath: string): Promise<string> {
    const candidate = String(configuredPath || '').trim();
    if (!candidate) {
      throw new Error('Whisper.cpp binary path is not configured in Settings.');
    }

    const kind = await this.getPathKind(candidate);
    if (kind === 'file') {
      return candidate;
    }

    const baseDir = kind === 'directory' ? candidate : '';
    const fallbackCandidates = [
      join(baseDir, 'whisper-cli.exe'),
      join(baseDir, 'whisper-cli'),
      join(baseDir, 'build', 'bin', 'Release', 'whisper-cli.exe'),
      join(baseDir, 'build', 'bin', 'whisper-cli.exe'),
      join(baseDir, 'build', 'bin', 'Release', 'whisper-cli'),
      join(baseDir, 'build', 'bin', 'whisper-cli')
    ].filter(Boolean);

    for (const item of fallbackCandidates) {
      if (await this.getPathKind(item) === 'file') {
        return item;
      }
    }

    throw new Error(
      `Whisper.cpp binary not found from configured path: ${candidate}. Set a full path to whisper-cli.exe or the whisper.cpp root folder.`
    );
  }

  private async findFirstModelBin(directory: string): Promise<string> {
    try {
      const entries = await fs.readdir(directory, { withFileTypes: true });
      const model = entries.find((entry) => entry.isFile() && /^ggml-.*\.bin$/i.test(entry.name));
      return model ? join(directory, model.name) : '';
    } catch {
      return '';
    }
  }

  private async resolveWhisperOutputTextPath(prefixPath: string): Promise<string> {
    const directPath = `${prefixPath}.txt`;
    if (await this.getPathKind(directPath) === 'file') {
      return directPath;
    }

    const parentDir = join(prefixPath, '..');
    const prefixName = String(prefixPath).split(/[/\\]/).pop() || '';

    try {
      const entries = await fs.readdir(parentDir, { withFileTypes: true });
      const match = entries.find(
        (entry) =>
          entry.isFile() &&
          entry.name.toLowerCase().endsWith('.txt') &&
          entry.name.toLowerCase().startsWith(prefixName.toLowerCase())
      );
      if (match) {
        return join(parentDir, match.name);
      }
    } catch {
    }

    return '';
  }

  private async resolveWhisperModelPath(configuredPath: string): Promise<string> {
    const candidate = String(configuredPath || '').trim();
    if (!candidate) {
      throw new Error('Whisper.cpp model path is not configured in Settings.');
    }

    const kind = await this.getPathKind(candidate);
    if (kind === 'file') {
      return candidate;
    }

    if (kind !== 'directory') {
      throw new Error(
        `Whisper.cpp model path not found: ${candidate}. Set a full model file path or the model folder.`
      );
    }

    const preferredCandidates = [
      join(candidate, 'ggml-base.en.bin'),
      join(candidate, 'models', 'ggml-base.en.bin')
    ];

    for (const item of preferredCandidates) {
      if (await this.getPathKind(item) === 'file') {
        return item;
      }
    }

    const discoveredDirect = await this.findFirstModelBin(candidate);
    if (discoveredDirect) {
      return discoveredDirect;
    }

    const discoveredModelsSubdir = await this.findFirstModelBin(join(candidate, 'models'));
    if (discoveredModelsSubdir) {
      return discoveredModelsSubdir;
    }

    throw new Error(
      `Whisper.cpp model file not found from configured path: ${candidate}. Set a full .bin model path or a folder containing ggml-*.bin.`
    );
  }

  private async transcribeWithOpenAI(audioBytes: Buffer, mimeType: string, settings: AppSettings): Promise<string> {
    const storedApiKey = await this.getApiKeySecret();
    const apiKey = this.resolveApiKey(settings.openaiBaseUrl, storedApiKey);

    const client = new OpenAI({
      apiKey,
      baseURL: settings.openaiBaseUrl
    });

    const extension = extensionFromMimeType(mimeType);
    const tempFilePath = join(tmpdir(), `ailens-ptt-${randomUUID()}.${extension}`);

    try {
      await fs.writeFile(tempFilePath, audioBytes);

      const result = await client.audio.transcriptions.create({
        file: createReadStream(tempFilePath),
        model: DEFAULT_TRANSCRIPTION_MODEL
      } as any);

      return String((result as any)?.text || '').trim();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const normalized = message.toLowerCase();

      if (this.isLocalEndpoint(settings.openaiBaseUrl) && normalized.includes('404')) {
        throw new Error(
          'Transcription endpoint is unavailable on this local provider. Use OpenAI for transcription or switch provider to whisper.cpp.'
        );
      }

      throw new Error(`Transcription failed: ${message}`);
    } finally {
      try {
        await fs.unlink(tempFilePath);
      } catch {
      }
    }
  }

  private async runWhisperCpp(binaryPath: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(binaryPath, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });

      let stdout = '';
      let stderr = '';

      const timeoutHandle = setTimeout(() => {
        child.kill();
        reject(new Error(`whisper.cpp timed out after ${Math.round(WHISPER_CPP_TIMEOUT_MS / 1000)}s.`));
      }, WHISPER_CPP_TIMEOUT_MS);

      child.stdout.on('data', (chunk) => {
        stdout += String(chunk || '');
      });

      child.stderr.on('data', (chunk) => {
        stderr += String(chunk || '');
      });

      child.on('error', (error) => {
        clearTimeout(timeoutHandle);
        reject(new Error(`Failed to launch whisper.cpp: ${error.message}`));
      });

      child.on('close', (code) => {
        clearTimeout(timeoutHandle);
        if (code === 0) {
          resolve({ stdout, stderr });
          return;
        }

        const details = (stderr || stdout || '').trim();
        reject(new Error(`whisper.cpp exited with code ${code}. ${details}`.trim()));
      });
    });
  }

  private async transcribeWithWhisperCpp(audioBytes: Buffer, mimeType: string, settings: AppSettings): Promise<string> {
    const binaryPath = await this.resolveWhisperBinaryPath(settings.whisperCppBinaryPath);
    const modelPath = await this.resolveWhisperModelPath(settings.whisperCppModelPath);

    const extension = extensionFromMimeType(mimeType);
    const audioFilePath = join(tmpdir(), `ailens-ptt-${randomUUID()}.${extension}`);
    const outputPrefix = join(tmpdir(), `ailens-ptt-out-${randomUUID()}`);
    let outputTextPath = `${outputPrefix}.txt`;

    try {
      await fs.writeFile(audioFilePath, audioBytes);

      await this.runWhisperCpp(binaryPath, [
        '-m', modelPath,
        '-f', audioFilePath,
        '-otxt',
        '-of', outputPrefix,
        '-l', 'auto',
        '-nt'
      ]);

      const resolvedOutputPath = await this.resolveWhisperOutputTextPath(outputPrefix);
      if (resolvedOutputPath) {
        outputTextPath = resolvedOutputPath;
      }

      if (await this.getPathKind(outputTextPath) !== 'file') {
        throw new Error(
          'whisper.cpp completed but did not generate a text output file. This usually means unsupported input audio format or no detectable speech.'
        );
      }

      const text = String(await fs.readFile(outputTextPath, 'utf8') || '').trim();
      if (!text) {
        throw new Error('whisper.cpp returned empty transcription text.');
      }

      return text;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Whisper.cpp transcription failed: ${message}`);
    } finally {
      await Promise.all([
        fs.unlink(audioFilePath).catch(() => undefined),
        fs.unlink(outputTextPath).catch(() => undefined)
      ]);
    }
  }

  async transcribe(audioBytes: Buffer, mimeType: string): Promise<string> {
    const settings = await this.readSettings();
    if (!settings.enablePTT || settings.transcriptionProvider === 'none') {
      return '';
    }

    if (!audioBytes || audioBytes.length === 0) {
      throw new Error('No audio data received for transcription.');
    }

    if (settings.transcriptionProvider === 'whisper-cpp') {
      return this.transcribeWithWhisperCpp(audioBytes, mimeType, settings);
    }

    return this.transcribeWithOpenAI(audioBytes, mimeType, settings);
  }

  async validateWhisperPaths(input?: WhisperPathValidationInput): Promise<WhisperPathValidationResult> {
    const settings = await this.readSettings();
    const binaryPath = String(input?.binaryPath ?? settings.whisperCppBinaryPath ?? '').trim();
    const modelPath = String(input?.modelPath ?? settings.whisperCppModelPath ?? '').trim();

    try {
      const resolvedBinaryPath = await this.resolveWhisperBinaryPath(binaryPath);
      const resolvedModelPath = await this.resolveWhisperModelPath(modelPath);
      return {
        ok: true,
        message: 'Whisper.cpp paths are valid.',
        resolvedBinaryPath,
        resolvedModelPath
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        message
      };
    }
  }
}
