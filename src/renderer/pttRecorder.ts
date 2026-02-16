type RecordingResult = {
  audioBase64: string;
  mimeType: string;
};

const TARGET_SAMPLE_RATE = 16_000;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}

function clampSample(value: number): number {
  if (value > 1) {
    return 1;
  }
  if (value < -1) {
    return -1;
  }
  return value;
}

function encodeWavPcm16FromMonoFloat(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const wavBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wavBuffer);

  let offset = 0;
  const writeString = (value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
    offset += value.length;
  };

  writeString('RIFF');
  view.setUint32(offset, 36 + dataSize, true);
  offset += 4;
  writeString('WAVE');
  writeString('fmt ');
  view.setUint32(offset, 16, true);
  offset += 4;
  view.setUint16(offset, 1, true);
  offset += 2;
  view.setUint16(offset, 1, true);
  offset += 2;
  view.setUint32(offset, sampleRate, true);
  offset += 4;
  view.setUint32(offset, byteRate, true);
  offset += 4;
  view.setUint16(offset, blockAlign, true);
  offset += 2;
  view.setUint16(offset, 16, true);
  offset += 2;
  writeString('data');
  view.setUint32(offset, dataSize, true);
  offset += 4;

  for (let index = 0; index < samples.length; index += 1) {
    const clamped = clampSample(samples[index]);
    const pcmValue = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, Math.round(pcmValue), true);
    offset += 2;
  }

  return wavBuffer;
}

async function convertBlobToWav(blob: Blob): Promise<ArrayBuffer> {
  const inputBytes = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('AudioContext is unavailable for WAV conversion.');
  }

  const decodeContext = new AudioCtx();
  try {
    const decodedBuffer = await decodeContext.decodeAudioData(inputBytes.slice(0));
    const frameCount = Math.max(1, Math.ceil(decodedBuffer.duration * TARGET_SAMPLE_RATE));
    const renderContext = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);
    const sourceNode = renderContext.createBufferSource();
    sourceNode.buffer = decodedBuffer;
    sourceNode.connect(renderContext.destination);
    sourceNode.start(0);
    const rendered = await renderContext.startRendering();
    const mono = rendered.getChannelData(0);
    return encodeWavPcm16FromMonoFloat(mono, TARGET_SAMPLE_RATE);
  } finally {
    await decodeContext.close();
  }
}

export class PttRecorder {
  private stream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private activeMimeType = 'audio/webm';

  private selectMimeType(): string {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/ogg'
    ];

    for (const candidate of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    }

    return '';
  }

  private clearRecorder() {
    this.mediaRecorder = null;
    this.chunks = [];
  }

  private stopTracks() {
    if (!this.stream) {
      return;
    }
    for (const track of this.stream.getTracks()) {
      track.stop();
    }
    this.stream = null;
  }

  isRecording(): boolean {
    return Boolean(this.mediaRecorder && this.mediaRecorder.state === 'recording');
  }

  async start(): Promise<void> {
    if (this.isRecording()) {
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this environment.');
    }

    if (typeof MediaRecorder === 'undefined') {
      throw new Error('MediaRecorder API is unavailable in this environment.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    if (!this.stream || this.stream.getAudioTracks().length === 0) {
      this.stopTracks();
      throw new Error('No microphone device detected. Connect a mic and try again.');
    }

    this.activeMimeType = this.selectMimeType() || 'audio/webm';
    this.chunks = [];

    this.mediaRecorder = this.activeMimeType
      ? new MediaRecorder(this.stream, { mimeType: this.activeMimeType })
      : new MediaRecorder(this.stream);

    this.mediaRecorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };

    await new Promise<void>((resolve, reject) => {
      if (!this.mediaRecorder) {
        reject(new Error('Recorder failed to initialize.'));
        return;
      }

      this.mediaRecorder.onerror = () => {
        reject(new Error('Microphone recording failed.'));
      };

      this.mediaRecorder.onstart = () => {
        resolve();
      };

      this.mediaRecorder.start();
    });
  }

  async stop(): Promise<RecordingResult> {
    const recorder = this.mediaRecorder;
    if (!recorder) {
      throw new Error('PTT recording was not started.');
    }

    const audioBlob = await new Promise<Blob>((resolve, reject) => {
      recorder.onerror = () => reject(new Error('Failed to stop microphone recording.'));
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || this.activeMimeType || 'audio/webm';
        resolve(new Blob(this.chunks, { type: mimeType }));
      };
      recorder.stop();
    });

    this.clearRecorder();
    this.stopTracks();

    if (audioBlob.size <= 0) {
      throw new Error('No voice audio was captured. Hold the PTT key longer and try again.');
    }

    let audioBuffer = await audioBlob.arrayBuffer();
    let mimeType = audioBlob.type || this.activeMimeType || 'audio/webm';

    try {
      const wavBuffer = await convertBlobToWav(audioBlob);
      audioBuffer = wavBuffer;
      mimeType = 'audio/wav';
    } catch {
      audioBuffer = await audioBlob.arrayBuffer();
    }

    return {
      audioBase64: arrayBufferToBase64(audioBuffer),
      mimeType
    };
  }
}
