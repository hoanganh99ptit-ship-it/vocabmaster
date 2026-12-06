export interface CollocationItem {
  phrase: string;
  meaning: string;
}

export interface Vocabulary {
  id: string;
  user_id: string;
  word: string;
  type: string;
  meaning: string;
  category: string;
  error_count: number;
  created_at: string;
  // Spaced Repetition (SRS) metadata
  interval?: number;
  easeFactor?: number;
  dueDate?: string;
  repetition?: number;
  phonetic?: string;
  collocations?: CollocationItem[];
}

export type Language = 'en' | 'vi';

export type TabKey =
  | 'add'
  | 'chest'
  | 'quiz'
  | 'typing'
  | 'sentence'
  | 'cloze'
  | 'speaking'
  | 'todos'
  | 'analytics';

export type TodoPriority = 'low' | 'medium' | 'high';

export type TodoCategory = 'vocab' | 'grammar' | 'listening' | 'speaking' | 'other';

export interface TodoNote {
  id: string;
  title: string;
  note?: string;
  completed: boolean;
  pinned?: boolean;
  priority: TodoPriority;
  category: TodoCategory;
  dueDate?: string; // YYYY-MM-DD
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
}

export interface ParsedVocab {
  word: string;
  type: string;
  meaning: string;
  category: string;
  interval?: number;
  easeFactor?: number;
  dueDate?: string;
  repetition?: number;
  collocations?: CollocationItem[];
}

export interface CompanionChestWord {
  word: string;
  meaning: string;
  category?: string;
  type?: string;
}

export interface ClozeQuestion {
  vocab: Vocabulary;
  sentenceWithBlank: string;
  fullSentence: string;
  translation: string;
  hint: string;
  options: string[];
  correctIndex: number;
  companionChestWords?: CompanionChestWord[];
}

export interface QuizQuestion {
  vocab: Vocabulary;
  options: string[];
  correctIndex: number;
}

export interface QuizResult {
  vocabId: string;
  correct: boolean;
}

export interface TypingResult {
  vocabId: string;
  correct: boolean;
}

export interface SentenceResult {
  vocabId: string;
  accuracy: number;
  grammarScore?: number;
  naturalnessScore?: number;
  feedback: string;
  improved: string;
  betterAlternatives?: Array<{
    sentence: string;
    translation: string;
    explanation: string;
  }>;
}

export interface SpeakingLesson {
  id: string;
  topicEn: string;
  topicVi: string;
  promptEn: string;
  promptVi: string;
  targetDurationSec: number;
  targetWords: Vocabulary[];
  guidingPoints: Array<{
    en: string;
    vi: string;
  }>;
  sampleAnswer: string;
  sampleTranslation: string;
}

export interface SpeakingFeedback {
  overallScore: number;
  vocabScore: number;
  fluencyScore: number;
  relevanceScore: number;
  usedTargetWords: string[];
  missedTargetWords: string[];
  feedbackVi: string;
  grammarCorrections: Array<{
    original: string;
    corrected: string;
    reasonVi: string;
  }>;
  improvedResponse: string;
  improvedTranslation: string;
}

export interface SpeakingPassage {
  id: string;
  titleEn: string;
  titleVi: string;
  passageEn: string;
  passageVi: string;
  targetWords: Vocabulary[];
  readingTipsVi?: string;
}

export interface PassageReadingFeedback {
  accuracyScore: number;
  matchedWordsCount: number;
  totalWordsCount: number;
  matchedTargetWords: string[];
  missedTargetWords: string[];
  wordResults: Array<{
    token: string;
    isWord: boolean;
    matched: boolean;
    isTarget: boolean;
  }>;
  feedbackVi: string;
}
