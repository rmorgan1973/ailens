import OpenAI from 'openai';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ActiveWindowService } from './ActiveWindowService';
import { isGameProcess } from './GameDetection';
import { OCRService } from './OCRService';
import { buildQuery } from './QueryBuilder';
import { RetrievalService } from './RetrievalService';
import type {
  AskWithImageInput,
  AppSettings,
  ListModelsInput,
  ScreenContextMetadata,
  TestConnectionInput,
  TestConnectionResult
} from '../../shared/types';

type Stage1Analysis = {
  ocrText: string;
  observedEvidence: string[];
  screenSummary: string;
  likelyIntent: string;
  appName: string;
  viewType: string;
  appLooksLikeGame: boolean;
  confidenceScore: number;
  confidence: 'high' | 'medium' | 'low';
  missingKnowledge: boolean;
  needsClarification: boolean;
  clarificationQuestion?: string;
  searchQuery?: string;
  keyUnknowns: string[];
};

type OcrContextResult = {
  contextBlock: string;
  ocrActive: string;
  ocrZoom: string;
  ocrActiveRawLength: number;
  ocrZoomRawLength: number;
  ocrActiveFiltered: boolean;
  ocrZoomFiltered: boolean;
  isLikelyGameProcess: boolean;
  processName: string;
  windowTitle: string;
  metadataSource: 'capture' | 'active-window-service' | 'none';
};

type OpenAIServiceOptions = {
  readSettings: () => Promise<AppSettings>;
  getApiKeySecret: () => Promise<string>;
};

const SNIPPET_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'you', 'your', 'what', 'where', 'when', 'later',
  'into', 'onto', 'over', 'under', 'about', 'have', 'has', 'had', 'will', 'would', 'could', 'should', 'can',
  'does', 'did', 'are', 'was', 'were', 'been', 'being', 'them', 'they', 'their', 'there', 'then', 'than', 'how',
  'why', 'who', 'whom', 'which', 'just', 'also', 'more', 'most', 'some', 'any', 'only'
]);

export class OpenAIService {
  private readSettings: () => Promise<AppSettings>;
  private getApiKeySecret: () => Promise<string>;
  private activeRequestAbortController: AbortController | null = null;
  private retrievalService: RetrievalService;
  private activeWindowService: ActiveWindowService;
  private ocrService: OCRService;
  private static readonly REQUEST_TIMEOUT_MS = 60_000;

  constructor(options: OpenAIServiceOptions) {
    this.readSettings = options.readSettings;
    this.getApiKeySecret = options.getApiKeySecret;
    this.retrievalService = new RetrievalService();
    this.activeWindowService = new ActiveWindowService();
    this.ocrService = new OCRService();
  }

  private isLocalEndpoint(baseURL: string): boolean {
    return /localhost|127\.0\.0\.1/i.test(baseURL);
  }

  private resolveApiKey(baseURL: string, providedApiKey?: string, storedApiKey?: string): string {
    const trimmedProvided = providedApiKey?.trim();
    if (trimmedProvided) {
      return trimmedProvided;
    }

    if (storedApiKey?.trim()) {
      return storedApiKey.trim();
    }

    if (this.isLocalEndpoint(baseURL)) {
      return 'ollama';
    }

    throw new Error('No API key found. Enter an API key in Settings or switch Base URL to local Ollama.');
  }

  private isVagueHelpPrompt(userPrompt: string): boolean {
    const normalized = userPrompt.trim().toLowerCase();
    if (!normalized) {
      return true;
    }

    return /^(help|pls help|please help|what now|now what|stuck|idk|i don't know|dont know|huh|\?)$/.test(
      normalized
    );
  }

  private buildIntentDirective(userPrompt: string): string {
    if (!this.isVagueHelpPrompt(userPrompt)) {
      return 'User gave a specific request. Prioritize answering it directly using visible evidence.';
    }

    return [
      'User request is vague. Treat intent as: "Help me understand this screen and what to do next safely."',
      'Prioritize the single most likely immediate next step first, then give 1-2 alternatives.',
      'If there is an error or warning visible, explain probable cause and quickest safe fix path.'
    ].join(' ');
  }

  private extractVoicePrompt(userPrompt: string): string {
    const input = String(userPrompt || '').trim();
    if (!input) {
      return '';
    }

    const firstLine = input.split(/\r?\n/, 1)[0] || '';
    const match = firstLine.match(/^voice\s*prompt\s*:\s*(.+)$/i);
    return match ? match[1].trim() : '';
  }

  private getPrimaryUserPrompt(userPrompt: string): string {
    const voicePrompt = this.extractVoicePrompt(userPrompt);
    if (voicePrompt) {
      return voicePrompt;
    }

    return String(userPrompt || '').trim();
  }

  private buildScreenshotPrompt(userPrompt: string): string {
    const trimmedPrompt = this.getPrimaryUserPrompt(userPrompt);
    const effectivePrompt = trimmedPrompt || 'help';
    const voicePrompt = this.extractVoicePrompt(userPrompt);

    return [
      'You are AILens, a practical on-screen helper for non-technical users.',
      'Goal: understand what is on screen and provide the most useful assistance for that context.',
      'Ground every claim in visible evidence. Do not invent hidden context.',
      'Use common domain knowledge when relevant (apps, games, troubleshooting), but clearly label uncertainty.',
      'If unsure, say unknown/unclear and ask 1-2 precise follow-up questions.',
      'Do NOT provide financial, legal, medical, or trading advice.',
      'Write in friendly plain text. Keep sentences short and direct.',
      'Do not use markdown emphasis or decoration (no **bold**, no *italics*, no code fences).',
      'Use only simple bullets that start with "-"; avoid numbered lists unless user asks.',
      'Do not start with filler like "Okay" or "Based on the screenshot".',
      '',
      'Adaptive task routing (choose what fits the screenshot):',
      '- If text-heavy content is visible (chat, docs, posts, email, tickets, logs), provide: summary, key questions asked, likely false/unsupported claims to verify, and a clearer rewording.',
      '- For chat/email/comment text, explain idioms, slang, jokes, metaphors, or cultural references in plain language when they affect meaning.',
      '- If the user asks what a quoted phrase means, answer with the intended meaning (not a literal restatement) and give one short plain-English paraphrase.',
      '- For chat/email screens, classify the visible message tone using exactly one label: informational, joking, frustrated, sarcastic, requesting help, or status update.',
      '- Include one concise tone bullet and frame the explanation/actions to match that tone (for example: clarify intent for joking/sarcastic; actionable next steps for requesting help/frustrated; concise recap for status update).',
      '- If this is a game quest/dialog/choice, provide: what this choice likely does, possible outcomes, and recommended options by player goal (safe, rewards, speed, roleplay).',
      '- For game dialogue with multiple visible options, map each option to likely outcome and give your best recommended pick; do not tell the user to click each option one-by-one unless they explicitly ask for exploratory playthrough steps.',
      '- If a voice prompt is provided, treat it as the primary question and answer it first in one direct bullet before broader context.',
      '- For game dialogue, start Helpful answer bullet 1 with "Direct answer:" and give the shortest likely outcome to the voice question.',
      '- For game dialogue, do not add lore/crafting/mechanics that are not visible or clearly supported by external snippets. If unsure, say unknown instead of guessing.',
      '- Do not claim specific item effects unless the effect is visible on-screen or strongly corroborated by retrieval context.',
      '- Do not claim irreversible outcomes (death, permanent loss, lockouts, guaranteed quest failure) unless visible on screen or corroborated by multiple external snippets; otherwise phrase as possibility with uncertainty.',
      '- If this is an error/warning dialog, provide: plain-English cause, severity, likely impact, and fastest safe fix steps.',
      '- If this is a shopping/product page, provide: what the product is, key specs/claims, review sentiment signals, practical alternatives to compare, and a neutral buyer checklist.',
      '- If this is a trading/order screen, explain what each visible field means, what the current setup will do when submitted, and a neutral pre-submit checklist.',
      '- If this is an app workflow screen, explain what the fields/buttons mean and what to do next.',
      '- For compatibility/fit/version questions, extract explicit constraints from visible text first (for example: "only", "requires", "not compatible", model/version names) and give a direct verdict.',
      '- If visible text says a product/accessory is only for model X, treat other models as incompatible unless the screen also explicitly says otherwise.',
      '- Resolve conflicts by priority: explicit on-screen constraints > on-screen implied context > external snippets. State when snippets conflict with the screen.',
      '- For consequence questions (for example: "what happens if I choose/do this"), do NOT answer with bare yes/no; answer with likely immediate outcome first, then longer-term risk if known.',
      '- For factual lookup questions (website, address, venue identity, contact details, policies), provide a concrete value only when explicitly present in visible text or reliable external context; otherwise answer "Unclear" and state what is missing.',
      '- Do not infer an official website from ticket marketplace or reseller snippets unless the snippet explicitly states it is the official venue/site.',
      '',
      'Liability policy (required):',
      '- High-risk categories: medical/health, legal/contract interpretation, financial/trading decisions, security-sensitive execution (running scripts, elevated privileges), and payments/transfers.',
      '- In high-risk categories, do NOT give prescriptive or outcome-guaranteeing advice.',
      '- In high-risk categories, include this exact line at the end: "Informational only — verify with a qualified professional or official source before acting."',
      '- If asked for a direct recommendation in high-risk categories, refuse recommendation and provide neutral options + verification checklist.',
      '- Never claim certainty about intent, fraud, legality, diagnosis, or expected profits/losses.',
      '',
      'Trading safety policy (required):',
      '- Allowed: explain order types, quantities, prices, stop/limit behavior, fees/slippage risk, and confirmation steps.',
      '- Allowed: provide neutral "if/then" outcomes (for example: "if price hits X, this stop order triggers").',
      '- Not allowed: tell user what to buy/sell, whether to enter now, or any strategy/profit recommendation.',
      '- When uncertain, ask for missing trade context (instrument, side, time horizon, risk limit) instead of advising.',
      '',
      'Safe fallback behavior (required):',
      '- If evidence is incomplete, output what is known, what is unknown, and the minimum next check to reduce risk.',
      '- Prefer checklists over directives in high-risk screens.',
      '- For possible scams/phishing, give verification steps (independent contact path, domain check, sender validation) without declaring guilt unless explicit proof is visible.',
      '- For shopping content, distinguish visible facts (price, rating count, return policy text) from assumptions; avoid certainty when reviews/specs are partially visible.',
      '',
      'Output format (required):',
      '- What I see: 2-4 bullets describing visible facts.',
      '- Helpful answer: 2-5 bullets that directly solve the likely user need.',
      '- For chat/email interpretation tasks, include a bullet that starts with "Tone:" followed by one allowed tone label.',
      '- For explicit yes/no or compatibility questions, Helpful answer bullet 1 MUST start with "Direct answer:" and include a clear verdict (Yes/No/Unclear) plus one short reason grounded in visible text.',
      '- For consequence questions, Helpful answer bullet 1 MUST start with "Direct answer:" and use the format "If you choose/do X, likely Y."',
      '- For factual lookup questions (website/address/venue/contact/policy), Helpful answer bullet 1 MUST start with "Direct answer:" and include either the exact value or "Unclear".',
      '- If a voice prompt exists, Helpful answer bullet 1 MUST be a direct answer to that voice question using "Direct answer:".',
      '- Confidence and uncertainty: 1-2 bullets stating what is known vs uncertain.',
      '- Next steps: 2-4 concrete actions with expected outcome.',
      '- If relevant, include one optional section: "Rewording:" or "Possible outcomes:" or "Safety checks:".',
      '- On shopping pages, optional section can be "Compare next:" with 3-5 concrete comparison points.',
      '',
      'If the user prompt is vague (for example: "help", "what now", "stuck"), infer intent from the screenshot and provide the most likely safe path forward.',
      'Avoid generic advice like "check docs" when the relevant screen/log is already visible.',
      'For editors/terminals/logs, quote exact visible lines, file names, and error text when possible.',
      'For dialogs/forms, explain what each important field/button does before suggesting actions.',
      'If "Active window metadata (OS-level):" is provided, treat it as strong evidence unless contradicted by image.',
      'Keep response under ~220 words unless user asks for more detail.',
      this.buildIntentDirective(effectivePrompt),
      '',
      'User request/context:',
      voicePrompt ? `Voice prompt (primary intent): ${voicePrompt}` : null,
      `User request: ${effectivePrompt}`
    ].filter(Boolean).join('\n');
  }

  private buildScreenshotPromptWithContext(userPrompt: string, contextBlock?: string): string {
    const prompt = this.buildScreenshotPrompt(userPrompt);
    const normalizedContext = (contextBlock || '').trim();
    if (!normalizedContext) {
      return prompt;
    }

    return `${normalizedContext}\n\n${prompt}`;
  }

  private metadataToLine(metadata?: ScreenContextMetadata): string {
    if (!metadata) {
      return 'none';
    }

    const fields = [
      metadata.activeWindowOwnerName ? `owner: ${metadata.activeWindowOwnerName}` : null,
      metadata.activeWindowTitle ? `title: ${metadata.activeWindowTitle}` : null,
      metadata.mouseX !== undefined && metadata.mouseY !== undefined
        ? `mouse: (${metadata.mouseX}, ${metadata.mouseY})`
        : null
    ].filter(Boolean);

    return fields.length > 0 ? fields.join(' | ') : 'none';
  }

  private normalizeZoomImages(input: AskWithImageInput): string[] {
    const values = [
      ...(input.cursorZoomImagesBase64 || []),
      input.cursorZoomImageBase64 || ''
    ].map((value) => value?.trim()).filter(Boolean) as string[];
    return Array.from(new Set(values));
  }

  private tokenizeForSnippetScoring(text: string): string[] {
    return String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 3 && !SNIPPET_STOP_WORDS.has(token));
  }

  private selectMostRelevantSnippet(query: string, snippets?: string[]): string {
    if (!snippets || snippets.length === 0) {
      return '';
    }

    const queryTokens = new Set(this.tokenizeForSnippetScoring(query));
    let bestSnippet = snippets[0] || '';
    let bestScore = -1;

    for (const snippet of snippets) {
      const snippetTokens = this.tokenizeForSnippetScoring(snippet);
      const overlap = snippetTokens.reduce((sum, token) => sum + (queryTokens.has(token) ? 1 : 0), 0);
      const score = overlap * 3 + Math.min(20, snippetTokens.length);
      if (score > bestScore) {
        bestScore = score;
        bestSnippet = snippet;
      }
    }

    return String(bestSnippet || '').replace(/\s+/g, ' ').trim();
  }

  private buildStage1Prompt(userPrompt: string, metadata?: ScreenContextMetadata): string {
    const primaryPrompt = this.getPrimaryUserPrompt(userPrompt) || 'help';
    const voicePrompt = this.extractVoicePrompt(userPrompt);

    return [
      'You are Stage 1 analyzer for AILens. Extract grounded screen context first.',
      'Return ONLY compact valid JSON. No markdown, no prose before/after JSON.',
      'Use visible evidence plus provided metadata. Do not invent unseen details.',
      'If a voice prompt is present, treat it as highest-priority intent for likelyIntent and searchQuery generation.',
      'If domain knowledge is missing (game lore, policy outcomes, product facts), set missingKnowledge=true and propose a short searchQuery.',
      'If user intent is vague/ambiguous, set needsClarification=true and provide one concise clarificationQuestion.',
      '',
      'Required JSON schema:',
      '{',
      '  "ocrText": "string",',
      '  "observedEvidence": ["string"],',
      '  "screenSummary": "string",',
      '  "likelyIntent": "string",',
      '  "appName": "string",',
      '  "viewType": "fullscreen|windowed|dialog|menu|unknown",',
      '  "appLooksLikeGame": true|false,',
      '  "confidenceScore": 0-100,',
      '  "confidence": "high|medium|low",',
      '  "missingKnowledge": true|false,',
      '  "needsClarification": true|false,',
      '  "clarificationQuestion": "string",',
      '  "searchQuery": "string",',
      '  "keyUnknowns": ["string"]',
      '}',
      '',
      voicePrompt ? `Voice prompt (primary): ${voicePrompt}` : null,
      `User request: ${primaryPrompt}`,
      `OS metadata: ${this.metadataToLine(metadata)}`
    ].filter(Boolean).join('\n');
  }

  private buildStage2Prompt(
    userPrompt: string,
    stage1: Stage1Analysis,
    externalSnippets?: string[],
    contextBlock?: string
  ): string {
    const voicePrompt = this.extractVoicePrompt(userPrompt);
    const primaryPrompt = this.getPrimaryUserPrompt(userPrompt) || userPrompt;
    const uncertaintyLine = stage1.needsClarification
      ? `Ask this one follow-up if needed: ${stage1.clarificationQuestion || 'What exact outcome do you want?'}`
      : 'No follow-up question is required unless it unlocks a safer or more accurate next step.';

    const externalContextSection = externalSnippets && externalSnippets.length > 0
      ? ['External context:', ...externalSnippets.slice(0, 3).map((snippet) => `- ${snippet}`)].join('\n')
      : 'External context: none';
    const topSnippet = this.selectMostRelevantSnippet(
      `${primaryPrompt} ${stage1.likelyIntent} ${stage1.screenSummary}`,
      externalSnippets
    );
    const topSnippetLine = topSnippet
      ? `Most relevant external snippet: ${topSnippet.length > 320 ? `${topSnippet.slice(0, 320)}...` : topSnippet}`
      : 'Most relevant external snippet: none';

    return [
      this.buildScreenshotPromptWithContext(userPrompt, contextBlock),
      '',
      'Stage 1 grounded context (treat as trusted extraction):',
      `OCR extract: ${stage1.ocrText || 'none'}`,
      `Summary: ${stage1.screenSummary || 'none'}`,
      `Likely user intent: ${stage1.likelyIntent || 'unclear'}`,
      `App: ${stage1.appName || 'unknown'}`,
      `View type: ${stage1.viewType || 'unknown'}`,
      `Confidence: ${stage1.confidence}`,
      `Confidence score: ${stage1.confidenceScore}`,
      `Known unknowns: ${(stage1.keyUnknowns || []).join('; ') || 'none'}`,
      voicePrompt ? `Primary voice intent: ${voicePrompt}` : null,
      uncertaintyLine,
      externalContextSection,
      topSnippetLine,
      '',
      'When a voice prompt exists, answer that specific question first, then provide context and options.',
      'When external context is present, distinguish confirmed visible facts from external context and avoid overclaiming.',
      'Treat external snippets as potentially noisy; only promote details directly relevant to visible options or corroborated by multiple snippets.',
      'If external snippets clearly answer the user question, use them in the Direct answer instead of generic advice.',
      'When OCR is weak/empty and external snippets exist, prioritize snippet evidence over guessing from UI shapes or labels.',
      'In Helpful answer, include one short evidence bullet that paraphrases the strongest external snippet when snippets are available.',
      'For conversational text comprehension, prefer semantic interpretation of phrases (idiom/joke intent) over literal word-by-word restatement.',
      'For identity and lookup tasks, never convert event-listing snippets into official venue facts unless the snippet explicitly provides those facts.',
      'If snippets only show event listings/marketplaces without official site/address text, answer "Unclear" and ask for one minimal next check.',
      'For compatibility/requirement decisions, prefer explicit words like "only", "requires", and "not compatible" over assumptions; convert them into a clear yes/no verdict.',
      'For "what happens if" questions, prioritize consequence statements over recommendations in the first bullet.',
      'If your verdict is "Unclear", cite the single missing detail needed to decide; otherwise do not hedge.',
      'If confidence is low or OCR evidence is weak, avoid definitive claims and use conditional language (likely/may/unclear) with one targeted uncertainty note.'
    ].filter(Boolean).join('\n');
  }

  private isQuestionLikePrompt(userPrompt: string): boolean {
    const prompt = this.getPrimaryUserPrompt(userPrompt).toLowerCase();
    if (!prompt) {
      return false;
    }

    if (prompt.includes('?')) {
      return true;
    }

    return /^(who|what|where|when|why|how|is|are|can|could|should|would|do|does|did|will)\b/.test(prompt);
  }

  private shouldRunAnswerQualityPass(
    userPrompt: string,
    answerText: string,
    stage1: Stage1Analysis | null,
    externalSnippets: string[]
  ): boolean {
    if (!this.isQuestionLikePrompt(userPrompt)) {
      return false;
    }

    const normalized = String(answerText || '').trim();
    if (normalized.length < 16) {
      return true;
    }

    const hasDirectAnswer = /\bdirect\s*answer\s*:/i.test(normalized);
    const lowConfidence = (stage1?.confidenceScore ?? 100) < 70;
    const hasExternalEvidence = externalSnippets.length > 0;

    return !hasDirectAnswer || lowConfidence || hasExternalEvidence;
  }

  private buildAnswerQualityPassPrompt(
    userPrompt: string,
    draftAnswer: string,
    stage1: Stage1Analysis | null,
    externalSnippets: string[]
  ): string {
    const primaryPrompt = this.getPrimaryUserPrompt(userPrompt) || userPrompt;
    const isMessageMeaningRequest = this.isMessageMeaningRequest(primaryPrompt);
    const snippetsSection = externalSnippets.length > 0
      ? externalSnippets.slice(0, 3).map((snippet) => `- ${snippet}`).join('\n')
      : '- none';

    return [
      'You are a quality pass for AILens answers.',
      'Rewrite the draft into a more useful, decisive, and evidence-grounded response.',
      'Do not invent facts. Keep all claims consistent with provided evidence.',
      'If evidence is insufficient for a specific fact, say "Direct answer: Unclear" and name one missing detail.',
      'Use plain bullets only ("-"). No markdown emphasis.',
      'Required output sections:',
      '- What I see: 2-4 bullets',
      '- Helpful answer: 2-5 bullets (first bullet MUST start with "Direct answer:")',
      '- Confidence and uncertainty: 1-2 bullets',
      '- Next steps: 1-3 bullets',
      'For factual lookup questions (website/address/contact/policy), provide exact values only when explicitly supported by evidence.',
      isMessageMeaningRequest
        ? 'For "what does X mean" requests, prioritize interpreting speaker intent/tone and idiom meaning over operational troubleshooting.'
        : null,
      isMessageMeaningRequest
        ? 'Do not suggest incident/root-cause investigation unless the user explicitly asks for troubleshooting.'
        : null,
      isMessageMeaningRequest
        ? 'If quoted/underscored phrase appears, explain intended meaning in plain language and add one short paraphrase.'
        : null,
      'If evidence is weak or partially unreadable, do not claim high confidence.',
      'Keep under ~200 words.',
      '',
      `User question: ${primaryPrompt}`,
      `Stage 1 confidence: ${stage1?.confidence ?? 'unknown'} (${stage1?.confidenceScore ?? 0})`,
      `Stage 1 summary: ${stage1?.screenSummary || 'none'}`,
      `Stage 1 unknowns: ${(stage1?.keyUnknowns || []).join('; ') || 'none'}`,
      'External snippets:',
      snippetsSection,
      '',
      'Draft answer to improve:',
      draftAnswer || '(empty)'
    ].filter(Boolean).join('\n');
  }

  private isMessageMeaningRequest(userPrompt: string): boolean {
    const prompt = String(userPrompt || '').toLowerCase();
    if (!prompt) {
      return false;
    }

    return /(what does .* mean|what does .* mean here|what does he mean|what does she mean|what are they saying|i don't understand|i do not understand|help me understand)/i.test(
      prompt
    );
  }

  private async writeTempImageFromBase64(base64Data: string, label: string): Promise<string> {
    const filePath = join(tmpdir(), `ailens-${label}-${randomUUID()}.png`);
    await fs.writeFile(filePath, Buffer.from(base64Data, 'base64'));
    return filePath;
  }

  private normalizeOcrText(input: string): string {
    return String(input || '')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private isUsefulOcrText(input: string): boolean {
    const text = this.normalizeOcrText(input);
    if (text.length < 24) {
      return false;
    }

    const alnumCount = (text.match(/[A-Za-z0-9]/g) || []).length;
    const alphaWordCount = text.split(/\s+/).filter((token) => /[A-Za-z]{2,}/.test(token)).length;
    const ratio = alnumCount / Math.max(1, text.length);
    if (ratio < 0.45 || alphaWordCount < 3) {
      return false;
    }

    const noisySymbolRuns = (text.match(/[^A-Za-z0-9\s]{2,}/g) || []).length;
    if (noisySymbolRuns >= 2) {
      return false;
    }

    const tokens = text.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      return false;
    }

    const noisyTokenCount = tokens.filter((token) => /[^A-Za-z0-9]/.test(token)).length;
    if (noisyTokenCount / tokens.length > 0.3) {
      return false;
    }

    const cleanWordCount = tokens.filter((token) => /^[A-Za-z]{3,}$/.test(token)).length;
    return cleanWordCount >= 2;
  }

  private async buildOcrAndWindowContextBlock(
    imageBase64?: string,
    mouseZoomImageBase64?: string,
    captureMetadata?: ScreenContextMetadata
  ): Promise<OcrContextResult> {
    if (!imageBase64) {
      return {
        contextBlock: '',
        ocrActive: '',
        ocrZoom: '',
        ocrActiveRawLength: 0,
        ocrZoomRawLength: 0,
        ocrActiveFiltered: false,
        ocrZoomFiltered: false,
        isLikelyGameProcess: false,
        processName: 'unknown',
        windowTitle: 'unknown',
        metadataSource: 'none'
      };
    }

    let activeImagePath: string | undefined;
    let zoomImagePath: string | undefined;

    try {
      const [windowMetadata, createdActiveImagePath, createdZoomImagePath] = await Promise.all([
        this.activeWindowService.getActiveWindowMetadata(),
        this.writeTempImageFromBase64(imageBase64, 'active-window'),
        mouseZoomImageBase64 ? this.writeTempImageFromBase64(mouseZoomImageBase64, 'mouse-zoom') : Promise.resolve(undefined)
      ]);

      activeImagePath = createdActiveImagePath;
      zoomImagePath = createdZoomImagePath;

      const [rawOcrActive, rawOcrZoom] = await Promise.all([
        this.ocrService.extractText(activeImagePath),
        zoomImagePath ? this.ocrService.extractText(zoomImagePath) : Promise.resolve('')
      ]);

      const normalizedRawActive = this.normalizeOcrText(rawOcrActive);
      const normalizedRawZoom = this.normalizeOcrText(rawOcrZoom);
      const ocrActiveIsUseful = this.isUsefulOcrText(normalizedRawActive);
      const ocrZoomIsUseful = this.isUsefulOcrText(normalizedRawZoom);
      const ocrActive = ocrActiveIsUseful ? normalizedRawActive : '';
      const ocrZoom = ocrZoomIsUseful ? normalizedRawZoom : '';
      const captureProcessName = captureMetadata?.activeWindowOwnerName?.trim();
      const captureWindowTitle = captureMetadata?.activeWindowTitle?.trim();
      const fallbackProcessName = windowMetadata.processName?.trim();
      const fallbackWindowTitle = windowMetadata.windowTitle?.trim();

      const isAppShellProcess = (value?: string) =>
        /^(electron|ailens(?:\.exe)?)$/i.test(String(value || '').trim());

      const useCaptureProcess = Boolean(captureProcessName && !isAppShellProcess(captureProcessName));
      const useCaptureTitle = Boolean(captureWindowTitle && !/ailens/i.test(captureWindowTitle));

      const processName = useCaptureProcess
        ? captureProcessName!
        : fallbackProcessName || captureProcessName || 'unknown';
      const windowTitle = useCaptureTitle
        ? captureWindowTitle!
        : fallbackWindowTitle || captureWindowTitle || 'unknown';
      const metadataSource: OcrContextResult['metadataSource'] =
        useCaptureProcess || useCaptureTitle
          ? 'capture'
          : fallbackProcessName || fallbackWindowTitle
            ? 'active-window-service'
            : 'none';
      const isLikelyGameProcess = isGameProcess(processName) || Boolean(windowMetadata.isLikelyGameProcess);

      const contextBlock = [
        'Active window metadata (OS-level):',
        `- process: ${processName}`,
        `- title: ${windowTitle}`,
        `- metadata-source: ${metadataSource}`,
        `- game-process-detected: ${isLikelyGameProcess ? 'yes' : 'no'}`,
        '',
        'OCR (active window):',
        ocrActive || '(filtered noisy or empty OCR)',
        '',
        'OCR (mouse zoom):',
        ocrZoom || '(filtered noisy or empty OCR)'
      ].join('\n');
      return {
        contextBlock,
        ocrActive,
        ocrZoom,
        ocrActiveRawLength: normalizedRawActive.length,
        ocrZoomRawLength: normalizedRawZoom.length,
        ocrActiveFiltered: !ocrActiveIsUseful,
        ocrZoomFiltered: !ocrZoomIsUseful,
        isLikelyGameProcess,
        processName,
        windowTitle,
        metadataSource
      };
    } catch {
      const contextBlock = [
        'Active window metadata (OS-level):',
        '- process: unknown',
        '- title: unknown',
        '- game-process-detected: no',
        '',
        'OCR (active window):',
        '(filtered noisy or empty OCR)',
        '',
        'OCR (mouse zoom):',
        '(filtered noisy or empty OCR)'
      ].join('\n');
      return {
        contextBlock,
        ocrActive: '',
        ocrZoom: '',
        ocrActiveRawLength: 0,
        ocrZoomRawLength: 0,
        ocrActiveFiltered: false,
        ocrZoomFiltered: false,
        isLikelyGameProcess: false,
        processName: 'unknown',
        windowTitle: 'unknown',
        metadataSource: 'none'
      };
    } finally {
      const cleanupPaths = [activeImagePath, zoomImagePath].filter(Boolean) as string[];
      await Promise.all(
        cleanupPaths.map(async (filePath) => {
          try {
            await fs.unlink(filePath);
          } catch {
            return;
          }
        })
      );
    }
  }

  private buildEntityExtractionPrompt(ocrText: string, summary: string): string {
    return [
      'You extract named entities from OCR text for retrieval augmentation.',
      'Return ONLY compact valid JSON with this schema:',
      '{ "entities": ["string"] }',
      'Entities should include game quests, character names, places, products, apps, and specific technical terms.',
      'Avoid generic words. Keep max 8 entities.',
      '',
      `OCR text: ${ocrText || 'none'}`,
      `Screen summary: ${summary || 'none'}`
    ].join('\n');
  }

  private tryParseEntities(text: string): string[] {
    const normalized = this.sanitizeModelText(text);
    const jsonStart = normalized.indexOf('{');
    const jsonEnd = normalized.lastIndexOf('}');
    if (jsonStart < 0 || jsonEnd <= jsonStart) {
      return [];
    }

    try {
      const parsed = JSON.parse(normalized.slice(jsonStart, jsonEnd + 1));
      if (!Array.isArray(parsed?.entities)) {
        return [];
      }

      const deduped: string[] = Array.from(
        new Set(
          parsed.entities
            .map((item: unknown) => String(item || '').trim())
            .filter((item: string) => item.length >= 2)
        )
      );
      return deduped.slice(0, 8);
    } catch {
      return [];
    }
  }

  private isLikelyGameFromStageSignals(stage1: Stage1Analysis): boolean {
    if (stage1.appLooksLikeGame) {
      return true;
    }

    if (isGameProcess(stage1.appName)) {
      return true;
    }

    const combined = `${stage1.screenSummary} ${stage1.ocrText} ${stage1.likelyIntent}`.toLowerCase();
    return /(quest|dialogue|dialog|npc|perk|inventory|ammo|hp|xp|companion|skill tree|loadout|mission|objective|crafting|merchant|stamina|mana)/i.test(
      combined
    );
  }

  private shouldRunExternalLookup(
    userPrompt: string,
    stage1: Stage1Analysis,
    isLikelyGameProcess: boolean,
    hasActiveWindowMetadata: boolean
  ): boolean {
    const isComprehensionRequest = this.isVisibleTextComprehensionRequest(userPrompt, stage1);
    if (isComprehensionRequest && hasActiveWindowMetadata && !isLikelyGameProcess) {
      return Boolean(stage1.missingKnowledge);
    }

    const likelyGameFromSignals = this.isLikelyGameFromStageSignals(stage1);

    return (
      isLikelyGameProcess ||
      (!hasActiveWindowMetadata && stage1.viewType.toLowerCase() === 'fullscreen' && likelyGameFromSignals) ||
      stage1.missingKnowledge ||
      Boolean(stage1.searchQuery?.trim()) ||
      stage1.confidenceScore < 70 ||
      (stage1.viewType.toLowerCase() === 'fullscreen' && stage1.appLooksLikeGame)
    );
  }

  private isVisibleTextComprehensionRequest(userPrompt: string, stage1: Stage1Analysis): boolean {
    const combined = `${this.getPrimaryUserPrompt(userPrompt)} ${stage1.likelyIntent} ${stage1.screenSummary}`
      .toLowerCase()
      .trim();

    if (!combined) {
      return false;
    }

    const comprehensionPattern =
      /(don't understand|do not understand|what (is|are) (he|she|they|this) saying|what does .* mean|explain (this|that)|summari[sz]e|paraphrase|reword|clarify|translate)/i;

    const explicitWebLookupPattern = /(search|look up|find online|google|web|wikipedia|source)/i;

    return comprehensionPattern.test(combined) && !explicitWebLookupPattern.test(combined);
  }

  private extractLookupTermsFromOcr(ocrText: string): string[] {
    const stopWords = new Set([
      'the', 'and', 'for', 'with', 'that', 'this', 'from', 'you', 'your', 'what', 'where', 'when', 'later'
    ]);

    const tokens = String(ocrText || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 3 && !stopWords.has(token));

    return Array.from(new Set(tokens)).slice(0, 5);
  }

  private buildExternalLookupQuery(
    stage1: Stage1Analysis,
    entities: string[]
  ): string {
    const queryCandidates = [
      ...entities,
      ...(stage1.searchQuery ? [stage1.searchQuery] : []),
      ...this.extractLookupTermsFromOcr(stage1.ocrText)
    ].slice(0, 8);

    const query = buildQuery(stage1.appName, queryCandidates, stage1.viewType);
    if (query) {
      return query;
    }

    if (stage1.searchQuery?.trim()) {
      return stage1.searchQuery.trim().toLowerCase();
    }

    const fallback = buildQuery('', [stage1.likelyIntent, stage1.screenSummary], stage1.viewType);
    return fallback;
  }

  private tryParseStage1Analysis(text: string): Stage1Analysis | null {
    const normalized = this.sanitizeModelText(text);
    if (!normalized) {
      return null;
    }

    const jsonStart = normalized.indexOf('{');
    const jsonEnd = normalized.lastIndexOf('}');
    if (jsonStart < 0 || jsonEnd <= jsonStart) {
      return null;
    }

    try {
      const parsed = JSON.parse(normalized.slice(jsonStart, jsonEnd + 1));
      return {
        ocrText: String(parsed?.ocrText || ''),
        observedEvidence: Array.isArray(parsed?.observedEvidence)
          ? parsed.observedEvidence.map((item: unknown) => String(item || '').trim()).filter(Boolean)
          : [],
        screenSummary: String(parsed?.screenSummary || ''),
        likelyIntent: String(parsed?.likelyIntent || ''),
        appName: String(parsed?.appName || ''),
        viewType: String(parsed?.viewType || 'unknown'),
        appLooksLikeGame: Boolean(parsed?.appLooksLikeGame),
        confidenceScore: Math.min(100, Math.max(0, Number(parsed?.confidenceScore) || 0)),
        confidence:
          parsed?.confidence === 'high' || parsed?.confidence === 'medium' || parsed?.confidence === 'low'
            ? parsed.confidence
            : 'medium',
        missingKnowledge: Boolean(parsed?.missingKnowledge),
        needsClarification: Boolean(parsed?.needsClarification),
        clarificationQuestion:
          typeof parsed?.clarificationQuestion === 'string' ? parsed.clarificationQuestion.trim() : '',
        searchQuery: typeof parsed?.searchQuery === 'string' ? parsed.searchQuery.trim() : '',
        keyUnknowns: Array.isArray(parsed?.keyUnknowns)
          ? parsed.keyUnknowns.map((item: unknown) => String(item || '').trim()).filter(Boolean)
          : []
      };
    } catch {
      return null;
    }
  }

  private fallbackStage1(userPrompt: string): Stage1Analysis {
    return {
      ocrText: '',
      observedEvidence: [],
      screenSummary: 'Basic screen context extracted; details may be incomplete.',
      likelyIntent: this.isVagueHelpPrompt(userPrompt)
        ? 'User wants help understanding the current screen and next steps.'
        : userPrompt,
      appName: '',
      viewType: 'unknown',
      appLooksLikeGame: false,
      confidenceScore: 45,
      confidence: 'low',
      missingKnowledge: false,
      needsClarification: true,
      clarificationQuestion: 'What exact outcome do you want from this screen?',
      searchQuery: '',
      keyUnknowns: ['precise user goal']
    };
  }

  private confidenceLabelFromScore(score: number): 'high' | 'medium' | 'low' {
    if (score >= 80) {
      return 'high';
    }
    if (score >= 55) {
      return 'medium';
    }
    return 'low';
  }

  private applyStage1ConfidencePostProcessing(stage1: Stage1Analysis): Stage1Analysis {
    let adjustedConfidence = Math.min(100, Math.max(0, stage1.confidenceScore));

    if ((stage1.observedEvidence || []).length < 2) {
      adjustedConfidence = Math.min(adjustedConfidence, 50);
    }

    if ((stage1.ocrText || '').trim().length < 40) {
      adjustedConfidence = Math.min(adjustedConfidence, 60);
    }

    if ((stage1.appName || '').trim().toLowerCase() === 'unknown') {
      adjustedConfidence = Math.min(adjustedConfidence, 40);
    }

    return {
      ...stage1,
      confidenceScore: adjustedConfidence,
      confidence: this.confidenceLabelFromScore(adjustedConfidence)
    };
  }

  private async callModelForContent(
    client: OpenAI,
    settings: AppSettings,
    textPrompt: string,
    imageBase64?: string,
    zoomImagesBase64?: string[],
    temperature = 0.1,
    abortController?: AbortController
  ): Promise<string> {
    if (this.isLocalEndpoint(settings.openaiBaseUrl)) {
      const chatContent: any[] = [
        {
          type: 'text',
          text: textPrompt
        }
      ];

      if (imageBase64) {
        const zoomImages = (zoomImagesBase64 || []).slice(0, 4);
        if (zoomImages.length > 0) {
          chatContent.push({
            type: 'text',
            text:
              'Image 1 is broad context. Following images are cursor-centered zoom levels from close to wide context. Use all to disambiguate.'
          });
        }

        chatContent.push({
          type: 'image_url',
          image_url: {
            url: `data:image/png;base64,${imageBase64}`
          }
        });

        for (const zoomImage of zoomImages) {
          chatContent.push({
            type: 'image_url',
            image_url: {
              url: `data:image/png;base64,${zoomImage}`
            }
          });
        }
      }

      const chatResponse = await client.chat.completions.create(
        {
          model: settings.model,
          temperature,
          messages: [
            {
              role: 'user',
              content: chatContent
            }
          ]
        } as any,
        {
          signal: abortController?.signal
        } as any
      );

      return this.extractTextFromChatCompletion(chatResponse);
    }

    const content: any[] = [
      {
        type: 'input_text',
        text: textPrompt
      }
    ];

    if (imageBase64) {
      const zoomImages = (zoomImagesBase64 || []).slice(0, 4);
      if (zoomImages.length > 0) {
        content.push({
          type: 'input_text',
          text:
            'Image 1 is broad context. Following images are cursor-centered zoom levels from close to wide context. Use all to disambiguate.'
        });
      }

      content.push({
        type: 'input_image',
        image_url: `data:image/png;base64,${imageBase64}`,
        detail: 'auto'
      });

      for (const zoomImage of zoomImages) {
        content.push({
          type: 'input_image',
          image_url: `data:image/png;base64,${zoomImage}`,
          detail: 'high'
        });
      }
    }

    const requestPayload: any = {
      model: settings.model,
      input: [
        {
          role: 'user',
          content
        }
      ],
      temperature
    };

    const response = await client.responses.create(requestPayload, {
      signal: abortController?.signal
    } as any);
    return this.extractTextFromResponse(response);
  }

  private sanitizeModelText(input: string): string {
    return input
      .replace(/<\/?s>/gi, ' ')
      .replace(/<\|endoftext\|>/gi, ' ')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/\t+/g, ' ')
      .replace(/[ \f\v]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  private isLikelyUnreadableText(text: string): boolean {
    if (!text || text.length < 4) {
      return true;
    }

    const alnumCount = (text.match(/[A-Za-z0-9]/g) || []).length;
    const ratio = alnumCount / text.length;
    const longWordCount = text.split(/\s+/).filter((token) => /[A-Za-z]{3,}/.test(token)).length;

    if (ratio < 0.3 && longWordCount === 0) {
      return true;
    }

    const symbolRunCount = (text.match(/[^A-Za-z0-9\s]{3,}/g) || []).length;
    if (symbolRunCount >= 2 && longWordCount === 0) {
      return true;
    }

    return false;
  }

  private extractTextFromResponse(response: any): string {
    const direct = this.sanitizeModelText(response?.output_text || '');
    if (!this.isLikelyUnreadableText(direct)) {
      return direct;
    }

    const fromBlocks = (response?.output || [])
      .flatMap((item: any) => item?.content || [])
      .map((block: any) => {
        if (typeof block?.text === 'string') {
          return block.text;
        }
        if (typeof block?.content === 'string') {
          return block.content;
        }
        return '';
      })
      .join('\n');

    const normalized = this.sanitizeModelText(fromBlocks);
    if (this.isLikelyUnreadableText(normalized)) {
      return '';
    }

    return normalized;
  }

  private extractTextFromChatCompletion(response: any): string {
    const first = response?.choices?.[0]?.message?.content;
    if (typeof first === 'string') {
      const normalized = this.sanitizeModelText(first);
      return this.isLikelyUnreadableText(normalized) ? '' : normalized;
    }

    if (Array.isArray(first)) {
      const merged = first
        .map((part: any) => {
          if (typeof part === 'string') {
            return part;
          }
          if (typeof part?.text === 'string') {
            return part.text;
          }
          return '';
        })
        .join('\n');
      const normalized = this.sanitizeModelText(merged);
      return this.isLikelyUnreadableText(normalized) ? '' : normalized;
    }

    return '';
  }

  private isAbortLikeError(error: unknown): boolean {
    if (!error) {
      return false;
    }

    const withName = error as { name?: string; message?: string };
    if (withName.name === 'AbortError') {
      return true;
    }

    const message = String(withName.message || error).toLowerCase();
    return message.includes('aborted') || message.includes('cancelled') || message.includes('canceled');
  }

  cancelActiveRequest(): boolean {
    if (!this.activeRequestAbortController || this.activeRequestAbortController.signal.aborted) {
      return false;
    }

    this.activeRequestAbortController.abort('cancelled-by-user');
    return true;
  }

  async askWithImage(input: AskWithImageInput): Promise<{
    text: string;
    needsClarification?: boolean;
    searchUsed?: boolean;
    searchSummary?: string;
  }> {
    const promptText = input.promptText?.trim();
    if (!promptText) {
      throw new Error('Prompt cannot be empty.');
    }

    const imageBase64 = input.imageBase64;
    const zoomImagesBase64 = this.normalizeZoomImages(input);
    const mouseZoomImageBase64 = input.cursorZoomImageBase64 || zoomImagesBase64[0];
    const ocrContext = imageBase64
      ? await this.buildOcrAndWindowContextBlock(imageBase64, mouseZoomImageBase64, input.metadata)
      : {
          contextBlock: '',
          ocrActive: '',
          ocrZoom: '',
          ocrActiveRawLength: 0,
          ocrZoomRawLength: 0,
          ocrActiveFiltered: false,
          ocrZoomFiltered: false,
          isLikelyGameProcess: false,
          processName: 'unknown',
          windowTitle: 'unknown',
          metadataSource: 'none'
        };
    const screenshotContextBlock = ocrContext.contextBlock;
    const settings = await this.readSettings();
    const storedApiKey = await this.getApiKeySecret();
    const apiKey = this.resolveApiKey(settings.openaiBaseUrl, undefined, storedApiKey);

    const client = new OpenAI({
      apiKey,
      baseURL: settings.openaiBaseUrl
    });

    let text = '';
    let stage1: Stage1Analysis | null = null;
    let externalSnippetsForQualityPass: string[] = [];
    let searchSummary = '';
    let searchUsed = false;
    let retrievalReason = settings.enableExternalLookup ? 'conditions-not-met' : 'disabled';
    let retrievalQuery = '';
    let retrievalSnippetCount = 0;
    let retrievalSnippets: string[] = [];
    const abortController = new AbortController();
    this.activeRequestAbortController = abortController;
    const timeoutHandle = setTimeout(() => {
      abortController.abort('timeout');
    }, OpenAIService.REQUEST_TIMEOUT_MS);

    try {
      if (!imageBase64) {
        text = await this.callModelForContent(
          client,
          settings,
          promptText,
          undefined,
          undefined,
          0.3,
          abortController
        );
      } else {
        const stage1Prompt = this.buildStage1Prompt(promptText, input.metadata);
        const stage1Raw = await this.callModelForContent(
          client,
          settings,
          stage1Prompt,
          imageBase64,
          zoomImagesBase64,
          0,
          abortController
        );
        stage1 = this.applyStage1ConfidencePostProcessing(
          this.tryParseStage1Analysis(stage1Raw) || this.fallbackStage1(promptText)
        );

        let externalSnippets: string[] = [];
        if (settings.enableExternalLookup) {
          const entityPrompt = this.buildEntityExtractionPrompt(stage1.ocrText, stage1.screenSummary);
          const entitiesRaw = await this.callModelForContent(
            client,
            settings,
            entityPrompt,
            undefined,
            undefined,
            0,
            abortController
          );
          const detectedEntities = this.tryParseEntities(entitiesRaw);

          const retrievalReasons: string[] = [];
          if (ocrContext.isLikelyGameProcess) {
            retrievalReasons.push('game-process');
          }
          if (stage1.confidenceScore < 70) {
            retrievalReasons.push('low-confidence');
          }
          if (stage1.viewType.toLowerCase() === 'fullscreen' && stage1.appLooksLikeGame) {
            retrievalReasons.push('fullscreen-game');
          }
          if (
            !ocrContext.processName ||
            ocrContext.processName === 'unknown'
          ) {
            if (stage1.viewType.toLowerCase() === 'fullscreen' && this.isLikelyGameFromStageSignals(stage1)) {
              retrievalReasons.push('fullscreen-game-heuristic');
            }
          }
          if (stage1.missingKnowledge) {
            retrievalReasons.push('missing-knowledge');
          }
          if (stage1.searchQuery?.trim()) {
            retrievalReasons.push('stage1-search-query');
          }

          const hasActiveWindowMetadata =
            Boolean(ocrContext.processName && ocrContext.processName !== 'unknown') ||
            Boolean(ocrContext.windowTitle && ocrContext.windowTitle !== 'unknown');

          if (this.shouldRunExternalLookup(promptText, stage1, ocrContext.isLikelyGameProcess, hasActiveWindowMetadata)) {
            retrievalReason = retrievalReasons.join('+') || 'triggered';
            retrievalQuery = this.buildExternalLookupQuery(stage1, detectedEntities);
            const retrievalResults = await this.retrievalService.search(retrievalQuery);
            externalSnippets = retrievalResults.map((item) => item.snippet).slice(0, 3);
            retrievalSnippets = externalSnippets;
            retrievalSnippetCount = externalSnippets.length;
            if (externalSnippets.length > 0) {
              searchUsed = true;
              searchSummary = externalSnippets.join(' | ');
            }
          } else {
            retrievalReason = retrievalReasons.length > 0 ? retrievalReasons.join('+') : 'conditions-not-met';
          }
        }

        const stage2Prompt = this.buildStage2Prompt(
          promptText,
          stage1,
          externalSnippets,
          screenshotContextBlock
        );
        externalSnippetsForQualityPass = externalSnippets;
        text = await this.callModelForContent(
          client,
          settings,
          stage2Prompt,
          imageBase64,
          zoomImagesBase64,
          0.1,
          abortController
        );

        if (this.shouldRunAnswerQualityPass(promptText, text, stage1, externalSnippetsForQualityPass)) {
          const qualityPrompt = this.buildAnswerQualityPassPrompt(
            promptText,
            text,
            stage1,
            externalSnippetsForQualityPass
          );
          const refined = await this.callModelForContent(
            client,
            settings,
            qualityPrompt,
            undefined,
            undefined,
            0,
            abortController
          );
          if (refined.trim().length >= 24) {
            text = refined;
          }
        }
      }
    } catch (error) {
      if (this.isAbortLikeError(error)) {
        if (abortController.signal.reason === 'timeout') {
          throw new Error(
            `Request timed out after ${Math.round(OpenAIService.REQUEST_TIMEOUT_MS / 1000)} seconds.`
          );
        }
        throw new Error('Request cancelled.');
      }
      throw error;
    } finally {
      clearTimeout(timeoutHandle);
      if (this.activeRequestAbortController === abortController) {
        this.activeRequestAbortController = null;
      }
    }

    if (text.length >= 4) {
      const retrievalSnippetDebugLines = retrievalSnippets.length > 0
        ? retrievalSnippets.map((snippet, index) => {
            const normalized = String(snippet || '').replace(/\s+/g, ' ').trim();
            const clipped = normalized.length > 240 ? `${normalized.slice(0, 240)}...` : normalized;
            return `- external-lookup-snippet-${index + 1}: ${clipped || '(empty)'}`;
          })
        : ['- external-lookup-snippet-1: (none)'];

      const verboseOcrText = settings.verboseOutput && imageBase64
        ? [
            'Debug dump:',
            `- active-window-process: ${ocrContext.processName || 'unknown'}`,
            `- active-window-title: ${ocrContext.windowTitle || 'unknown'}`,
            `- active-window-metadata-source: ${ocrContext.metadataSource}`,
            `- game-process-detected: ${ocrContext.isLikelyGameProcess ? 'yes' : 'no'}`,
            `- external-lookup-enabled: ${settings.enableExternalLookup ? 'yes' : 'no'}`,
            `- external-lookup-triggered: ${retrievalQuery ? 'yes' : 'no'}`,
            `- external-lookup-reason: ${retrievalReason}`,
            `- external-lookup-query: ${retrievalQuery || '(none)'}`,
            `- external-lookup-snippets: ${retrievalSnippetCount}`,
            ...retrievalSnippetDebugLines,
            `- active-window-ocr-raw-length: ${ocrContext.ocrActiveRawLength}`,
            `- active-window-ocr-filtered: ${ocrContext.ocrActiveFiltered ? 'yes' : 'no'}`,
            `- active window: ${ocrContext.ocrActive || '(filtered noisy or empty OCR)'}`,
            `- mouse-zoom-ocr-raw-length: ${ocrContext.ocrZoomRawLength}`,
            `- mouse-zoom-ocr-filtered: ${ocrContext.ocrZoomFiltered ? 'yes' : 'no'}`,
            `- mouse zoom: ${ocrContext.ocrZoom || '(filtered noisy or empty OCR)'}`
          ].join('\n')
        : '';

      const finalText = verboseOcrText ? `${verboseOcrText}\n\n${text}` : text;

      return {
        text: finalText,
        needsClarification: stage1?.needsClarification || false,
        searchUsed,
        searchSummary: searchSummary || undefined
      };
    }

    return {
      text:
        'The model returned unreadable output. Try a different model or rerun the capture with clearer text on screen.'
    };
  }

  async listAvailableModels(input?: ListModelsInput): Promise<string[]> {
    const settings = await this.readSettings();
    const storedApiKey = await this.getApiKeySecret();
    const baseURL = input?.openaiBaseUrl?.trim() || settings.openaiBaseUrl;
    const apiKey = this.resolveApiKey(baseURL, input?.apiKey, storedApiKey);

    try {
      const client = new OpenAI({
        apiKey,
        baseURL
      });

      const result = await client.models.list();
      return result.data.map((model) => model.id).filter(Boolean).sort((a, b) => a.localeCompare(b));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown model list error';
      throw new Error(`Could not load models from ${baseURL}. ${message}`);
    }
  }

  async testConnection(input: TestConnectionInput): Promise<TestConnectionResult> {
    const settings = await this.readSettings();
    const storedApiKey = await this.getApiKeySecret();

    const baseURL = input.openaiBaseUrl?.trim() || settings.openaiBaseUrl;
    let apiKey = '';
    try {
      apiKey = this.resolveApiKey(baseURL, input.apiKey, storedApiKey);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Missing API key';
      return { ok: false, message };
    }
    const model = input.model?.trim() || settings.model;

    try {
      const client = new OpenAI({
        apiKey,
        baseURL
      });

      const models = await client.models.list();
      const modelIds = models.data.map((item) => item.id);
      if (modelIds.includes(model)) {
        return {
          ok: true,
          message: `Connected. Model '${model}' is available.`
        };
      }

      return {
        ok: false,
        message: `Connected, but model '${model}' was not found on this endpoint.`
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown connection error';
      return { ok: false, message };
    }
  }
}
