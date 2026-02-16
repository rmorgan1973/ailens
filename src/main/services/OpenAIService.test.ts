const chatCreateMock = jest.fn();
const responseCreateMock = jest.fn();
const modelsListMock = jest.fn();

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    chat: {
      completions: {
        create: chatCreateMock
      }
    },
    responses: {
      create: responseCreateMock
    },
    models: {
      list: modelsListMock
    }
  }))
}));

import { OpenAIService } from './OpenAIService';

describe('OpenAIService', () => {
  beforeEach(() => {
    chatCreateMock.mockReset();
    responseCreateMock.mockReset();
    modelsListMock.mockReset();
  });

  it('returns false when no active request is running', () => {
    const service = new OpenAIService({
      readSettings: async () => ({
        openaiBaseUrl: 'http://127.0.0.1:11434/v1',
        model: 'test-model',
        captureMode: 'active-window',
        theme: 'dark',
        cursorZoomPercent: 22,
        captureHotkey: 'Control+Shift+Space',
        autoSpeak: false,
        verboseOutput: false,
        openScreenshotAfterCapture: true,
        enableExternalLookup: false,
        enablePTT: false,
        pttHotkey: 'RightAlt',
        transcriptionProvider: 'openai',
        whisperCppBinaryPath: '',
        whisperCppModelPath: '',
        hasApiKey: false
      }),
      getApiKeySecret: async () => ''
    });

    expect(service.cancelActiveRequest()).toBe(false);
  });

  it('handles non-image prompt using chat completions on local endpoint', async () => {
    chatCreateMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: 'hello from model'
          }
        }
      ]
    });

    const service = new OpenAIService({
      readSettings: async () => ({
        openaiBaseUrl: 'http://127.0.0.1:11434/v1',
        model: 'test-model',
        captureMode: 'active-window',
        theme: 'dark',
        cursorZoomPercent: 22,
        captureHotkey: 'Control+Shift+Space',
        autoSpeak: false,
        verboseOutput: false,
        openScreenshotAfterCapture: true,
        enableExternalLookup: false,
        enablePTT: false,
        pttHotkey: 'RightAlt',
        transcriptionProvider: 'openai',
        whisperCppBinaryPath: '',
        whisperCppModelPath: '',
        hasApiKey: false
      }),
      getApiKeySecret: async () => ''
    });

    const result = await service.askWithImage({
      promptText: 'summarize this'
    });

    expect(result.text).toContain('hello from model');
    expect(chatCreateMock).toHaveBeenCalled();
  });
});
