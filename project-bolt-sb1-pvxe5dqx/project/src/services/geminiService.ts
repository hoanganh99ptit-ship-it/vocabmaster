import type {
  Language,
  Vocabulary,
  ClozeQuestion,
  CollocationItem,
  CompanionChestWord,
  SpeakingLesson,
  SpeakingFeedback,
  SpeakingPassage,
  PassageReadingFeedback,
} from '@/lib/types';
import type { GrammarEvaluation, DetectedError, NativeAlternative, ErrorType } from '@/lib/grammarCheck';
import {
  getCollocationsForWordFromCache,
  saveCollocationsForWordToCache,
  saveBatchCollocationsToCache,
  getExampleForWordFromCache,
} from '@/lib/storage';

// ============================================================================
// GEMINI SERVICE: Single Source of Truth for all Gemini API Interactions
// Target Model: Exclusively gemini-2.0-flash
// Authentication: Exclusively via x-goog-api-key header (NO Bearer, NO query params)
// Key Resolution: localStorage('vocabmaster_gemini_api_key') -> import.meta.env.VITE_GEMINI_API_KEY
// Request Batching: 15 items per prompt (CHUNK_SIZE = 15)
// ============================================================================

export const USER_KEY_STORAGE = 'vocabmaster_gemini_api_key';
export const TARGET_MODEL = 'gemini-flash-lite-latest';
export const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const CHUNK_SIZE = 25; // 25 items per prompt for optimal throughput, speed & quota efficiency

// Runtime preferred model (automatically switches to FALLBACK_MODEL if TARGET_MODEL returns 404/503)
let currentPreferredModel: string = TARGET_MODEL;

/**
 * Resolves API Key following strict priority:
 * 1. User-provided key in localStorage ('vocabmaster_gemini_api_key')
 * 2. Environment variable VITE_GEMINI_API_KEY
 */
export function resolveApiKey(): string {
  if (typeof localStorage !== 'undefined') {
    const userKey = localStorage.getItem(USER_KEY_STORAGE);
    if (userKey && userKey.trim()) {
      return userKey.trim();
    }
  }

  const envKey = import.meta.env.VITE_GEMINI_API_KEY;
  if (envKey && envKey.trim()) {
    return envKey.trim();
  }

  return '';
}

export function isValidGeminiKey(key: string): boolean {
  const trimmed = key.trim();
  return trimmed.startsWith('AQ.') || trimmed.startsWith('AIzaSy');
}

export function setGeminiApiKey(key: string): void {
  currentPreferredModel = TARGET_MODEL; // Reset preferred model on new key setup
  if (typeof localStorage !== 'undefined') {
    if (key.trim()) {
      localStorage.setItem(USER_KEY_STORAGE, key.trim());
    } else {
      localStorage.removeItem(USER_KEY_STORAGE);
    }
  }
}

export function clearGeminiApiKey(): void {
  currentPreferredModel = TARGET_MODEL;
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(USER_KEY_STORAGE);
  }
}

export function isGeminiConfigured(): boolean {
  return !!resolveApiKey();
}

interface GeminiApiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  error?: { message?: string; code?: number; status?: string };
}

/**
 * Robust JSON parser that handles:
 * - Markdown code fences: ```json ... ``` or ``` ... ```
 * - Preamble / trailing text from LLM
 * - Trailing commas in arrays or objects
 */
export function cleanAndParseJSON<T = unknown>(rawText: string): T {
  let cleaned = rawText.trim();

  // If text contains markdown code fences anywhere (e.g. ```json ... ```), extract inner content
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  } else {
    // Strip leading and trailing fences if not caught by non-greedy match
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }

  // 1. Direct parse attempt
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // 2. Try regex extraction of array [...]
    const arrayMatch = cleaned.match(/\[\s*\{[\s\S]*\}\s*\]/) || cleaned.match(/\[[\s\S]*\]/);
    if (arrayMatch) {
      try {
        const sanitized = arrayMatch[0].replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(sanitized) as T;
      } catch {
        // continue
      }
    }

    // 3. Try regex extraction of object {...}
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        const sanitized = objMatch[0].replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(sanitized) as T;
      } catch {
        // continue
      }
    }

    // 4. Try global trailing commas replacement on entire text
    try {
      const sanitized = cleaned.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(sanitized) as T;
    } catch {
      // continue
    }
  }

  throw new Error(`Không thể giải mã phản hồi JSON từ Gemini. Phản hồi: ${rawText.substring(0, 150)}...`);
}

interface EndpointCandidate {
  name: string;
  url: string;
}

export const ENDPOINT_CANDIDATES: EndpointCandidate[] = [
  {
    name: 'gemini-flash-lite-latest (v1beta)',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent',
  },
  {
    name: 'gemini-3.5-flash-lite (v1beta)',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
  },
  {
    name: 'gemini-3.5-flash (v1beta)',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent',
  },
  {
    name: 'gemini-3.8-flash (v1beta)',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
  },
  {
    name: 'gemini-3.7-flash (v1beta)',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.7-flash:generateContent',
  },
  {
    name: 'gemini-3.1-flash-lite (v1beta)',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
  },
  {
    name: 'gemma-4-26b-a4b-it (v1beta)',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemma-4-26b-a4b-it:generateContent',
  },
];

let preferredEndpointIndex = 0;

type GeminiCallResult =
  | { ok: true; text: string }
  | { ok: false; status: number; message: string; isFatalAuth: boolean; canFallback: boolean };

/**
 * Call a specific Gemini REST endpoint URL.
 * Headers: Strictly 'x-goog-api-key': apiKey. No query params, no Bearer token.
 */
async function callSingleEndpoint(
  endpoint: EndpointCandidate,
  prompt: string,
  apiKey: string,
  options?: {
    temperature?: number;
    responseMimeType?: string;
    signal?: AbortSignal;
    retries?: number;
  }
): Promise<GeminiCallResult> {
  const { temperature = 0.1, responseMimeType = 'application/json', retries = 1 } = options || {};

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      responseMimeType,
    },
  });

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (options?.signal?.aborted) {
      throw new Error('Đã hủy yêu cầu.');
    }

    if (attempt > 0) {
      const delayMs = attempt * 1200;
      console.warn(`[GeminiService] Thử lại lượt ${attempt} (${endpoint.name}) sau ${delayMs}ms...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45000);

    try {
      const res = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body,
        signal: options?.signal || controller.signal,
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        const errData = (await res.json().catch(() => null)) as GeminiApiResponse | null;
        const msg = errData?.error?.message || `HTTP ${res.status}`;
        console.error(`[GeminiService] ${endpoint.name} HTTP ${res.status}:`, msg);

        // 401/403: Invalid API key -> fatal auth error, do not retry
        if (res.status === 401 || res.status === 403) {
          return {
            ok: false,
            status: res.status,
            message: `Lỗi xác thực Gemini API (${res.status}): API Key không hợp lệ hoặc không có quyền truy cập.`,
            isFatalAuth: true,
            canFallback: false,
          };
        }

        // 404 (Model not found/unsupported on this endpoint version) or 503 (Overloaded)
        if (res.status === 404 || res.status === 503) {
          return {
            ok: false,
            status: res.status,
            message: msg,
            isFatalAuth: false,
            canFallback: true,
          };
        }

        // 429: Rate limit or daily quota exhausted for this model (e.g. preview 20 RPD cap)
        if (res.status === 429) {
          console.warn(`[GeminiService] ${endpoint.name} chạm giới hạn Quota/Rate Limit (429): ${msg}. Tự động fallback sang model khác...`);
          return {
            ok: false,
            status: 429,
            message: `Model ${endpoint.name} đã chạm giới hạn (429: ${msg})`,
            isFatalAuth: false,
            canFallback: true,
          };
        }

        return {
          ok: false,
          status: res.status,
          message: `Gemini API Error (${endpoint.name} ${res.status}): ${msg}`,
          isFatalAuth: false,
          canFallback: false,
        };
      }

      const data = (await res.json()) as GeminiApiResponse;
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        return {
          ok: false,
          status: 200,
          message: `Gemini (${endpoint.name}) trả về nội dung rỗng (empty candidate).`,
          isFatalAuth: false,
          canFallback: true,
        };
      }

      return { ok: true, text };
    } catch (err) {
      clearTimeout(timeoutId);
      if (err instanceof Error) {
        if (err.name === 'AbortError') {
          throw new Error('Yêu cầu tới Gemini API đã bị quá thời gian chờ (timeout 45s).');
        }
        if (err.message.includes('xác thực') || err.message.includes('401') || err.message.includes('403')) {
          throw err;
        }
      }
      if (attempt >= retries) {
        return {
          ok: false,
          status: 0,
          message: err instanceof Error ? err.message : String(err),
          isFatalAuth: false,
          canFallback: true,
        };
      }
    }
  }

  return {
    ok: false,
    status: 500,
    message: `Không thể kết nối tới endpoint ${endpoint.name} sau nhiều lần thử.`,
    isFatalAuth: false,
    canFallback: true,
  };
}

/**
 * Dynamically queries Google ModelService.ListModels to detect active models for this key.
 */
async function discoverWorkingModels(apiKey: string): Promise<EndpointCandidate[]> {
  const versions = ['v1', 'v1beta'];
  const discovered: EndpointCandidate[] = [];

  for (const ver of versions) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/${ver}/models`, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
        } | null;
        if (Array.isArray(data?.models)) {
          for (const m of data.models) {
            const hasGenContent =
              m.supportedGenerationMethods?.includes('generateContent') ||
              ((m as { supportedActions?: string[] }).supportedActions?.includes('generateContent') ?? false);
            if (m.name && hasGenContent) {
              const modelId = m.name.replace(/^models\//, '');
              discovered.push({
                name: `${modelId} (${ver} discovered)`,
                url: `https://generativelanguage.googleapis.com/${ver}/models/${modelId}:generateContent`,
              });
            }
          }
        }
      }
    } catch {
      // ignore discovery failures
    }
  }

  // Prioritize 3.8 and flash models
  return discovered.sort((a, b) => {
    const aScore = (a.name.includes('3.8') ? 3 : 0) + (a.name.includes('flash') ? 1 : 0);
    const bScore = (b.name.includes('3.8') ? 3 : 0) + (b.name.includes('flash') ? 1 : 0);
    return bScore - aScore;
  });
}

/**
 * Low-level REST caller for Gemini API.
 * Strict protocol: Only x-goog-api-key header. Never query param. Never Bearer auth.
 * Automatically tries next candidates (v1beta 2.0-flash -> v1 1.5-flash -> v1beta 1.5-flash -> discovery)
 * if any model returns 404 or 503.
 */
async function geminiGenerate(
  prompt: string,
  options?: {
    temperature?: number;
    responseMimeType?: string;
    signal?: AbortSignal;
    retries?: number;
  }
): Promise<string> {
  const apiKey = resolveApiKey();
  if (!apiKey) {
    throw new Error('Thiếu Gemini API key! Vui lòng cấu hình API key trong cài đặt hoặc file .env.');
  }

  // Re-order candidates to test preferredEndpointIndex first
  const candidates: EndpointCandidate[] = [
    ENDPOINT_CANDIDATES[preferredEndpointIndex] || ENDPOINT_CANDIDATES[0],
    ...ENDPOINT_CANDIDATES.filter((_, idx) => idx !== preferredEndpointIndex),
  ];

  let lastFailureMessage = '';

  for (let i = 0; i < candidates.length; i++) {
    const endpoint = candidates[i];
    console.log(`[GeminiService] Đang gọi endpoint: ${endpoint.name}...`);

    const result = await callSingleEndpoint(endpoint, prompt, apiKey, options);

    if (result.ok) {
      // Update preferred endpoint so future batch calls go straight here
      const originalIdx = ENDPOINT_CANDIDATES.findIndex((c) => c.url === endpoint.url);
      if (originalIdx >= 0) {
        preferredEndpointIndex = originalIdx;
      }
      return result.text;
    }

    if (result.isFatalAuth) {
      throw new Error(result.message);
    }

    lastFailureMessage = result.message;

    if (result.canFallback) {
      console.warn(
        `[GeminiService] ${endpoint.name} không khả dụng (HTTP ${result.status}). Tự động fallback sang candidate tiếp theo...`
      );
      continue;
    }

    throw new Error(result.message);
  }

  // Dynamic discovery if all predefined candidates returned 404/503
  console.warn('[GeminiService] Đang truy vấn ModelService.ListModels từ Google để tìm model khả dụng...');
  const discovered = await discoverWorkingModels(apiKey);

  for (const endpoint of discovered) {
    console.log(`[GeminiService] Thử model phát hiện tự động: ${endpoint.name}...`);
    const result = await callSingleEndpoint(endpoint, prompt, apiKey, options);
    if (result.ok) {
      console.log(`[GeminiService] Đã kết nối thành công với ${endpoint.name}!`);
      return result.text;
    }
    if (result.isFatalAuth) {
      throw new Error(result.message);
    }
    lastFailureMessage = result.message;
  }

  throw new Error(
    `Không có model Gemini nào phản hồi khả dụng. Lỗi chi tiết: ${lastFailureMessage || 'Google trả về 404 cho tất cả model'}. Vui lòng kiểm tra lại API Key tại https://aistudio.google.com/app/apikey.`
  );
}

// ============================================================================
// 1. SENTENCE PRACTICE EVALUATION (Enhanced Breakdown: Grammar, Naturalness, Alternatives)
// ============================================================================

export async function evaluateWithGemini(params: {
  sentence: string;
  targetWord: string;
  wordType: string;
  meaning: string;
  lang: Language;
}): Promise<GrammarEvaluation> {
  const { sentence, targetWord, wordType, meaning } = params;

  const prompt = `You are a senior English language examiner and pedagogical evaluator for a vocabulary learning app.
The user is practicing constructing a sentence using the target word "${targetWord}" (part of speech: ${wordType}, meaning: ${meaning}).

User Sentence: "${sentence}"

Perform a thorough evaluation and output a strict JSON object with this exact structure:
{
  "accuracyScore": number, // Overall composite score (0-100)
  "grammarScore": number, // Strict grammar accuracy score (0-100) based on syntax, tense, subject-verb agreement, articles, prepositions
  "naturalnessScore": number, // Native-speaker naturalness & collocation score (0-100)
  "isSpellingCorrect": boolean, // False if ANY spelling typo exists in the sentence
  "isGrammarCorrect": boolean, // False if grammar or structural rules are violated
  "isNatural": boolean, // True if fluent and idiomatically natural
  "detectedErrors": [
    {
      "type": "Spelling" | "Grammar" | "Structure" | "Collocation",
      "incorrectPart": "exact word/phrase in user sentence that is wrong",
      "correction": "corrected word/phrase",
      "explanationVi": "clear grammatical explanation in Vietnamese"
    }
  ],
  "betterAlternatives": [
    {
      "sentence": "A natural, native-level alternative sentence using '${targetWord}'",
      "translation": "Natural Vietnamese translation",
      "explanation": "Why this sentence is more effective, natural collocations or advanced grammar structure used"
    }
  ],
  "detailedAnalysisVi": "Comprehensive feedback in Vietnamese with sections for Điểm tốt (Strengths), Điểm cần cải thiện (Areas to improve), and Phối hợp từ (Collocations). Use bullet points (•).",
  "grammarRulesBreakdown": "Concise summary of key grammar rules practiced, in Vietnamese."
}

SCORING CRITERIA:
1. grammarScore:
   - 100: Flawless grammar and syntax.
   - 70-90: Minor preposition or article issues.
   - <70: Subject-verb agreement failure, wrong tense, missing main verb, or severe structure flaws.
2. naturalnessScore:
   - 90-100: Idiomatic, native-like collocations.
   - 70-89: Understandable and grammatically sound, but slightly clunky or textbook-like.
   - <70: Literal translation from Vietnamese or awkward word choice.
3. If ANY spelling mistake exists, cap accuracyScore below 50.
4. Provide at least 2 high-quality betterAlternatives using "${targetWord}".`;

  const text = await geminiGenerate(prompt, {
    temperature: 0.3,
    responseMimeType: 'application/json',
  });

  const parsed = cleanAndParseJSON<Record<string, unknown>>(text);

  const detectedErrorsRaw = (parsed.detectedErrors || []) as Array<{
    type?: string;
    incorrectPart?: string;
    correction?: string;
    explanationVi?: string;
  }>;

  const detectedErrors: DetectedError[] = detectedErrorsRaw.map((e) => ({
    type: (e.type as ErrorType) || 'Grammar',
    incorrectPart: e.incorrectPart || '',
    correction: e.correction || '',
    explanationVi: e.explanationVi || '',
  }));

  const betterAlternativesRaw = (parsed.betterAlternatives || parsed.nativeAlternatives || []) as Array<{
    sentence?: string;
    translation?: string;
    explanation?: string;
  }>;

  const betterAlternatives: NativeAlternative[] = betterAlternativesRaw
    .map((s) => ({
      sentence: s.sentence || '',
      translation: s.translation || '',
      explanation: s.explanation || '',
    }))
    .filter((s) => s.sentence.trim().length > 0);

  const accuracy = Math.max(0, Math.min(100, Number(parsed.accuracyScore) || 0));
  const grammarScore = Math.max(
    0,
    Math.min(
      100,
      Number(parsed.grammarScore) ||
        (detectedErrors.length === 0 ? 100 : Math.max(40, 100 - detectedErrors.length * 20))
    )
  );
  const naturalnessScore = Math.max(0, Math.min(100, Number(parsed.naturalnessScore) || (parsed.isNatural ? 90 : 70)));

  const firstAlt = betterAlternatives[0];
  const errors = detectedErrors.map((e) => ({
    message: e.incorrectPart ? `"${e.incorrectPart}" → "${e.correction}"` : e.correction,
    explanation: e.explanationVi,
  }));

  return {
    accuracy,
    grammarScore,
    naturalnessScore,
    isSpellingCorrect: (parsed.isSpellingCorrect as boolean) ?? detectedErrors.every((e) => e.type !== 'Spelling'),
    isGrammarCorrect: (parsed.isGrammarCorrect as boolean) ?? detectedErrors.length === 0,
    isNatural: (parsed.isNatural as boolean) ?? false,
    detectedErrors,
    detailedAnalysisVi: (parsed.detailedAnalysisVi as string) || '',
    nativeAlternatives: betterAlternatives,
    betterAlternatives,
    grammarRulesBreakdown: (parsed.grammarRulesBreakdown as string) || '',
    errors,
    feedback: (parsed.detailedAnalysisVi as string) || '',
    improved: firstAlt?.sentence || '',
    improvedTranslation: firstAlt?.translation || '',
    improvedSentences: betterAlternatives.map((s) => ({ en: s.sentence, vi: s.translation })),
    grammarStructure: (parsed.grammarRulesBreakdown as string) || '',
  };
}

// ============================================================================
// 2. AUTO-NORMALIZE VOCAB BATCH (Chunks of max 15)
// ============================================================================

export interface NormalizedVocabEntry {
  originalWord: string;
  word: string;
  meaning: string;
  partOfSpeech: string;
  ipa: string;
  wasAutoCorrected: boolean;
  correctionNote: string;
}

export async function autoNormalizeVocabBatch(
  entries: Array<{ word: string; meaning: string; type?: string }>
): Promise<NormalizedVocabEntry[]> {
  if (entries.length === 0) return [];

  const results: NormalizedVocabEntry[] = [];

  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    const chunk = entries.slice(i, i + CHUNK_SIZE);

    if (i > 0) {
      await new Promise((r) => setTimeout(r, 1200));
    }

    const entriesText = chunk
      .map(
        (e, idx) =>
          `${idx + 1}. English: "${e.word.trim().toLowerCase()}", Vietnamese: "${e.meaning.trim()}", Part of speech: "${(e.type || '').trim().toLowerCase()}"`
      )
      .join('\n');

    const prompt = `You are an automated dictionary cleaner. For each input entry below, silently correct English spelling typos, verify accurate Vietnamese translations, provide part of speech and accurate IPA phonetic transcription.

Input entries:
${entriesText}

Return a raw JSON array matching this exact schema:
[
  {
    "originalWord": "raw user input",
    "word": "Corrected English word in lowercase (e.g. 'protectt' -> 'protect', 'protecttt' -> 'protect')",
    "meaning": "Accurate, natural Vietnamese translation",
    "partOfSpeech": "n | v | adj | adv | phr",
    "ipa": "Standard IPA phonetic transcription (e.g. /prəˈtɛkt/)",
    "wasAutoCorrected": boolean,
    "correctionNote": "Short explanation in Vietnamese if corrected, empty string if correct"
  }
]

CRITICAL RULES:
- Return exactly ${chunk.length} items in the exact same order.
- Standardize all English words in lowercase trimmed form.
- If already correct, set wasAutoCorrected to false.`;

    try {
      const text = await geminiGenerate(prompt, {
        temperature: 0.1,
        responseMimeType: 'application/json',
      });

      const parsed = cleanAndParseJSON<NormalizedVocabEntry[]>(text);

      for (let j = 0; j < chunk.length; j++) {
        const item = parsed[j];
        if (!item) {
          results.push({
            originalWord: chunk[j].word,
            word: chunk[j].word.trim().toLowerCase(),
            meaning: chunk[j].meaning.trim(),
            partOfSpeech: (chunk[j].type || '').trim().toLowerCase(),
            ipa: '',
            wasAutoCorrected: false,
            correctionNote: '',
          });
        } else {
          results.push({
            originalWord: chunk[j].word,
            word: (item.word || chunk[j].word).trim().toLowerCase(),
            meaning: (item.meaning || chunk[j].meaning).trim(),
            partOfSpeech: (item.partOfSpeech || chunk[j].type || '').trim().toLowerCase(),
            ipa: item.ipa || '',
            wasAutoCorrected: Boolean(item.wasAutoCorrected),
            correctionNote: item.correctionNote || '',
          });
        }
      }
    } catch (chunkErr) {
      console.warn('[GeminiService] autoNormalizeVocabBatch chunk failed, falling back:', chunkErr);
      for (const entry of chunk) {
        results.push({
          originalWord: entry.word,
          word: entry.word.trim().toLowerCase(),
          meaning: entry.meaning.trim(),
          partOfSpeech: (entry.type || '').trim().toLowerCase(),
          ipa: '',
          wasAutoCorrected: false,
          correctionNote: '',
        });
      }
    }
  }

  return results;
}

// ============================================================================
// 3. BATCH AUDIT & SPELLCHECK (Chunks of 15, Strict Error Propagation, Heuristic Check)
// ============================================================================

export interface BatchAuditItem {
  vocabId: string;
  original: { word: string; meaning: string; type: string };
  corrected: { word: string; meaning: string; partOfSpeech: string; ipa: string };
  notes: string[];
}

export interface BatchAuditResult {
  items: BatchAuditItem[];
  totalScanned: number;
  totalErrors: number;
}

export interface BatchAuditProgress {
  scanned: number;
  total: number;
  errorsFound: number;
  currentChunk: number;
  totalChunks: number;
}

export async function batchAuditVocabWithGemini(
  vocabs: Array<{ id: string; word: string; meaning: string; type: string }>,
  onProgress?: (progress: BatchAuditProgress) => void,
  signal?: AbortSignal
): Promise<BatchAuditResult> {
  if (vocabs.length === 0) {
    return { items: [], totalScanned: 0, totalErrors: 0 };
  }

  const items: BatchAuditItem[] = [];
  let scanned = 0;
  const total = vocabs.length;
  const totalChunks = Math.ceil(total / CHUNK_SIZE);

  const chunks: Array<{ chunk: typeof vocabs; chunkIndex: number; startIndex: number }> = [];
  for (let i = 0; i < vocabs.length; i += CHUNK_SIZE) {
    chunks.push({
      chunk: vocabs.slice(i, i + CHUNK_SIZE),
      chunkIndex: Math.floor(i / CHUNK_SIZE) + 1,
      startIndex: i,
    });
  }

  const CONCURRENCY = 2;
  let nextChunkIdx = 0;

  async function worker() {
    while (nextChunkIdx < chunks.length) {
      if (signal?.aborted) {
        throw new Error('Đã hủy quá trình kiểm tra.');
      }

      const c = chunks[nextChunkIdx++];
      if (!c) break;

      const entriesText = c.chunk
        .map(
          (e, idx) =>
            `${idx + 1}. [id="${e.id}"] Word: "${e.word}", Meaning: "${e.meaning}", Type: "${e.type || ''}"`
        )
        .join('\n');

      const prompt = `You are a strict English lexicographer and dictionary spellchecker.
Analyze this list of English-Vietnamese vocabulary pairs. Identify any English spelling errors, typos, repeated characters, meaning mismatches, or invalid parts of speech.

Input entries:
${entriesText}

CRITICAL SPELLCHECK RULES:
1. Fix all spelling typos and repeated chars (e.g. "protecttt" -> "protect", "enviroment" -> "environment").
2. Verify Vietnamese translation matches the English word.
3. If entry is 100% correct in spelling, meaning, and part of speech, set hasIssue: false.
4. Return exactly ${c.chunk.length} entries in the same order in JSON format:
[
  {
    "id": "the exact id from input",
    "originalWord": "the original English word",
    "correctedWord": "corrected English spelling in lowercase (e.g. 'protect')",
    "correctedMeaning": "accurate Vietnamese meaning",
    "partOfSpeech": "n | v | adj | adv | phr",
    "hasIssue": boolean,
    "notes": ["Clear Vietnamese explanation of what was corrected"]
  }
]`;

      let text: string;
      try {
        text = await geminiGenerate(prompt, {
          temperature: 0.1,
          responseMimeType: 'application/json',
          signal,
        });
      } catch (apiErr) {
        const msg = apiErr instanceof Error ? apiErr.message : String(apiErr);
        throw new Error(`Lỗi kết nối Gemini ở từ ${c.startIndex + 1} - ${c.startIndex + c.chunk.length} / ${total}: ${msg}`);
      }

      let parsed: Array<{
        id: string;
        originalWord: string;
        correctedWord: string;
        correctedMeaning: string;
        partOfSpeech: string;
        hasIssue: boolean;
        notes?: string[];
      }>;

      try {
        parsed = cleanAndParseJSON<typeof parsed>(text);
      } catch (parseErr) {
        const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
        throw new Error(`Lỗi phân tích JSON ở từ ${c.startIndex + 1} - ${c.startIndex + c.chunk.length}: ${msg}`);
      }

      for (let j = 0; j < c.chunk.length; j++) {
        const orig = c.chunk[j];
        const item = parsed.find((p) => p.id === orig.id) || parsed[j];
        if (!item) continue;

        let correctedWord = (item.correctedWord || orig.word).trim().toLowerCase();
        const correctedMeaning = (item.correctedMeaning || orig.meaning).trim();
        const correctedType = (item.partOfSpeech || orig.type || '').trim().toLowerCase();

        // Heuristic fallback: detect 3+ identical consecutive characters (e.g., "protecttt" -> "protect")
        const hasObviousRepetition = /(.)\1{2,}/i.test(orig.word);
        if (hasObviousRepetition && correctedWord === orig.word.trim().toLowerCase()) {
          correctedWord = orig.word.trim().toLowerCase().replace(/(.)\1{2,}/g, '$1');
        }

        const wordChanged = correctedWord !== orig.word.trim().toLowerCase();
        const meaningChanged = correctedMeaning !== orig.meaning.trim();
        const typeChanged = correctedType !== (orig.type || '').trim().toLowerCase();

        if (item.hasIssue || wordChanged || meaningChanged || typeChanged || hasObviousRepetition) {
          items.push({
            vocabId: orig.id,
            original: { word: orig.word, meaning: orig.meaning, type: orig.type },
            corrected: {
              word: correctedWord,
              meaning: correctedMeaning,
              partOfSpeech: correctedType,
              ipa: '',
            },
            notes:
              item.notes && item.notes.length > 0
                ? item.notes
                : [wordChanged || hasObviousRepetition ? `Sửa chính tả: "${orig.word}" → "${correctedWord}"` : 'Chuẩn hóa định dạng'],
          });
        }
      }

      scanned += c.chunk.length;
      onProgress?.({
        scanned: Math.min(total, scanned),
        total,
        errorsFound: items.length,
        currentChunk: Math.min(totalChunks, Math.ceil(scanned / CHUNK_SIZE)),
        totalChunks,
      });

      // Small delay between calls from the same worker
      if (nextChunkIdx < chunks.length) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, () => worker());
  await Promise.all(workers);

  return {
    items,
    totalScanned: scanned,
    totalErrors: items.length,
  };
}

// ============================================================================
// 4. NORMALIZE SELECTED VOCAB (Chunks of 15, Strict Error Propagation)
// ============================================================================

export interface SelectedNormalizationResult {
  id: string;
  originalWord: string;
  correctedWord: string;
  correctedMeaning: string;
  partOfSpeech: string;
  wasChanged: boolean;
  isDuplicateOf?: string;
}

export async function normalizeSelectedVocabs(
  vocabs: Array<{ id: string; word: string; meaning: string; type: string }>,
  onProgress?: (progress: BatchAuditProgress) => void,
  signal?: AbortSignal
): Promise<SelectedNormalizationResult[]> {
  if (vocabs.length === 0) return [];

  const results: SelectedNormalizationResult[] = [];
  let scanned = 0;
  const total = vocabs.length;
  const totalChunks = Math.ceil(total / CHUNK_SIZE);

  const chunks: Array<{ chunk: typeof vocabs; chunkIndex: number; startIndex: number }> = [];
  for (let i = 0; i < vocabs.length; i += CHUNK_SIZE) {
    chunks.push({
      chunk: vocabs.slice(i, i + CHUNK_SIZE),
      chunkIndex: Math.floor(i / CHUNK_SIZE) + 1,
      startIndex: i,
    });
  }

  const CONCURRENCY = 2;
  let nextChunkIdx = 0;

  async function worker() {
    while (nextChunkIdx < chunks.length) {
      if (signal?.aborted) {
        throw new Error('Đã hủy quá trình kiểm tra.');
      }

      const c = chunks[nextChunkIdx++];
      if (!c) break;

      const entriesText = c.chunk
        .map(
          (e, idx) =>
            `${idx + 1}. [id="${e.id}"] Word: "${e.word}", Meaning: "${e.meaning}", POS: "${e.type || ''}"`
        )
        .join('\n');

      const prompt = `You are a strict English lexicographer and dictionary spellchecker.
Review these English-Vietnamese vocabulary pairs. Identify any spelling typos, repetitive letters (e.g., 'protecttt' -> 'protect'), incorrect translations, or wrong parts of speech.

Input:
${entriesText}

Return raw JSON array:
[
  {
    "id": "id from input",
    "originalWord": "original word",
    "correctedWord": "corrected English word in lowercase (e.g. 'protect')",
    "correctedMeaning": "accurate Vietnamese meaning",
    "partOfSpeech": "n | v | adj | adv | phr",
    "hasIssue": boolean
  }
]

RULES:
- Return exactly ${c.chunk.length} entries in order.
- Lowercase and trim all words.`;

      let text: string;
      try {
        text = await geminiGenerate(prompt, {
          temperature: 0.1,
          responseMimeType: 'application/json',
          signal,
        });
      } catch (apiErr) {
        const msg = apiErr instanceof Error ? apiErr.message : String(apiErr);
        throw new Error(`Lỗi kết nối Gemini ở từ ${c.startIndex + 1} - ${c.startIndex + c.chunk.length} / ${total}: ${msg}`);
      }

      let parsed: Array<{
        id: string;
        originalWord: string;
        correctedWord: string;
        correctedMeaning: string;
        partOfSpeech: string;
        hasIssue: boolean;
      }>;

      try {
        parsed = cleanAndParseJSON<typeof parsed>(text);
      } catch (parseErr) {
        const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
        throw new Error(`Lỗi phân tích JSON ở từ ${c.startIndex + 1} - ${c.startIndex + c.chunk.length}: ${msg}`);
      }

      for (let j = 0; j < c.chunk.length; j++) {
        const vocab = c.chunk[j];
        const item = parsed.find((p) => p.id === vocab.id) || parsed[j];

        if (!item) {
          results.push({
            id: vocab.id,
            originalWord: vocab.word,
            correctedWord: vocab.word.trim().toLowerCase(),
            correctedMeaning: vocab.meaning.trim(),
            partOfSpeech: (vocab.type || '').trim().toLowerCase(),
            wasChanged: false,
          });
          continue;
        }

        let correctedWord = (item.correctedWord || vocab.word).trim().toLowerCase();
        const correctedMeaning = (item.correctedMeaning || vocab.meaning).trim();
        const correctedType = (item.partOfSpeech || vocab.type || '').trim().toLowerCase();

        // Heuristic check: triple repeated characters like "protecttt"
        const hasObviousRepetition = /(.)\1{2,}/i.test(vocab.word);
        if (hasObviousRepetition && correctedWord === vocab.word.trim().toLowerCase()) {
          correctedWord = vocab.word.trim().toLowerCase().replace(/(.)\1{2,}/g, '$1');
        }

        const wasChanged =
          item.hasIssue ??
          (correctedWord !== vocab.word.trim().toLowerCase() ||
            correctedMeaning !== vocab.meaning.trim() ||
            hasObviousRepetition);

        results.push({
          id: vocab.id,
          originalWord: vocab.word,
          correctedWord,
          correctedMeaning,
          partOfSpeech: correctedType,
          wasChanged,
        });
      }

      scanned += c.chunk.length;
      onProgress?.({
        scanned: Math.min(total, scanned),
        total,
        errorsFound: results.filter((r) => r.wasChanged).length,
        currentChunk: Math.min(totalChunks, Math.ceil(scanned / CHUNK_SIZE)),
        totalChunks,
      });

      if (nextChunkIdx < chunks.length) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, () => worker());
  await Promise.all(workers);

  // Mark cross-chunk duplicates
  const seenMap = new Map<string, string>();
  for (const r of results) {
    const existingId = seenMap.get(r.correctedWord);
    if (existingId && existingId !== r.id) {
      r.isDuplicateOf = existingId;
    } else {
      seenMap.set(r.correctedWord, r.id);
    }
  }

  return results;
}

// ============================================================================
// 5. CONTEXTUAL CLOZE TEST GENERATION (Active Recall)
// ============================================================================

/**
 * Generates contextual cloze test questions for a batch of vocabularies using Gemini AI.
 * Falls back gracefully to intelligent templates if AI generation fails or offline.
 */
export async function generateClozeQuestions(
  targetVocabs: Vocabulary[],
  allVocabs: Vocabulary[] = []
): Promise<ClozeQuestion[]> {
  if (targetVocabs.length === 0) return [];

  // Candidate companion words from the user's chest (excluding current targets)
  const candidateChestVocabs = allVocabs.filter(
    (v) => !targetVocabs.some((tv) => tv.id === v.id || tv.word.toLowerCase() === v.word.toLowerCase())
  );

  // Helper to detect and extract companion chest words appearing in a sentence
  const detectCompanionWords = (
    sentence: string,
    targetWord: string,
    candidates: Vocabulary[],
    suggestedWords?: string[]
  ): CompanionChestWord[] => {
    const result: CompanionChestWord[] = [];
    const seen = new Set<string>();
    const targetLower = targetWord.toLowerCase().trim();

    // 1. Check explicitly suggested words from AI
    if (Array.isArray(suggestedWords)) {
      for (const sw of suggestedWords) {
        const swClean = (sw || '').trim().toLowerCase();
        if (!swClean || swClean === targetLower || seen.has(swClean)) continue;
        const matched = candidates.find((c) => c.word.toLowerCase().trim() === swClean);
        if (matched) {
          seen.add(swClean);
          result.push({
            word: matched.word,
            meaning: matched.meaning,
            category: matched.category,
            type: matched.type,
          });
        }
      }
    }

    // 2. Scan sentence for whole-word matches against chest candidates
    for (const cand of candidates) {
      const candWord = cand.word.trim();
      const candLower = candWord.toLowerCase();
      // Skip very short words (<= 2 chars) to prevent false positives
      if (candLower.length <= 2 || candLower === targetLower || seen.has(candLower)) continue;

      const escaped = candWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\b${escaped}\\b`, 'i');
      if (regex.test(sentence)) {
        seen.add(candLower);
        result.push({
          word: cand.word,
          meaning: cand.meaning,
          category: cand.category,
          type: cand.type,
        });
      }
      if (result.length >= 3) break; // Keep up to 3 companion words per sentence for focused review
    }

    return result;
  };

  // Helper to get 3 distractors, prioritizing words from the user's chest
  const getRandomDistractors = (targetWord: string, targetVocab?: Vocabulary): string[] => {
    const targetLower = targetWord.toLowerCase().trim();
    const targetType = (targetVocab?.type || '').toLowerCase();
    const targetCat = (targetVocab?.category || '').toLowerCase();

    // 1. Prioritize words in the same category or of similar part of speech from user's chest
    const chestSameTypeOrCat = allVocabs.filter((v) => {
      const w = v.word.trim().toLowerCase();
      if (!w || w === targetLower) return false;
      const vt = (v.type || '').toLowerCase();
      const vc = (v.category || '').toLowerCase();
      return (
        (targetType && vt && (vt.includes(targetType) || targetType.includes(vt))) ||
        (targetCat && vc && vc === targetCat)
      );
    });

    // 2. Other words in the user's chest
    const otherChest = allVocabs.filter((v) => {
      const w = v.word.trim().toLowerCase();
      return w && w !== targetLower && !chestSameTypeOrCat.some((c) => c.id === v.id);
    });

    const shuffledSame = [...chestSameTypeOrCat].sort(() => Math.random() - 0.5);
    const shuffledOther = [...otherChest].sort(() => Math.random() - 0.5);

    const result: string[] = [];
    for (const item of [...shuffledSame, ...shuffledOther]) {
      const w = item.word.trim();
      if (!result.map((r) => r.toLowerCase()).includes(w.toLowerCase())) {
        result.push(w);
      }
      if (result.length >= 3) break;
    }

    const backupPool = [
      'protect', 'reduce', 'maintain', 'explore', 'create', 'improve',
      'decision', 'challenge', 'environment', 'solution', 'resource',
      'essential', 'natural', 'complex', 'significant', 'practical',
      'acquire', 'sustain', 'distribute', 'conclude', 'establish'
    ].filter((w) => w !== targetLower);

    while (result.length < 3) {
      const backupWord = backupPool[Math.floor(Math.random() * backupPool.length)];
      if (!result.includes(backupWord) && backupWord !== targetLower) {
        result.push(backupWord);
      }
    }
    return result.slice(0, 3);
  };

  // High-fidelity contextual fallback that embeds target word and chest companion words
  const fallbackQuestions = (vocabList: Vocabulary[]): ClozeQuestion[] => {
    return vocabList.map((v, i) => {
      const distractors = getRandomDistractors(v.word, v);
      const options = [v.word, ...distractors].sort(() => Math.random() - 0.5);
      const correctIndex = options.indexOf(v.word);
      const firstLetter = v.word.charAt(0).toUpperCase();

      // Pick a companion word from chest if available
      const companion = candidateChestVocabs.length > 0
        ? candidateChestVocabs[i % candidateChestVocabs.length]
        : null;

      const companionList: CompanionChestWord[] = companion
        ? [{ word: companion.word, meaning: companion.meaning, category: companion.category, type: companion.type }]
        : [];

      // Check if word has a cached authentic example sentence
      const cached = getExampleForWordFromCache(v.word);
      const escapedWord = v.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wordRegex = new RegExp(`\\b${escapedWord}\\b`, 'i');

      if (cached?.sentence && wordRegex.test(cached.sentence)) {
        const sentenceWithBlank = cached.sentence.replace(wordRegex, '______');
        const detected = detectCompanionWords(cached.sentence, v.word, candidateChestVocabs);
        return {
          vocab: v,
          sentenceWithBlank,
          fullSentence: cached.sentence,
          translation: cached.translation || `Câu ví dụ thực tế cho từ "${v.word}" (${v.meaning})`,
          hint: `Bắt đầu bằng: ${firstLetter}... | Nghĩa: ${v.meaning}`,
          options,
          correctIndex,
          companionChestWords: detected.length > 0 ? detected : companionList,
        };
      }

      // Varied contextual fallback templates by part of speech (never repeat the same sentence)
      const t = (v.type || '').toLowerCase();
      const buildTemplate = (enBefore: string, enAfter: string, viBefore: string, viAfter: string) => ({
        sentenceWithBlank: `${enBefore}______${enAfter}`,
        fullSentence: `${enBefore}${v.word}${enAfter}`,
        translation: `${viBefore}${v.meaning}${viAfter}`,
      });

      const verbTemplates = [
        buildTemplate('The project team collaborated closely to ', ' the main bottleneck before the deadline.', 'Nhóm dự án đã phối hợp chặt chẽ để ', ' nút thắt chính trước hạn chót.'),
        buildTemplate('To stay competitive in a fast-changing market, companies must ', ' their core processes regularly.', 'Để duy trì sức cạnh tranh trong thị trường biến động, các công ty phải thường xuyên ', ' quy trình cốt lõi.'),
        buildTemplate('After reviewing the feedback, she decided to ', ' her approach for the next presentation.', 'Sau khi xem xét góp ý, cô ấy quyết định ', ' cách tiếp cận cho buổi thuyết trình tới.'),
        buildTemplate('Good mentors always encourage students to ', ' new ideas instead of fearing mistakes.', 'Người hướng dẫn giỏi luôn khuyến khích học viên ', ' những ý tưởng mới thay vì sợ sai.'),
        buildTemplate('Without clear communication, small misunderstandings can quickly ', ' the entire workflow.', 'Nếu thiếu giao tiếp rõ ràng, những hiểu lầm nhỏ có thể nhanh chóng ', ' toàn bộ quy trình làm việc.'),
      ];

      const adjTemplates = [
        buildTemplate('Her ', ' perspective helped the group see a solution nobody else had noticed.', 'Góc nhìn ', ' của cô ấy đã giúp cả nhóm nhìn ra giải pháp mà chưa ai để ý.'),
        buildTemplate('We need a more ', ' plan if we want to finish this phase on schedule.', 'Chúng ta cần một kế hoạch ', ' hơn nếu muốn hoàn thành giai đoạn này đúng tiến độ.'),
        buildTemplate('Even in a ', ' environment, staying calm allows you to make better decisions.', 'Ngay cả trong một môi trường ', ', việc giữ bình tĩnh giúp bạn đưa ra quyết định sáng suốt hơn.'),
        buildTemplate('The speaker gave a ', ' explanation that made the complex topic easy to follow.', 'Diễn giả đã đưa ra lời giải thích ', ' giúp chủ đề phức tạp trở nên dễ hiểu.'),
        buildTemplate('Taking a ', ' break between study sessions often improves long-term retention.', 'Việc nghỉ ngơi một cách ', ' giữa các buổi học thường giúp ghi nhớ lâu hơn.'),
      ];

      const advTemplates = [
        buildTemplate('The analyst reviewed every figure ', ' before submitting the final report.', 'Nhà phân tích đã rà soát từng con số một cách ', ' trước khi nộp báo cáo cuối cùng.'),
        buildTemplate('Technology is evolving ', ', so continuous learning has become essential.', 'Công nghệ đang phát triển ', ', vì vậy việc học hỏi liên tục trở nên thiết yếu.'),
        buildTemplate('She handled the unexpected client request ', ' and earned praise from her manager.', 'Cô ấy đã xử lý yêu cầu bất ngờ của khách hàng một cách ', ' và nhận được lời khen từ quản lý.'),
        buildTemplate('If you practice ', ' for twenty minutes a day, your fluency will improve noticeably.', 'Nếu bạn luyện tập một cách ', ' 20 phút mỗi ngày, độ trôi chảy sẽ cải thiện rõ rệt.'),
      ];

      const phraseTemplates = [
        buildTemplate('In today’s discussion, the team focused on how to ', ' during the upcoming quarter.', 'Trong buổi thảo luận hôm nay, cả nhóm tập trung vào cách ', ' trong quý tới.'),
        buildTemplate('Many learners find it helpful to ', ' when they want to make real progress.', 'Nhiều người học thấy việc ', ' rất hữu ích khi muốn tạo ra tiến bộ thực sự.'),
        buildTemplate('Before making a major commitment, it is wise to ', ' and weigh the pros and cons.', 'Trước khi đưa ra cam kết lớn, bạn nên ', ' và cân nhắc kỹ mặt lợi hại.'),
        buildTemplate('At the workshop, the coach demonstrated practical ways to ', ' in everyday situations.', 'Tại buổi workshop, huấn luyện viên đã minh họa các cách thực tế để ', ' trong tình huống hằng ngày.'),
        buildTemplate('Consistent habits make it much easier to ', ' over the long run.', 'Thói quen đều đặn giúp việc ', ' trở nên dễ dàng hơn nhiều về lâu dài.'),
      ];

      const nounTemplates = [
        buildTemplate('Developing a reliable ', ' takes patience, feedback, and daily practice.', 'Việc xây dựng một ', ' đáng tin cậy đòi hỏi sự kiên nhẫn, phản hồi và luyện tập hằng ngày.'),
        buildTemplate('During the meeting, everyone agreed that ', ' should be our top priority this month.', 'Trong cuộc họp, mọi người đều đồng ý rằng ', ' nên là ưu tiên hàng đầu trong tháng này.'),
        buildTemplate('A deeper understanding of ', ' can open up new opportunities in your career.', 'Hiểu sâu hơn về ', ' có thể mở ra nhiều cơ hội mới trong sự nghiệp của bạn.'),
        buildTemplate('The article highlighted the growing impact of ', ' on modern daily life.', 'Bài báo đã nhấn mạnh tác động ngày càng tăng của ', ' đối với đời sống hiện đại.'),
        buildTemplate('Without proper ', ', even a great idea is difficult to put into action.', 'Nếu thiếu ', ' phù hợp, ngay cả một ý tưởng tuyệt vời cũng khó triển khai thành hành động.'),
      ];

      const pool =
        t.includes('phr') || v.word.trim().includes(' ')
          ? phraseTemplates
          : t.includes('verb') || t.includes('động')
          ? verbTemplates
          : t.includes('adj') || t.includes('tính')
          ? adjTemplates
          : t.includes('adv') || t.includes('trạng')
          ? advTemplates
          : nounTemplates;

      const chosen = pool[i % pool.length];
      const sentenceWithBlank = chosen.sentenceWithBlank;
      const fullSentence = chosen.fullSentence;
      const translation = chosen.translation;
      const compText = '';

      return {
        vocab: v,
        sentenceWithBlank,
        fullSentence,
        translation,
        hint: `Bắt đầu bằng: ${firstLetter}... | Nghĩa: ${v.meaning}${compText}`,
        options,
        correctIndex,
        companionChestWords: [],
      };
    });
  };

  // If Gemini is not configured, directly return fallback
  if (!isGeminiConfigured()) {
    return fallbackQuestions(targetVocabs);
  }

  // Batch targetVocabs in chunks of 10 and run sequentially to avoid 429 burst rate-limits
  const BATCH_SIZE = 10;
  const batches: Vocabulary[][] = [];
  for (let i = 0; i < targetVocabs.length; i += BATCH_SIZE) {
    batches.push(targetVocabs.slice(i, i + BATCH_SIZE));
  }

  try {
    const batchResults: ClozeQuestion[][] = [];
    for (const batch of batches) {
      try {
          const itemsText = batch
            .map(
              (v, idx) =>
                `${idx + 1}. id="${v.id}" Word: "${v.word}", Type: "${v.type || 'word'}", Meaning: "${v.meaning}", Category: "${v.category || 'General'}"`
            )
            .join('\n');

          // Select up to 15 diverse companion words from the user's chest to offer Gemini
          const batchExcluded = new Set(batch.map((b) => b.word.toLowerCase().trim()));
          const chestPool = allVocabs.filter(
            (v) => !batchExcluded.has(v.word.toLowerCase().trim())
          );
          const shuffledChest = [...chestPool].sort(() => Math.random() - 0.5);
          const companionSample = shuffledChest.slice(0, 15);
          const companionSampleText =
            companionSample.length > 0
              ? companionSample.map((c) => `"${c.word}" (${c.meaning})`).join(', ')
              : 'None available';

          const prompt = `You are an expert English language examiner creating Contextual Cloze Deletion Test (đục lỗ ngữ cảnh) questions for English learners.

For each vocabulary entry below, create a natural, realistic English sentence that uses the word in a clear, meaningful, real-life context (workplace, academics, daily life, social interactions).
Replace the target word in the sentence with "______" (6 underscores).

SPECIAL PEDAGOGICAL FEATURE - REINFORCE USER'S PERSONAL VOCABULARY CHEST:
The user has a personal vocabulary chest with the following words they are actively learning:
[ ${companionSampleText} ]

INSTRUCTION FOR VOCABULARY REINFORCEMENT:
Whenever natural, fluent, and grammatically appropriate, WEAVE 1 OR 2 of these chest vocabulary words into each sentence context (outside the blank).
This allows the learner to encounter and review multiple words from their chest simultaneously in an authentic situation!
If a companion chest word is used, list it in the "companionChestWords" field. (Do not force words if they sound unnatural).

CRITICAL PEDAGOGICAL RULES:
- The sentence MUST be a real, meaningful English scenario (dialogue, action, narration) with SPECIFIC, DECISIVE CONTEXT CLUES (such as contrast, cause-and-effect, concrete details, or a specific collocation) so that ONLY the target word makes logical and semantic sense in the blank.
- NEVER write vague or generic sentences (e.g., NEVER write "She has a ______ attitude" or "It was a ______ decision") where multiple words could plausibly fit.
- NEVER write meta-sentences defining the word (e.g. NEVER write "The word ______ means..." or "Learning ______ is helpful"). The word must be an organic part of the sentence itself.
- In "fullSentence", include the target word in the exact form provided.
- In "sentenceWithBlank", replace ONLY the target word with "______" (6 underscores). Keep punctuation intact.
- CRITICAL: There must be EXACTLY ONE blank in the entire sentence (for the target word ONLY). DO NOT blank out companion chest words or any other words! Companion chest words MUST be written out fully in both "fullSentence" and "sentenceWithBlank" so the learner reads them in context!
- In "companionChestWords", output an array of string words from the user's chest that appear in the sentence (excluding the target word).
- MANDATORY REQUIREMENT: Provide a full, natural Vietnamese translation of the entire fullSentence in "translation". NEVER leave "translation" empty or omitted.
- Provide a helpful contextual hint in Vietnamese (describing the context clue or situational meaning).
- DISTRACTOR QUALITY (CRITICAL - NO AMBIGUOUS ANSWERS):
  * Provide exactly 3 different English words (distractors) of the SAME part of speech as the target word.
  * Each distractor MUST be grammatically valid in the blank's position, BUT MUST be SEMANTICALLY WRONG, CONTRADICTORY, or LOGICALLY IMPOSSIBLE given the sentence's context clues (e.g., antonyms, opposite actions, or unrelated concepts that clearly clash with the sentence meaning).
  * NEVER use synonyms, near-synonyms, or words that could also make reasonable sense in the blank.
  * SELF-CHECK BEFORE OUTPUT: Mentally plug each of the 3 distractors into "sentenceWithBlank". If ANY distractor also makes the sentence natural and logically valid, you MUST either strengthen the sentence's context clues or replace that distractor with a clearly incompatible word.
- Return exactly ${batch.length} items in the same order as input.

Target Vocabulary list:
${itemsText}

Return strictly a JSON array matching this schema:
[
  {
    "id": "the entry id from input",
    "word": "resilient",
    "sentenceWithBlank": "Despite facing numerous setbacks, the community proved to be remarkably ______ and rebuilt their homes quickly.",
    "fullSentence": "Despite facing numerous setbacks, the community proved to be remarkably resilient and rebuilt their homes quickly.",
    "translation": "Dù phải đối mặt với nhiều thất bại, cộng đồng đã tỏ ra vô cùng kiên cường và nhanh chóng xây dựng lại nhà cửa.",
    "hint": "Khả năng phục hồi nhanh chóng sau khó khăn hoặc tổn thất",
    "companionChestWords": ["setbacks"],
    "distractors": ["fragile", "vulnerable", "hesitant"]
  }
]`;

          const text = await geminiGenerate(prompt, {
            temperature: 0.25,
            responseMimeType: 'application/json',
          });

          const parsed = cleanAndParseJSON<Array<{
            id: string;
            word?: string;
            sentenceWithBlank: string;
            fullSentence: string;
            translation: string;
            hint: string;
            companionChestWords?: string[];
            distractors?: string[];
          }>>(text);

          if (!Array.isArray(parsed) || parsed.length === 0) {
            batchResults.push(fallbackQuestions(batch));
            continue;
          }

          batchResults.push(batch.map((vocab, idx) => {
            const generated =
              parsed.find((p) => p.id === vocab.id) ||
              parsed.find((p) => String(p.id).trim() === String(idx + 1)) ||
              parsed.find(
                (p) =>
                  String((p as any).word || '').toLowerCase().trim() ===
                  vocab.word.toLowerCase().trim()
              ) ||
              parsed[idx];

            if (!generated || !generated.sentenceWithBlank || !generated.fullSentence) {
              return fallbackQuestions([vocab])[0];
            }

            let fullSentence = (generated.fullSentence || '').trim();
            let sentenceWithBlank = (generated.sentenceWithBlank || '').trim();

            const escapedWord = vocab.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const wordRegex = new RegExp(`\\b${escapedWord}\\b`, 'i');

            // 1. Ensure fullSentence has no blanks and contains the target word
            if (fullSentence.includes('______') || /_{2,}/.test(fullSentence)) {
              fullSentence = fullSentence.replace(/(?:_{2,}|\[blank\]|<blank>)/g, vocab.word);
            }

            // 2. Derive sentenceWithBlank directly from fullSentence by replacing ONLY the target word
            // This guarantees companion chest words and other context words are NEVER blanked out!
            if (wordRegex.test(fullSentence)) {
              sentenceWithBlank = fullSentence.replace(wordRegex, '______');
            } else {
              // Fallback normalization
              const blankRegex = /(?:_{3,}|\[blank\]|<blank>|\(\.{3,}\)|\.{3,})/i;
              if (blankRegex.test(sentenceWithBlank)) {
                const match = sentenceWithBlank.match(blankRegex);
                if (match && match.index !== undefined) {
                  const b = sentenceWithBlank.slice(0, match.index).replace(/_{2,}/g, '');
                  const a = sentenceWithBlank.slice(match.index + match[0].length).replace(/_{2,}/g, '');
                  sentenceWithBlank = `${b}______${a}`;
                }
              } else if (wordRegex.test(sentenceWithBlank)) {
                sentenceWithBlank = sentenceWithBlank.replace(wordRegex, '______');
              }
            }

            // Ensure distractor words exist and don't contain the target word
            let distractors = Array.isArray(generated.distractors) && generated.distractors.length >= 3
              ? generated.distractors.slice(0, 3)
              : getRandomDistractors(vocab.word, vocab);

            distractors = distractors.filter((d) => d.toLowerCase() !== vocab.word.toLowerCase());
            while (distractors.length < 3) {
              const extra = getRandomDistractors(vocab.word, vocab);
              for (const item of extra) {
                if (!distractors.includes(item) && item.toLowerCase() !== vocab.word.toLowerCase()) {
                  distractors.push(item);
                }
              }
            }
            distractors = distractors.slice(0, 3);

            const options = [vocab.word, ...distractors].sort(() => Math.random() - 0.5);
            const correctIndex = options.indexOf(vocab.word);

            // Detect and collect all companion chest words present in the full sentence
            const companionChestWords = detectCompanionWords(
              fullSentence,
              vocab.word,
              candidateChestVocabs,
              generated.companionChestWords
            );

            // Resilient translation extraction across all potential key names
            let translation = (
              generated.translation ||
              (generated as any).translationVi ||
              (generated as any).vietnameseTranslation ||
              (generated as any).vietnamese ||
              (generated as any).sentence_translation ||
              (generated as any).sentenceTranslation ||
              (generated as any).dichNghia ||
              (generated as any).meaning_vi ||
              (generated as any).vietnamese_meaning ||
              ''
            ).trim();

            // Fallback translation guarantee: never leave translation blank
            if (!translation) {
              const cached = getExampleForWordFromCache(vocab.word);
              if (cached?.translation && cached.sentence && fullSentence.toLowerCase().includes(vocab.word.toLowerCase())) {
                translation = cached.translation;
              } else {
                translation = `Câu ngữ cảnh minh họa cho từ "${vocab.word}" (${vocab.meaning}).`;
              }
            }

            return {
              vocab,
              sentenceWithBlank,
              fullSentence,
              translation,
              hint: generated.hint || vocab.meaning,
              options,
              correctIndex,
              companionChestWords,
            };
          }));
        } catch (batchErr) {
          console.warn('[GeminiService] Batch generation failed, falling back to smart local context for this batch:', batchErr);
          batchResults.push(fallbackQuestions(batch));
        }
    }

    const flattened = batchResults.flat();
    return flattened.length > 0 ? flattened : fallbackQuestions(targetVocabs);
  } catch (err) {
    console.warn('[GeminiService] generateClozeQuestions failed, falling back to local questions:', err);
    return fallbackQuestions(targetVocabs);
  }
}

/**
 * Translates an English sentence into natural Vietnamese using Gemini AI.
 */
export async function translateSentenceToVietnamese(sentence: string): Promise<string> {
  const clean = (sentence || '').trim();
  if (!clean) return '';
  if (!isGeminiConfigured()) return '';

  try {
    const prompt = `Translate the following English sentence accurately and naturally into Vietnamese. Return ONLY the translated Vietnamese text, with no commentary, quotes, or markdown:
"${clean}"`;
    const res = await geminiGenerate(prompt, { temperature: 0.1 });
    return res.trim().replace(/^["'«“]|["'»”]$/g, '').trim();
  } catch (err) {
    console.warn('[GeminiService] translateSentenceToVietnamese failed:', err);
    return '';
  }
}

/**
 * Generates 2 natural, high-frequency collocations/phrasal pairings for a single vocabulary word.
 * Caches result in localStorage to conserve quota and ensure instant recall.
 */
export async function fetchCollocationsForWord(
  word: string,
  meaning?: string,
  type?: string
): Promise<CollocationItem[]> {
  const normalized = word.trim().toLowerCase();
  if (!normalized) return [];

  // Check cache first
  const cached = getCollocationsForWordFromCache(normalized);
  if (cached && cached.length > 0) {
    return cached;
  }

  if (!isGeminiConfigured()) {
    return [];
  }

  const prompt = `You are an expert lexicographer and English teacher.
Provide the top 2 most common, natural collocations or phrasal pairings for this English word: "${normalized}" (Type: "${type || ''}", Vietnamese meaning: "${meaning || ''}").
Rules:
- Give exactly 2 high-frequency, natural collocations/pairings (e.g. for "waste" -> "toxic waste" (chất thải độc hại) and "reduce waste" (giảm thiểu rác thải)).
- Provide a clear, natural Vietnamese meaning for each phrase.
- Return strictly a JSON array matching:
[
  { "phrase": "example phrase", "meaning": "nghĩa tiếng Việt" },
  { "phrase": "another phrase", "meaning": "nghĩa tiếng Việt" }
]`;

  try {
    const text = await geminiGenerate(prompt, {
      temperature: 0.2,
      responseMimeType: 'application/json',
    });
    const parsed = cleanAndParseJSON<CollocationItem[]>(text);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const valid = parsed
        .filter((item) => item && typeof item.phrase === 'string' && item.phrase.trim())
        .map((item) => ({
          phrase: item.phrase.trim(),
          meaning: (item.meaning || '').trim(),
        }))
        .slice(0, 2);

      if (valid.length > 0) {
        saveCollocationsForWordToCache(normalized, valid);
        return valid;
      }
    }
  } catch (err) {
    console.warn(`[GeminiService] fetchCollocationsForWord failed for "${word}":`, err);
  }

  return [];
}

/**
 * Batch generates 2 natural collocations for a list of words.
 * Batches in chunks of 15 items to optimize quota and speed.
 * Skips words that already have cached collocations.
 */
export async function batchFetchCollocations(
  words: Array<{ id: string; word: string; meaning?: string; type?: string }>,
  options?: {
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
  }
): Promise<Record<string, CollocationItem[]>> {
  const result: Record<string, CollocationItem[]> = {};
  if (!words || words.length === 0) return result;

  const toFetch: Array<{ id: string; word: string; meaning?: string; type?: string }> = [];

  // Check cache first for all items
  for (const item of words) {
    const key = item.word.trim().toLowerCase();
    if (!key) continue;
    const cached = getCollocationsForWordFromCache(key);
    if (cached && cached.length > 0) {
      result[key] = cached;
    } else {
      toFetch.push(item);
    }
  }

  const total = words.length;
  let done = Object.keys(result).length;
  options?.onProgress?.(done, total);

  if (toFetch.length === 0 || !isGeminiConfigured()) {
    return result;
  }

  // Deduplicate words to fetch by lowercased word
  const uniqueToFetchMap = new Map<string, { id: string; word: string; meaning?: string; type?: string }>();
  for (const item of toFetch) {
    const key = item.word.trim().toLowerCase();
    if (!uniqueToFetchMap.has(key)) {
      uniqueToFetchMap.set(key, item);
    }
  }
  const uniqueToFetch = Array.from(uniqueToFetchMap.values());

  const CHUNK = 15;
  for (let i = 0; i < uniqueToFetch.length; i += CHUNK) {
    if (options?.signal?.aborted) {
      break;
    }

    const chunk = uniqueToFetch.slice(i, i + CHUNK);
    const chunkItemsText = chunk
      .map(
        (v, idx) =>
          `${idx + 1}. Word: "${v.word.trim().toLowerCase()}", Type: "${v.type || ''}", Meaning: "${v.meaning || ''}"`
      )
      .join('\n');

    const prompt = `You are an expert lexicographer and English teacher.
For each vocabulary word below, provide the top 2 most common, natural collocations or phrasal pairings used by native speakers.
Include a clear, concise Vietnamese meaning for each collocation.

Vocabulary list:
${chunkItemsText}

Return strictly a JSON array matching this schema:
[
  {
    "word": "waste",
    "collocations": [
      { "phrase": "toxic waste", "meaning": "chất thải độc hại" },
      { "phrase": "reduce waste", "meaning": "giảm thiểu rác thải" }
    ]
  }
]

CRITICAL RULES:
- Return exactly ${chunk.length} items.
- "collocations" must be an array of exactly 2 items with "phrase" and "meaning".
- Do NOT include markdown commentary outside the JSON array.`;

    try {
      const text = await geminiGenerate(prompt, {
        temperature: 0.2,
        responseMimeType: 'application/json',
        signal: options?.signal,
      });

      const parsed = cleanAndParseJSON<Array<{
        word: string;
        collocations: CollocationItem[];
      }>>(text);

      if (Array.isArray(parsed)) {
        const batchNew: Record<string, CollocationItem[]> = {};
        for (const entry of parsed) {
          if (entry && entry.word && Array.isArray(entry.collocations)) {
            const wKey = entry.word.trim().toLowerCase();
            const validCols = entry.collocations
              .filter((c) => c && typeof c.phrase === 'string' && c.phrase.trim())
              .map((c) => ({ phrase: c.phrase.trim(), meaning: (c.meaning || '').trim() }))
              .slice(0, 2);

            if (validCols.length > 0) {
              batchNew[wKey] = validCols;
              result[wKey] = validCols;
            }
          }
        }
        saveBatchCollocationsToCache(batchNew);
      }
    } catch (err) {
      if (options?.signal?.aborted) break;
      console.warn('[GeminiService] batchFetchCollocations chunk failed:', err);
    }

    done = Math.min(total, done + chunk.length);
    options?.onProgress?.(done, total);
  }

  return result;
}

// ============================================================================
// 7. SINGLE VOCABULARY CONTEXT / EXAMPLE SENTENCE GENERATION (Vlog Style)
// ============================================================================

export interface VocabExampleResult {
  sentence: string;
  translation: string;
}

export async function fetchExampleSentenceForWord(
  word: string,
  meaning: string = '',
  type: string = ''
): Promise<VocabExampleResult | null> {
  if (!word || !isGeminiConfigured()) return null;

  const prompt = `You are a creative English teacher and storyteller.
Write exactly ONE natural, vivid, real-life English example sentence containing the target word: "${word.trim()}" (Part of speech: "${type || ''}", Vietnamese meaning: "${meaning || ''}").
The sentence should feel conversational, memorable, and contextual like a dialogue or narration from an authentic vlog.
Also provide its accurate, natural Vietnamese translation.
Return strictly a JSON object:
{
  "sentence": "English sentence containing the target word",
  "translation": "Bản dịch tiếng Việt tự nhiên của câu trên"
}`;

  try {
    const text = await geminiGenerate(prompt, {
      temperature: 0.3,
      responseMimeType: 'application/json',
    });
    const parsed = cleanAndParseJSON<VocabExampleResult>(text);
    if (parsed && typeof parsed.sentence === 'string' && parsed.sentence.trim()) {
      return {
        sentence: parsed.sentence.trim(),
        translation: (parsed.translation || '').trim(),
      };
    }
  } catch (err) {
    console.warn(`[GeminiService] fetchExampleSentenceForWord failed for "${word}":`, err);
  }
  return null;
}

// ============================================================================
// 8. AI SPEAKING PRACTICE (Topics & Evaluation from Vocabulary Chest)
// ============================================================================

/**
 * Generates short speaking practice lessons with topics tailored to the user's vocabulary chest.
 */
export async function generateSpeakingLessons(
  poolVocabs: Vocabulary[],
  wordsPerLesson: number = 4,
  lessonCount: number = 3
): Promise<SpeakingLesson[]> {
  if (poolVocabs.length === 0) return [];

  const safeWordsPerLesson = Math.max(2, Math.min(wordsPerLesson, poolVocabs.length, 6));
  const safeLessonCount = Math.max(1, Math.min(lessonCount, 3));

  // Build candidate slices by shuffling pool so each lesson has fresh words
  const shuffled = [...poolVocabs].sort(() => Math.random() - 0.5);
  const candidateSlices: Vocabulary[][] = [];
  for (let i = 0; i < safeLessonCount; i++) {
    const slice: Vocabulary[] = [];
    for (let j = 0; j < safeWordsPerLesson; j++) {
      const item = shuffled[(i * safeWordsPerLesson + j) % shuffled.length];
      if (!slice.some((s) => s.id === item.id)) {
        slice.push(item);
      }
    }
    candidateSlices.push(slice);
  }

  const buildFallbackLessons = (): SpeakingLesson[] => {
    return candidateSlices.map((words, idx) => {
      const cat = words[0]?.category || 'Daily Life';
      const wordListStr = words.map((w) => w.word).join(', ');
      return {
        id: `fallback-speaking-${Date.now()}-${idx}`,
        topicEn: `${cat} Reflection #${idx + 1}`,
        topicVi: `Chia sẻ ngắn chủ đề ${cat} (#${idx + 1})`,
        promptEn: `Speak for 30–60 seconds about a real-life experience or opinion related to "${cat}", naturally using these words: ${wordListStr}.`,
        promptVi: `Hãy nói ngắn trong 30–60 giây về một trải nghiệm hoặc quan điểm thực tế liên quan đến chủ đề "${cat}", cố gắng lồng ghép tự nhiên các từ: ${wordListStr}.`,
        targetDurationSec: 45,
        targetWords: words,
        guidingPoints: [
          {
            en: 'Set the context: When or where did this happen?',
            vi: 'Mở đầu bối cảnh: Chuyện này xảy ra khi nào hoặc ở đâu?',
          },
          {
            en: `Include your key words (${words.slice(0, 2).map((w) => w.word).join(', ')}...) to explain the main point.`,
            vi: 'Dùng các từ vựng mục tiêu để diễn đạt ý chính hoặc cảm nhận.',
          },
          {
            en: 'Wrap up with one takeaway or lesson learned.',
            vi: 'Kết lại bằng một bài học hoặc suy nghĩ cá nhân.',
          },
        ],
        sampleAnswer: `Recently, I thought a lot about ${cat.toLowerCase()}. In daily life, it is important to remember ${words.map((w) => w.word).join(' and ')}. Taking small steps every day helps me stay consistent and improve step by step.`,
        sampleTranslation: `Gần đây mình suy nghĩ khá nhiều về chủ đề ${cat}. Trong cuộc sống hằng ngày, việc ghi nhớ và áp dụng những yếu tố này giúp mình tiến bộ từng bước một cách bền vững.`,
      };
    });
  };

  if (!isGeminiConfigured()) {
    return buildFallbackLessons();
  }

  // Provide up to 24 candidate words so Gemini can group them into coherent real-life topics
  const promptPool = shuffled.slice(0, Math.min(24, shuffled.length));
  const vocabListText = promptPool
    .map(
      (v, idx) =>
        `${idx + 1}. id="${v.id}" word="${v.word}" type="${v.type || 'word'}" meaning="${v.meaning}" category="${v.category || 'General'}"`
    )
    .join('\n');

  const prompt = `You are an expert English Speaking Coach designing SHORT, practical 30–60 second speaking practice lessons for a Vietnamese learner.

From the user's personal vocabulary chest below, create ${safeLessonCount} distinct, engaging, real-life speaking topics (daily life, work, study, technology, habits, storytelling, opinions).
For each topic, pick ${safeWordsPerLesson} words from the list below that naturally fit together in that topic!

User's Vocabulary Chest:
${vocabListText}

REQUIREMENTS:
- Each lesson should feel approachable and focused on a 30–60 second spoken response (about 4–6 sentences).
- "targetWordIds": array of exact "id" strings from the input list (exactly ${safeWordsPerLesson} words per lesson).
- "topicEn" & "topicVi": short, catchy topic title in English and Vietnamese.
- "promptEn" & "promptVi": clear 1–2 sentence speaking prompt telling the learner what to talk about.
- "guidingPoints": 3 short bullet points (each with "en" and "vi") to help the learner structure their answer quickly.
- "sampleAnswer": a natural, conversational 4–5 sentence model spoken answer using ALL the chosen target words naturally.
- "sampleTranslation": natural Vietnamese translation of "sampleAnswer".

Return strictly a JSON array of ${safeLessonCount} objects:
[
  {
    "topicEn": "Overcoming a Tough Challenge",
    "topicVi": "Vượt qua một thử thách khó khăn",
    "promptEn": "Talk for about 45 seconds about a difficult situation you faced recently and how you handled it.",
    "promptVi": "Hãy nói khoảng 45 giây về một tình huống khó khăn bạn gặp gần đây và cách bạn xử lý nó.",
    "targetDurationSec": 45,
    "targetWordIds": ["id1", "id2"],
    "guidingPoints": [
      { "en": "What was the challenge?", "vi": "Thử thách đó là gì?" },
      { "en": "How did you react or solve it?", "vi": "Bạn đã phản ứng hoặc giải quyết ra sao?" },
      { "en": "What did you learn from it?", "vi": "Bạn rút ra được bài học gì?" }
    ],
    "sampleAnswer": "...",
    "sampleTranslation": "..."
  }
]`;

  try {
    const text = await geminiGenerate(prompt, {
      temperature: 0.4,
      responseMimeType: 'application/json',
    });

    const parsed = cleanAndParseJSON<
      Array<{
        topicEn: string;
        topicVi: string;
        promptEn: string;
        promptVi: string;
        targetDurationSec?: number;
        targetWordIds?: string[];
        guidingPoints?: Array<{ en: string; vi: string }>;
        sampleAnswer: string;
        sampleTranslation: string;
      }>
    >(text);

    if (!Array.isArray(parsed) || parsed.length === 0) {
      return buildFallbackLessons();
    }

    return parsed.slice(0, safeLessonCount).map((item, idx) => {
      const idSet = new Set(Array.isArray(item.targetWordIds) ? item.targetWordIds : []);
      let matchedWords = poolVocabs.filter((v) => idSet.has(v.id));

      // Fallback if AI omitted or altered IDs: detect target words in sampleAnswer or use slice
      if (matchedWords.length === 0 && item.sampleAnswer) {
        matchedWords = promptPool.filter((v) => {
          const escaped = v.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`\\b${escaped}\\b`, 'i').test(item.sampleAnswer);
        });
      }
      if (matchedWords.length === 0) {
        matchedWords = candidateSlices[idx % candidateSlices.length];
      }

      return {
        id: `ai-speaking-${Date.now()}-${idx}`,
        topicEn: (item.topicEn || '').trim() || `Speaking Topic #${idx + 1}`,
        topicVi: (item.topicVi || '').trim() || `Chủ đề luyện nói #${idx + 1}`,
        promptEn: (item.promptEn || '').trim(),
        promptVi: (item.promptVi || '').trim(),
        targetDurationSec: item.targetDurationSec || 45,
        targetWords: matchedWords.slice(0, safeWordsPerLesson),
        guidingPoints: Array.isArray(item.guidingPoints) ? item.guidingPoints.slice(0, 4) : [],
        sampleAnswer: (item.sampleAnswer || '').trim(),
        sampleTranslation: (item.sampleTranslation || '').trim(),
      };
    });
  } catch (err) {
    console.warn('[GeminiService] generateSpeakingLessons failed, using fallback:', err);
    return buildFallbackLessons();
  }
}

/**
 * Evaluates the user's spoken transcript for a SpeakingLesson and returns actionable AI feedback.
 */
export async function evaluateSpeakingResponse(
  lesson: SpeakingLesson,
  transcript: string
): Promise<SpeakingFeedback> {
  const cleanTranscript = (transcript || '').trim();
  const targetWordStrings = lesson.targetWords.map((w) => w.word);

  const detectUsedWords = (text: string): { used: string[]; missed: string[] } => {
    const used: string[] = [];
    const missed: string[] = [];
    for (const w of targetWordStrings) {
      const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) {
        used.push(w);
      } else {
        missed.push(w);
      }
    }
    return { used, missed };
  };

  const { used, missed } = detectUsedWords(cleanTranscript);

  const buildFallbackFeedback = (): SpeakingFeedback => {
    const wordCount = cleanTranscript ? cleanTranscript.split(/\s+/).length : 0;
    const vocabScore =
      targetWordStrings.length > 0
        ? Math.round((used.length / targetWordStrings.length) * 100)
        : 75;
    const fluencyScore = Math.min(95, Math.max(40, wordCount * 2));
    const relevanceScore = wordCount >= 15 ? 80 : 60;
    const overallScore = Math.round(vocabScore * 0.4 + fluencyScore * 0.3 + relevanceScore * 0.3);

    return {
      overallScore,
      vocabScore,
      fluencyScore,
      relevanceScore,
      usedTargetWords: used,
      missedTargetWords: missed,
      feedbackVi:
        used.length === targetWordStrings.length
          ? 'Tuyệt vời! Bạn đã lồng ghép được toàn bộ các từ vựng mục tiêu vào bài nói.'
          : `Bạn đã dùng ${used.length}/${targetWordStrings.length} từ mục tiêu. Hãy thử nói thêm 1–2 câu để đưa các từ còn thiếu (${missed.join(', ')}) vào tự nhiên hơn nhé.`,
      grammarCorrections: [],
      improvedResponse: lesson.sampleAnswer,
      improvedTranslation: lesson.sampleTranslation,
    };
  };

  if (!isGeminiConfigured() || !cleanTranscript) {
    return buildFallbackFeedback();
  }

  const targetSummary = lesson.targetWords
    .map((w) => `"${w.word}" (${w.meaning})`)
    .join(', ');

  const prompt = `You are a friendly, encouraging English Speaking Coach evaluating a Vietnamese learner's short spoken response.

Topic: "${lesson.topicEn}"
Prompt: "${lesson.promptEn}"
Target Vocabulary Words from Learner's Chest: ${targetSummary}

Learner's Spoken Transcript:
"${cleanTranscript}"

Evaluate the transcript and return strictly a JSON object:
{
  "overallScore": 82,
  "vocabScore": 85,
  "fluencyScore": 80,
  "relevanceScore": 85,
  "usedTargetWords": ["word1"],
  "missedTargetWords": ["word2"],
  "feedbackVi": "Nhận xét chi tiết, khích lệ bằng tiếng Việt (3-4 câu): điểm mạnh, cách dùng từ vựng, và gợi ý cải thiện độ tự nhiên.",
  "grammarCorrections": [
    {
      "original": "exact short phrase from learner's transcript that has an error or sounds unnatural",
      "corrected": "natural corrected phrase",
      "reasonVi": "Giải thích ngắn gọn bằng tiếng Việt"
    }
  ],
  "improvedResponse": "A polished, natural 4-5 sentence spoken version keeping the learner's own ideas while fixing grammar and naturally incorporating ALL target words.",
  "improvedTranslation": "Bản dịch tiếng Việt tự nhiên của improvedResponse"
}

RULES:
- Scores must be integers 0–100. Note this is a spoken transcript (minor punctuation differences shouldn't be penalized).
- Limit "grammarCorrections" to at most 3 key improvements (or [] if none).
- Keep "feedbackVi" constructive, warm, and clear.`;

  try {
    const text = await geminiGenerate(prompt, {
      temperature: 0.25,
      responseMimeType: 'application/json',
    });
    const parsed = cleanAndParseJSON<SpeakingFeedback>(text);
    if (!parsed || typeof parsed.overallScore !== 'number') {
      return buildFallbackFeedback();
    }

    return {
      overallScore: Math.max(0, Math.min(100, Math.round(parsed.overallScore))),
      vocabScore: Math.max(0, Math.min(100, Math.round(parsed.vocabScore ?? 75))),
      fluencyScore: Math.max(0, Math.min(100, Math.round(parsed.fluencyScore ?? 75))),
      relevanceScore: Math.max(0, Math.min(100, Math.round(parsed.relevanceScore ?? 75))),
      usedTargetWords: Array.isArray(parsed.usedTargetWords) ? parsed.usedTargetWords : used,
      missedTargetWords: Array.isArray(parsed.missedTargetWords) ? parsed.missedTargetWords : missed,
      feedbackVi: (parsed.feedbackVi || '').trim() || buildFallbackFeedback().feedbackVi,
      grammarCorrections: Array.isArray(parsed.grammarCorrections) ? parsed.grammarCorrections.slice(0, 3) : [],
      improvedResponse: (parsed.improvedResponse || '').trim() || lesson.sampleAnswer,
      improvedTranslation: (parsed.improvedTranslation || '').trim() || lesson.sampleTranslation,
    };
  } catch (err) {
    console.warn('[GeminiService] evaluateSpeakingResponse failed, using fallback:', err);
    return buildFallbackFeedback();
  }
}

/**
 * Generates short, natural English reading/shadowing passages containing review words from the user's chest.
 */
export async function generateSpeakingPassages(
  poolVocabs: Vocabulary[],
  wordsPerPassage: number = 4,
  passageCount: number = 3
): Promise<SpeakingPassage[]> {
  if (poolVocabs.length === 0) return [];

  const safeWordsPerPassage = Math.max(2, Math.min(wordsPerPassage, poolVocabs.length, 6));
  const safePassageCount = Math.max(1, Math.min(passageCount, 3));

  const shuffled = [...poolVocabs].sort(() => Math.random() - 0.5);
  const candidateSlices: Vocabulary[][] = [];
  for (let i = 0; i < safePassageCount; i++) {
    const slice: Vocabulary[] = [];
    for (let j = 0; j < safeWordsPerPassage; j++) {
      const item = shuffled[(i * safeWordsPerPassage + j) % shuffled.length];
      if (!slice.some((s) => s.id === item.id)) {
        slice.push(item);
      }
    }
    candidateSlices.push(slice);
  }

  const buildFallbackPassages = (): SpeakingPassage[] => {
    return candidateSlices.map((words, idx) => {
      const cat = words[0]?.category || 'Daily Life';
      const wordList = words.map((w) => w.word);
      const passageEn = `In everyday life, improving our skills in ${cat.toLowerCase()} takes steady practice. Today I focused on ${wordList[0]} while trying to remember ${wordList.slice(1).join(' and ')}. Speaking a short paragraph out loud every morning builds confidence and helps new vocabulary stick naturally.`;
      return {
        id: `fallback-passage-${Date.now()}-${idx}`,
        titleEn: `${cat} Practice Passage #${idx + 1}`,
        titleVi: `Đoạn luyện đọc chủ đề ${cat} (#${idx + 1})`,
        passageEn,
        passageVi: `Trong cuộc sống hằng ngày, việc rèn luyện kỹ năng ở chủ đề ${cat} đòi hỏi sự kiên trì. Hôm nay mình tập trung vào ${wordList[0]} và ôn lại ${wordList.slice(1).join(', ')}. Đọc to một đoạn văn ngắn mỗi sáng giúp tăng sự tự tin và ghi nhớ từ vựng tự nhiên hơn.`,
        targetWords: words,
        readingTipsVi: 'Đọc chậm rãi, nhấn rõ các từ vựng mục tiêu được tô sáng và ngắt nghỉ nhẹ ở dấu phẩy, dấu chấm.',
      };
    });
  };

  if (!isGeminiConfigured()) {
    return buildFallbackPassages();
  }

  const promptPool = shuffled.slice(0, Math.min(24, shuffled.length));
  const vocabListText = promptPool
    .map(
      (v, idx) =>
        `${idx + 1}. id="${v.id}" word="${v.word}" type="${v.type || 'word'}" meaning="${v.meaning}" category="${v.category || 'General'}"`
    )
    .join('\n');

  const prompt = `You are an expert English Pronunciation & Speaking Coach.
Create ${safePassageCount} SHORT, natural, engaging English speaking/shadowing passages (3–5 sentences, ~50–80 words each) for a Vietnamese learner to read aloud and practice speaking.

From the user's vocabulary chest below, pick ${safeWordsPerPassage} words per passage that naturally fit together and weave EVERY chosen word (in its exact form) into the passage!

User's Vocabulary Chest:
${vocabListText}

REQUIREMENTS:
- Each passage must sound like natural spoken English (a mini story, vlog reflection, workplace update, or daily habit) — NOT a dry textbook definition list.
- Include ALL ${safeWordsPerPassage} chosen target words naturally inside "passageEn" using their exact spelling.
- "targetWordIds": array of the exact "id" strings of those ${safeWordsPerPassage} words.
- "titleEn" & "titleVi": short, catchy title in English and Vietnamese.
- "passageVi": natural Vietnamese translation of "passageEn".
- "readingTipsVi": 1 short, practical pronunciation/intonation tip in Vietnamese for reading this passage aloud (e.g., where to pause, stress, or link sounds).

Return strictly a JSON array of ${safePassageCount} objects:
[
  {
    "titleEn": "A Productive Morning Routine",
    "titleVi": "Thói quen buổi sáng hiệu quả",
    "passageEn": "...",
    "passageVi": "...",
    "targetWordIds": ["id1", "id2"],
    "readingTipsVi": "Ngắt nhịp nhẹ sau dấu phẩy và nhấn trọng âm rõ vào các từ mục tiêu."
  }
]`;

  try {
    const text = await geminiGenerate(prompt, {
      temperature: 0.45,
      responseMimeType: 'application/json',
    });

    const parsed = cleanAndParseJSON<
      Array<{
        titleEn: string;
        titleVi: string;
        passageEn: string;
        passageVi: string;
        targetWordIds?: string[];
        readingTipsVi?: string;
      }>
    >(text);

    if (!Array.isArray(parsed) || parsed.length === 0) {
      return buildFallbackPassages();
    }

    return parsed.slice(0, safePassageCount).map((item, idx) => {
      const idSet = new Set(Array.isArray(item.targetWordIds) ? item.targetWordIds : []);
      let matchedWords = poolVocabs.filter((v) => idSet.has(v.id));

      if (matchedWords.length === 0 && item.passageEn) {
        matchedWords = promptPool.filter((v) => {
          const escaped = v.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`\\b${escaped}\\b`, 'i').test(item.passageEn);
        });
      }
      if (matchedWords.length === 0) {
        matchedWords = candidateSlices[idx % candidateSlices.length];
      }

      return {
        id: `ai-passage-${Date.now()}-${idx}`,
        titleEn: (item.titleEn || '').trim() || `Speaking Passage #${idx + 1}`,
        titleVi: (item.titleVi || '').trim() || `Đoạn luyện nói #${idx + 1}`,
        passageEn: (item.passageEn || '').trim(),
        passageVi: (item.passageVi || '').trim(),
        targetWords: matchedWords.slice(0, safeWordsPerPassage),
        readingTipsVi: (item.readingTipsVi || '').trim(),
      };
    });
  } catch (err) {
    console.warn('[GeminiService] generateSpeakingPassages failed, using fallback:', err);
    return buildFallbackPassages();
  }
}

/**
 * Compares the learner's spoken transcript against a SpeakingPassage word-by-word and generates feedback.
 */
export async function evaluatePassageReading(
  passage: SpeakingPassage,
  spokenTranscript: string
): Promise<PassageReadingFeedback> {
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, '');
  const spokenWords = (spokenTranscript || '')
    .split(/\s+/)
    .map(normalize)
    .filter(Boolean);

  const targetNormalizedSet = new Set(
    passage.targetWords.flatMap((tw) =>
      tw.word
        .split(/\s+/)
        .map(normalize)
        .filter(Boolean)
    )
  );

  // Tokenize passage preserving whitespace and punctuation
  const rawTokens = passage.passageEn.match(/(\S+|\s+)/g) || [];
  let spokenCursor = 0;
  let matchedWordsCount = 0;
  let totalWordsCount = 0;

  const wordResults = rawTokens.map((token) => {
    const clean = normalize(token);
    if (!clean) {
      return { token, isWord: false, matched: true, isTarget: false };
    }
    totalWordsCount++;
    const isTarget = targetNormalizedSet.has(clean);

    // Look ahead up to 5 words in spokenWords to handle minor skips/insertions
    let foundIdx = -1;
    const searchLimit = Math.min(spokenWords.length, spokenCursor + 6);
    for (let i = spokenCursor; i < searchLimit; i++) {
      if (spokenWords[i] === clean) {
        foundIdx = i;
        break;
      }
    }

    if (foundIdx !== -1) {
      spokenCursor = foundIdx + 1;
      matchedWordsCount++;
      return { token, isWord: true, matched: true, isTarget };
    }

    return { token, isWord: true, matched: false, isTarget };
  });

  const accuracyScore =
    totalWordsCount > 0 ? Math.round((matchedWordsCount / totalWordsCount) * 100) : 0;

  const matchedTargetWords: string[] = [];
  const missedTargetWords: string[] = [];
  const spokenLower = (spokenTranscript || '').toLowerCase();
  for (const tw of passage.targetWords) {
    const escaped = tw.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(spokenLower)) {
      matchedTargetWords.push(tw.word);
    } else {
      missedTargetWords.push(tw.word);
    }
  }

  let feedbackVi =
    accuracyScore >= 85
      ? `Rất tốt! Bạn đọc khớp ${accuracyScore}% đoạn văn (${matchedTargetWords.length}/${passage.targetWords.length} từ cần ôn). Nhịp đọc rõ ràng và chuẩn xác.`
      : accuracyScore >= 60
      ? `Khá ổn (${accuracyScore}%). Bạn đã đọc đúng ${matchedTargetWords.length}/${passage.targetWords.length} từ cần ôn. Hãy thử đọc chậm lại ở các từ tô đỏ rồi bấm Nghe mẫu để nhại lại nhé.`
      : `Bạn đọc khớp ${accuracyScore}%. Hãy bấm "Nghe đoạn văn" ở tốc độ 0.75x trước, sau đó đọc theo từng câu để máy nhận diện chính xác hơn.`;

  if (missedTargetWords.length > 0 && accuracyScore >= 60) {
    feedbackVi += ` Các từ cần chú ý phát âm lại: ${missedTargetWords.join(', ')}.`;
  }

  return {
    accuracyScore,
    matchedWordsCount,
    totalWordsCount,
    matchedTargetWords,
    missedTargetWords,
    wordResults,
    feedbackVi,
  };
}
