import { useState, useMemo, useRef, useEffect } from 'react';
import {
  Mic,
  MicOff,
  Sparkles,
  Volume2,
  RotateCcw,
  CheckCircle2,
  Circle,
  Loader2,
  Lightbulb,
  BookOpen,
  MessageSquare,
  Award,
  RefreshCw,
  ArrowRight,
  Layers,
  Clock,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useVocab } from '@/context/VocabContext';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { useToast } from '@/components/Toast';
import { speak, stopSpeaking, speedOptions } from '@/lib/speech';
import { isDueForReview } from '@/lib/srs';
import {
  generateSpeakingLessons,
  evaluateSpeakingResponse,
  generateSpeakingPassages,
  evaluatePassageReading,
} from '@/services/geminiService';
import type {
  SpeakingLesson,
  SpeakingFeedback,
  SpeakingPassage,
  PassageReadingFeedback,
  TabKey,
} from '@/lib/types';

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

interface SpeakingPracticeProps {
  onNavigate?: (tab: TabKey) => void;
}

export function SpeakingPractice({ onNavigate }: SpeakingPracticeProps = {}) {
  const { vocabs } = useVocab();
  const { lang } = useLanguage();
  const { theme } = useTheme();
  const { show } = useToast();

  // Setup state
  const [phase, setPhase] = useState<'setup' | 'loading' | 'practice'>('setup');
  const [practiceMode, setPracticeMode] = useState<'topic' | 'passage'>('passage');
  const [selectedChest, setSelectedChest] = useState<string>('ALL');
  const [reviewScope, setReviewScope] = useState<'all' | 'due' | 'error'>('due');
  const [wordsPerLesson, setWordsPerLesson] = useState<number>(4);

  // Lessons state (topic mode)
  const [lessons, setLessons] = useState<SpeakingLesson[]>([]);
  const [activeLessonIdx, setActiveLessonIdx] = useState<number>(0);

  // Passages state (read-aloud passage mode)
  const [passages, setPassages] = useState<SpeakingPassage[]>([]);
  const [activePassageIdx, setActivePassageIdx] = useState<number>(0);
  const [showPassageVi, setShowPassageVi] = useState<boolean>(false);
  const [speechRate, setSpeechRate] = useState<number>(1.0);
  const [passageFeedback, setPassageFeedback] = useState<PassageReadingFeedback | null>(null);

  // Practice & recording state
  const [transcript, setTranscript] = useState<string>('');
  const [interimText, setInterimText] = useState<string>('');
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [showGuide, setShowGuide] = useState<boolean>(true);
  const [showSample, setShowSample] = useState<boolean>(false);
  const [evaluating, setEvaluating] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<SpeakingFeedback | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const isRecordingRef = useRef<boolean>(false);
  const timerRef = useRef<number | null>(null);

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const availableChests = useMemo(() => {
    const set = new Set<string>();
    vocabs.forEach((v) => {
      if (v.category) set.add(v.category);
    });
    return Array.from(set);
  }, [vocabs]);

  const filteredVocabs = useMemo(() => {
    if (selectedChest === 'ALL') return vocabs;
    return vocabs.filter((v) => v.category === selectedChest);
  }, [vocabs, selectedChest]);

  const dueCount = useMemo(
    () => filteredVocabs.filter((v) => isDueForReview(v.dueDate)).length,
    [filteredVocabs]
  );

  const errorCount = useMemo(
    () => filteredVocabs.filter((v) => (v.error_count || 0) > 0).length,
    [filteredVocabs]
  );

  const activeLesson = lessons[activeLessonIdx] || null;
  const activePassage = passages[activePassageIdx] || null;

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isRecordingRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      if (timerRef.current) window.clearInterval(timerRef.current);
      stopSpeaking();
    };
  }, []);

  // Recording timer
  useEffect(() => {
    if (isRecording) {
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } else if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isRecording]);

  const stopRecording = () => {
    isRecordingRef.current = false;
    setIsRecording(false);
    setInterimText('');
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
  };

  const startRecording = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      show(
        lang === 'vi'
          ? 'Trình duyệt không hỗ trợ nhận diện giọng nói. Bạn có thể gõ nội dung nói vào ô bên dưới.'
          : 'Speech recognition is not supported in this browser. You can type your response below.',
        'error'
      );
      return;
    }

    stopSpeaking();
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0]?.transcript || '';
        if (res.isFinal) {
          finalChunk += text + ' ';
        } else {
          interimChunk += text;
        }
      }
      if (finalChunk.trim()) {
        setTranscript((prev) => {
          const base = prev.trim();
          return base ? `${base} ${finalChunk.trim()}` : finalChunk.trim();
        });
      }
      setInterimText(interimChunk);
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        show(
          lang === 'vi'
            ? 'Vui lòng cấp quyền Micro để luyện nói bằng giọng nói.'
            : 'Please allow microphone access to record your voice.',
          'error'
        );
        stopRecording();
      }
    };

    recognition.onend = () => {
      if (isRecordingRef.current) {
        try {
          recognition.start();
        } catch {
          stopRecording();
        }
      } else {
        setInterimText('');
      }
    };

    recognitionRef.current = recognition;
    isRecordingRef.current = true;
    setIsRecording(true);
    try {
      recognition.start();
    } catch {
      stopRecording();
    }
  };

  const handleGenerateLessons = async () => {
    let pool = filteredVocabs;
    if (reviewScope === 'due') {
      pool = filteredVocabs.filter((v) => isDueForReview(v.dueDate));
    } else if (reviewScope === 'error') {
      pool = filteredVocabs.filter((v) => (v.error_count || 0) > 0);
    }

    if (pool.length === 0) {
      pool = filteredVocabs;
    }

    if (pool.length < 2) {
      show(
        lang === 'vi'
          ? 'Cần ít nhất 2 từ vựng trong rương để tạo bài luyện nói!'
          : 'You need at least 2 words in your chest to generate speaking lessons!',
        'error'
      );
      return;
    }

    stopRecording();
    setPhase('loading');
    setFeedback(null);
    setPassageFeedback(null);
    setTranscript('');
    setInterimText('');
    setElapsedSec(0);
    setShowSample(false);
    setShowPassageVi(false);

    try {
      if (practiceMode === 'passage') {
        const generated = await generateSpeakingPassages(pool, wordsPerLesson, 3);
        if (generated.length === 0) {
          show(
            lang === 'vi'
              ? 'Không thể tạo đoạn văn lúc này. Hãy thử lại!'
              : 'Could not generate passages. Please try again!',
            'error'
          );
          setPhase('setup');
          return;
        }
        setPassages(generated);
        setActivePassageIdx(0);
        setPhase('practice');
      } else {
        const generated = await generateSpeakingLessons(pool, wordsPerLesson, 3);
        if (generated.length === 0) {
          show(
            lang === 'vi'
              ? 'Không thể tạo bài luyện nói lúc này. Hãy thử lại!'
              : 'Could not generate speaking lessons. Please try again!',
            'error'
          );
          setPhase('setup');
          return;
        }
        setLessons(generated);
        setActiveLessonIdx(0);
        setPhase('practice');
      }
    } catch {
      show(
        lang === 'vi' ? 'Đã xảy ra lỗi khi tạo bài luyện nói.' : 'Error generating lessons.',
        'error'
      );
      setPhase('setup');
    }
  };

  const handleSelectLesson = (idx: number) => {
    stopRecording();
    stopSpeaking();
    setActiveLessonIdx(idx);
    setTranscript('');
    setInterimText('');
    setElapsedSec(0);
    setFeedback(null);
    setShowSample(false);
  };

  const handleSelectPassage = (idx: number) => {
    stopRecording();
    stopSpeaking();
    setActivePassageIdx(idx);
    setTranscript('');
    setInterimText('');
    setElapsedSec(0);
    setPassageFeedback(null);
    setShowPassageVi(false);
  };

  const handleEvaluate = async () => {
    if (practiceMode === 'passage') {
      if (!activePassage) return;
      stopRecording();
      const combined = `${transcript} ${interimText}`.trim();
      if (!combined || combined.split(/\s+/).length < 3) {
        show(
          lang === 'vi'
            ? 'Hãy đọc hoặc nhập ít nhất vài từ trước khi kiểm tra nhé!'
            : 'Please read aloud or type at least a few words first!',
          'error'
        );
        return;
      }
      setTranscript(combined);
      setInterimText('');
      setEvaluating(true);
      try {
        const result = await evaluatePassageReading(activePassage, combined);
        setPassageFeedback(result);
      } finally {
        setEvaluating(false);
      }
      return;
    }

    if (!activeLesson) return;
    stopRecording();
    const combined = `${transcript} ${interimText}`.trim();
    if (!combined || combined.split(/\s+/).length < 4) {
      show(
        lang === 'vi'
          ? 'Hãy nói hoặc nhập ít nhất vài từ tiếng Anh trước khi chấm điểm nhé!'
          : 'Please speak or type at least a few English words before evaluating!',
        'error'
      );
      return;
    }
    setTranscript(combined);
    setInterimText('');
    setEvaluating(true);
    try {
      const result = await evaluateSpeakingResponse(activeLesson, combined);
      setFeedback(result);
    } catch {
      show(
        lang === 'vi' ? 'Không thể chấm điểm lúc này.' : 'Evaluation failed.',
        'error'
      );
    } finally {
      setEvaluating(false);
    }
  };

  const handleRetryLesson = () => {
    stopRecording();
    setTranscript('');
    setInterimText('');
    setElapsedSec(0);
    setFeedback(null);
    setPassageFeedback(null);
  };

  const fullDisplayTranscript = interimText
    ? `${transcript}${transcript ? ' ' : ''}${interimText}`
    : transcript;

  const usedTargetWordSet = useMemo(() => {
    const set = new Set<string>();
    const targetList =
      practiceMode === 'passage'
        ? activePassage?.targetWords || []
        : activeLesson?.targetWords || [];
    for (const w of targetList) {
      const escaped = w.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(fullDisplayTranscript)) {
        set.add(w.id);
      }
    }
    return set;
  }, [practiceMode, activeLesson, activePassage, fullDisplayTranscript]);

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Theme classes
  const cardCls =
    theme === 'cinema'
      ? 'bg-[#16110d] border border-amber-500/25 text-amber-100'
      : theme === 'retro'
      ? 'bg-[#fffdf8] border border-amber-300 text-amber-950'
      : 'bg-white border border-slate-200 text-slate-900';

  const subtleCardCls =
    theme === 'cinema'
      ? 'bg-[#1f1712] border border-amber-500/20'
      : theme === 'retro'
      ? 'bg-amber-50/70 border border-amber-200'
      : 'bg-slate-50 border border-slate-200';

  const accentBtnCls =
    theme === 'cinema'
      ? 'bg-amber-500 hover:bg-amber-400 text-stone-950'
      : theme === 'retro'
      ? 'bg-amber-700 hover:bg-amber-800 text-amber-50'
      : 'bg-sky-500 hover:bg-sky-600 text-white';

  const mutedTextCls =
    theme === 'cinema'
      ? 'text-amber-200/70'
      : theme === 'retro'
      ? 'text-amber-800/80'
      : 'text-slate-500';

  if (vocabs.length < 2) {
    return (
      <div className={`max-w-2xl mx-auto p-8 rounded-3xl text-center shadow-sm ${cardCls}`}>
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-sky-500/10 flex items-center justify-center text-sky-500">
          <Mic className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold mb-2">
          {lang === 'vi' ? 'Chưa đủ từ vựng để luyện nói' : 'Not enough vocabulary yet'}
        </h2>
        <p className={`text-sm mb-6 ${mutedTextCls}`}>
          {lang === 'vi'
            ? 'Hãy thêm ít nhất 2 từ vựng vào rương để AI tạo chủ đề luyện nói ngắn dành riêng cho bạn.'
            : 'Add at least 2 words to your vocabulary chest so AI can build personalized speaking topics.'}
        </p>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('add')}
            className={`px-5 py-2.5 rounded-xl font-semibold text-sm transition-colors cursor-pointer ${accentBtnCls}`}
          >
            {lang === 'vi' ? 'Thêm từ vựng ngay' : 'Add Vocabulary'}
          </button>
        )}
      </div>
    );
  }

  // SETUP PHASE
  if (phase === 'setup') {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className={`p-6 sm:p-8 rounded-3xl shadow-sm ${cardCls}`}>
          <div className="flex items-start gap-4 mb-6">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                theme === 'cinema'
                  ? 'bg-amber-500/20 text-amber-400'
                  : theme === 'retro'
                  ? 'bg-amber-200 text-amber-800'
                  : 'bg-sky-100 text-sky-600'
              }`}
            >
              <Mic className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
                {lang === 'vi' ? 'Luyện nói ngắn với AI' : 'AI Short Speaking Practice'}
                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 font-semibold">
                  AI Coach
                </span>
              </h1>
              <p className={`text-sm mt-1 ${mutedTextCls}`}>
                {lang === 'vi'
                  ? 'AI tự động chọn từ vựng trong rương của bạn để tạo 3 chủ đề nói ngắn (30–60 giây), gợi ý dàn ý, nghe phát âm và chấm điểm bài nói.'
                  : 'AI picks words from your chest to create 3 short 30–60s speaking topics with guiding points, audio models, and instant feedback.'}
              </p>
            </div>
          </div>

          <div className="space-y-5">
            {/* Mode selector */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider mb-2 block opacity-80">
                {lang === 'vi' ? 'Chế độ luyện nói' : 'Practice Mode'}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setPracticeMode('passage')}
                  className={`p-3.5 rounded-2xl text-left border transition-all cursor-pointer ${
                    practiceMode === 'passage'
                      ? `${accentBtnCls} border-transparent shadow-sm`
                      : `${subtleCardCls} hover:opacity-90`
                  }`}
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    {lang === 'vi' ? 'Đọc đoạn văn AI tạo' : 'AI Short Passage Read-Aloud'}
                  </div>
                  <div className="text-[11px] opacity-80 mt-1">
                    {lang === 'vi'
                      ? 'AI viết đoạn văn ngắn chứa từ cần ôn để bạn đọc theo & kiểm tra phát âm.'
                      : 'AI writes a short passage with review words for shadowing & accuracy check.'}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPracticeMode('topic')}
                  className={`p-3.5 rounded-2xl text-left border transition-all cursor-pointer ${
                    practiceMode === 'topic'
                      ? `${accentBtnCls} border-transparent shadow-sm`
                      : `${subtleCardCls} hover:opacity-90`
                  }`}
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5" />
                    {lang === 'vi' ? 'Tự nói theo chủ đề AI' : 'Free Speaking by Topic'}
                  </div>
                  <div className="text-[11px] opacity-80 mt-1">
                    {lang === 'vi'
                      ? 'AI gợi ý chủ đề & dàn ý để bạn tự nói 30–60s và chấm điểm.'
                      : 'AI suggests a topic & outline for a 30–60s free response with coaching.'}
                  </div>
                </button>
              </div>
            </div>

            {/* Chest selector */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider mb-2 flex items-center gap-1.5 opacity-80">
                <Layers className="w-3.5 h-3.5" />
                {lang === 'vi' ? 'Chọn rương từ vựng' : 'Select Vocabulary Chest'}
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedChest('ALL')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                    selectedChest === 'ALL'
                      ? `${accentBtnCls} border-transparent`
                      : `${subtleCardCls} hover:opacity-90`
                  }`}
                >
                  {lang === 'vi' ? `Tất cả (${vocabs.length})` : `All (${vocabs.length})`}
                </button>
                {availableChests.map((cat) => {
                  const cnt = vocabs.filter((v) => v.category === cat).length;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedChest(cat)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                        selectedChest === cat
                          ? `${accentBtnCls} border-transparent`
                          : `${subtleCardCls} hover:opacity-90`
                      }`}
                    >
                      {cat} ({cnt})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scope selector */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider mb-2 block opacity-80">
                {lang === 'vi' ? 'Ưu tiên nhóm từ' : 'Vocabulary Focus'}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  {
                    key: 'all' as const,
                    label: lang === 'vi' ? `Ngẫu nhiên (${filteredVocabs.length})` : `All (${filteredVocabs.length})`,
                  },
                  {
                    key: 'due' as const,
                    label: lang === 'vi' ? `Cần ôn (${dueCount})` : `Due (${dueCount})`,
                  },
                  {
                    key: 'error' as const,
                    label: lang === 'vi' ? `Hay sai (${errorCount})` : `Weak (${errorCount})`,
                  },
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setReviewScope(item.key)}
                    className={`px-3 py-2.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                      reviewScope === item.key
                        ? `${accentBtnCls} border-transparent`
                        : `${subtleCardCls} hover:opacity-90`
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Words per lesson */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider mb-2 block opacity-80">
                {lang === 'vi' ? 'Số từ mục tiêu mỗi bài nói' : 'Target words per topic'}
              </label>
              <div className="flex gap-2">
                {[3, 4, 5].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setWordsPerLesson(num)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      wordsPerLesson === num
                        ? `${accentBtnCls} border-transparent`
                        : `${subtleCardCls} hover:opacity-90`
                    }`}
                  >
                    {num} {lang === 'vi' ? 'từ' : 'words'}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerateLessons()}
              className={`w-full py-3.5 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer ${accentBtnCls}`}
            >
              <Sparkles className="w-4 h-4" />
              {practiceMode === 'passage'
                ? lang === 'vi'
                  ? 'Tạo 3 đoạn văn luyện nói với AI'
                  : 'Generate 3 AI Practice Passages'
                : lang === 'vi'
                ? 'Tạo 3 chủ đề luyện nói với AI'
                : 'Generate 3 AI Speaking Topics'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // LOADING PHASE
  if (phase === 'loading') {
    return (
      <div className={`max-w-2xl mx-auto p-12 rounded-3xl text-center shadow-sm ${cardCls}`}>
        <Loader2 className="w-10 h-10 mx-auto mb-4 animate-spin text-amber-500" />
        <h3 className="text-lg font-bold mb-1">
          {lang === 'vi' ? 'AI đang thiết kế bài luyện nói...' : 'AI is designing your speaking topics...'}
        </h3>
        <p className={`text-sm ${mutedTextCls}`}>
          {lang === 'vi'
            ? 'Đang ghép các từ vựng trong rương thành 3 tình huống giao tiếp thực tế.'
            : 'Grouping your chest vocabulary into 3 realistic short speaking scenarios.'}
        </p>
      </div>
    );
  }

  // PRACTICE PHASE — PASSAGE MODE
  if (practiceMode === 'passage') {
    if (!activePassage) return null;

    const targetWordNormalized = new Set(
      activePassage.targetWords.map((w) => w.word.toLowerCase())
    );

    const renderPassageText = () => {
      if (passageFeedback) {
        return (
          <p className="text-base sm:text-lg leading-relaxed font-medium">
            {passageFeedback.wordResults.map((item, idx) => {
              if (!item.isWord) return <span key={idx}>{item.token}</span>;
              return (
                <span
                  key={idx}
                  onClick={() => speak(item.token.replace(/[^a-zA-Z0-9'-]/g, ''), speechRate)}
                  title={lang === 'vi' ? 'Bấm để nghe phát âm từ này' : 'Click to hear word'}
                  className={`cursor-pointer rounded px-0.5 transition-colors ${
                    item.matched
                      ? item.isTarget
                        ? 'bg-emerald-500/25 text-emerald-400 font-bold underline decoration-emerald-400/60'
                        : 'text-emerald-500'
                      : item.isTarget
                      ? 'bg-rose-500/25 text-rose-400 font-bold underline decoration-rose-400/60'
                      : 'bg-rose-500/15 text-rose-400 underline decoration-dotted'
                  }`}
                >
                  {item.token}
                </span>
              );
            })}
          </p>
        );
      }

      // Highlight target words inside the passage before evaluation
      const tokens = activePassage.passageEn.match(/(\S+|\s+)/g) || [];
      return (
        <p className="text-base sm:text-lg leading-relaxed font-medium">
          {tokens.map((tok, idx) => {
            const clean = tok.toLowerCase().replace(/[^a-z0-9'-]/g, '');
            const matchedTarget = activePassage.targetWords.find(
              (tw) =>
                tw.word.toLowerCase() === clean ||
                targetWordNormalized.has(clean)
            );
            if (matchedTarget) {
              return (
                <span
                  key={idx}
                  onClick={() => speak(matchedTarget.word, speechRate)}
                  title={`${matchedTarget.word}: ${matchedTarget.meaning}`}
                  className={`cursor-pointer px-1 py-0.5 rounded-md font-bold underline decoration-dotted underline-offset-4 ${
                    usedTargetWordSet.has(matchedTarget.id)
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : theme === 'cinema'
                      ? 'bg-amber-500/20 text-amber-300'
                      : theme === 'retro'
                      ? 'bg-amber-200 text-amber-900'
                      : 'bg-sky-100 text-sky-700'
                  }`}
                >
                  {tok}
                </span>
              );
            }
            return <span key={idx}>{tok}</span>;
          })}
        </p>
      );
    };

    return (
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {passages.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPassage(idx)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  idx === activePassageIdx
                    ? `${accentBtnCls} border-transparent shadow-sm`
                    : `${cardCls} opacity-80 hover:opacity-100`
                }`}
              >
                {lang === 'vi' ? `Đoạn ${idx + 1}` : `Passage ${idx + 1}`}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleGenerateLessons()}
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${cardCls} hover:opacity-90`}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {lang === 'vi' ? 'Tạo 3 đoạn khác' : 'New Passages'}
            </button>
            <button
              type="button"
              onClick={() => {
                stopRecording();
                setPhase('setup');
              }}
              className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${cardCls} hover:opacity-90`}
            >
              {lang === 'vi' ? 'Cài đặt' : 'Setup'}
            </button>
          </div>
        </div>

        {/* Passage Card */}
        <div className={`p-5 sm:p-6 rounded-3xl shadow-sm space-y-4 ${cardCls}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-bold">{activePassage.titleEn}</h2>
              <p className={`text-xs mt-0.5 ${mutedTextCls}`}>{activePassage.titleVi}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Speed selector */}
              <div className={`flex items-center rounded-xl p-0.5 ${subtleCardCls}`}>
                {speedOptions
                  .filter((o) => o.value >= 0.75)
                  .map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSpeechRate(opt.value)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        speechRate === opt.value
                          ? accentBtnCls
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    >
                      {opt.value}x
                    </button>
                  ))}
              </div>
              <button
                type="button"
                onClick={() => speak(activePassage.passageEn, speechRate)}
                className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subtleCardCls} hover:opacity-90`}
              >
                <Volume2 className="w-4 h-4 text-sky-500" />
                {lang === 'vi' ? 'Nghe đoạn văn' : 'Listen'}
              </button>
            </div>
          </div>

          <div className={`p-4 sm:p-5 rounded-2xl ${subtleCardCls}`}>
            {renderPassageText()}
          </div>

          {/* Target review words inside passage */}
          <div>
            <div className="text-xs font-bold uppercase tracking-wider opacity-75 mb-2">
              {lang === 'vi'
                ? `Từ cần ôn trong đoạn (${usedTargetWordSet.size}/${activePassage.targetWords.length})`
                : `Review Words in Passage (${usedTargetWordSet.size}/${activePassage.targetWords.length})`}
            </div>
            <div className="flex flex-wrap gap-2">
              {activePassage.targetWords.map((w) => {
                const isUsed = usedTargetWordSet.has(w.id);
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => speak(w.word, speechRate)}
                    className={`px-3 py-1.5 rounded-xl text-xs border flex items-center gap-1.5 transition-all cursor-pointer ${
                      isUsed
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500 font-bold'
                        : `${subtleCardCls} hover:opacity-90`
                    }`}
                  >
                    {isUsed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <Circle className="w-3.5 h-3.5 opacity-50 shrink-0" />
                    )}
                    <span className="font-bold">{w.word}</span>
                    <span className="opacity-70">— {w.meaning}</span>
                    <Volume2 className="w-3 h-3 opacity-60 ml-0.5" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Translation & Tip toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPassageVi((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subtleCardCls}`}
            >
              {showPassageVi ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showPassageVi
                ? lang === 'vi'
                  ? 'Ẩn dịch tiếng Việt'
                  : 'Hide Translation'
                : lang === 'vi'
                ? 'Xem dịch tiếng Việt'
                : 'Show Translation'}
            </button>
          </div>

          {showPassageVi && (
            <div className={`p-3.5 rounded-2xl text-xs leading-relaxed ${subtleCardCls}`}>
              {activePassage.passageVi}
            </div>
          )}

          {activePassage.readingTipsVi && (
            <div className={`p-3 rounded-2xl text-xs flex items-start gap-2 ${subtleCardCls}`}>
              <Lightbulb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>{activePassage.readingTipsVi}</span>
            </div>
          )}
        </div>

        {/* Recording & Transcript Card */}
        <div className={`p-5 sm:p-6 rounded-3xl shadow-sm space-y-4 ${cardCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={isRecording ? stopRecording : startRecording}
                className={`px-4 py-2.5 rounded-2xl font-bold text-sm flex items-center gap-2 transition-all cursor-pointer shadow-sm ${
                  isRecording
                    ? 'bg-rose-500 hover:bg-rose-600 text-white animate-pulse'
                    : accentBtnCls
                }`}
              >
                {isRecording ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    {lang === 'vi' ? 'Dừng đọc' : 'Stop Reading'}
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    {lang === 'vi' ? 'Bấm để đọc theo' : 'Read Aloud'}
                  </>
                )}
              </button>
              <span className="text-xs font-mono font-bold opacity-75">
                {formatDuration(elapsedSec)}
              </span>
            </div>

            <button
              type="button"
              onClick={handleRetryLesson}
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subtleCardCls}`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {lang === 'vi' ? 'Đọc lại' : 'Reset'}
            </button>
          </div>

          <textarea
            rows={3}
            value={fullDisplayTranscript}
            onChange={(e) => {
              if (isRecording) stopRecording();
              setTranscript(e.target.value);
              setInterimText('');
            }}
            placeholder={
              lang === 'vi'
                ? 'Bấm "Bấm để đọc theo" và đọc to đoạn văn phía trên...'
                : 'Click "Read Aloud" and read the passage above...'
            }
            className={`w-full p-3.5 rounded-2xl text-sm outline-none resize-y border transition-colors ${
              theme === 'cinema'
                ? 'bg-[#0e0a07] border-amber-500/30 text-amber-100 placeholder:text-amber-200/35 focus:border-amber-400'
                : theme === 'retro'
                ? 'bg-[#faf4e8] border-amber-300 text-stone-900 placeholder:text-stone-400 focus:border-amber-600'
                : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-sky-500'
            }`}
          />

          <button
            type="button"
            disabled={evaluating || !fullDisplayTranscript.trim()}
            onClick={() => void handleEvaluate()}
            className={`w-full py-3 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${accentBtnCls}`}
          >
            <CheckCircle2 className="w-4 h-4" />
            {lang === 'vi' ? 'Kiểm tra độ chính xác khi đọc' : 'Check Reading Accuracy'}
          </button>
        </div>

        {/* Passage Feedback Card */}
        {passageFeedback && (
          <div className={`p-5 sm:p-6 rounded-3xl shadow-sm space-y-4 ${cardCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                  <Award className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">
                    {lang === 'vi' ? 'Kết quả luyện đọc đoạn văn' : 'Reading Accuracy Result'}
                  </h3>
                  <p className={`text-xs ${mutedTextCls}`}>
                    {lang === 'vi'
                      ? `Khớp ${passageFeedback.matchedWordsCount}/${passageFeedback.totalWordsCount} từ • Từ tô xanh = chuẩn, tô đỏ = bấm vào để nghe lại`
                      : `Matched ${passageFeedback.matchedWordsCount}/${passageFeedback.totalWordsCount} words • Green = matched, Red = click to listen`}
                  </p>
                </div>
              </div>

              <div className="text-3xl font-black text-emerald-500">
                {passageFeedback.accuracyScore}%
              </div>
            </div>

            <div className={`p-4 rounded-2xl text-sm leading-relaxed ${subtleCardCls}`}>
              {passageFeedback.feedbackVi}
            </div>
          </div>
        )}
      </div>
    );
  }

  // PRACTICE PHASE — TOPIC MODE
  if (!activeLesson) return null;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Top Bar: Topic Switcher + Back/Regenerate */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {lessons.map((l, idx) => (
            <button
              key={l.id}
              type="button"
              onClick={() => handleSelectLesson(idx)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                idx === activeLessonIdx
                  ? `${accentBtnCls} border-transparent shadow-sm`
                  : `${cardCls} opacity-80 hover:opacity-100`
              }`}
            >
              {lang === 'vi' ? `Chủ đề ${idx + 1}` : `Topic ${idx + 1}`}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleGenerateLessons()}
            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${cardCls} hover:opacity-90`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {lang === 'vi' ? 'Đổi bộ chủ đề khác' : 'New Topics'}
          </button>
          <button
            type="button"
            onClick={() => {
              stopRecording();
              setPhase('setup');
            }}
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${cardCls} hover:opacity-90`}
          >
            {lang === 'vi' ? 'Cài đặt' : 'Setup'}
          </button>
        </div>
      </div>

      {/* Topic & Target Words Card */}
      <div className={`p-5 sm:p-6 rounded-3xl shadow-sm space-y-4 ${cardCls}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold opacity-75 mb-1">
              <Clock className="w-3.5 h-3.5" />
              <span>
                {lang === 'vi'
                  ? `Mục tiêu: ~${activeLesson.targetDurationSec} giây`
                  : `Target: ~${activeLesson.targetDurationSec}s`}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold">{activeLesson.topicEn}</h2>
            <p className={`text-xs mt-0.5 ${mutedTextCls}`}>{activeLesson.topicVi}</p>
          </div>
          <button
            type="button"
            onClick={() => speak(activeLesson.promptEn)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subtleCardCls} hover:opacity-90`}
          >
            <Volume2 className="w-4 h-4 text-sky-500" />
            {lang === 'vi' ? 'Nghe đề bài' : 'Listen'}
          </button>
        </div>

        <div className={`p-4 rounded-2xl ${subtleCardCls}`}>
          <p className="text-sm font-medium leading-relaxed">{activeLesson.promptEn}</p>
          {activeLesson.promptVi && (
            <p className={`text-xs mt-1.5 ${mutedTextCls}`}>{activeLesson.promptVi}</p>
          )}
        </div>

        {/* Target Words Checklist */}
        <div>
          <div className="text-xs font-bold uppercase tracking-wider opacity-75 mb-2 flex items-center justify-between">
            <span>
              {lang === 'vi'
                ? `Từ vựng trong rương cần dùng (${usedTargetWordSet.size}/${activeLesson.targetWords.length})`
                : `Target Chest Words (${usedTargetWordSet.size}/${activeLesson.targetWords.length})`}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeLesson.targetWords.map((w) => {
              const isUsed = usedTargetWordSet.has(w.id);
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => speak(w.word)}
                  title={lang === 'vi' ? 'Bấm để nghe phát âm' : 'Click to hear pronunciation'}
                  className={`px-3 py-1.5 rounded-xl text-xs border flex items-center gap-1.5 transition-all cursor-pointer ${
                    isUsed
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500 font-bold'
                      : `${subtleCardCls} hover:opacity-90`
                  }`}
                >
                  {isUsed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 opacity-50 shrink-0" />
                  )}
                  <span className="font-bold">{w.word}</span>
                  <span className="opacity-70">— {w.meaning}</span>
                  <Volume2 className="w-3 h-3 opacity-60 ml-0.5" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Guiding Points & Sample Answer Toggles */}
        <div className="flex flex-wrap gap-2 pt-1">
          {activeLesson.guidingPoints.length > 0 && (
            <button
              type="button"
              onClick={() => setShowGuide((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subtleCardCls}`}
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
              {showGuide
                ? lang === 'vi'
                  ? 'Ẩn gợi ý dàn ý'
                  : 'Hide Outline'
                : lang === 'vi'
                ? 'Xem gợi ý dàn ý'
                : 'Show Outline'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSample((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subtleCardCls}`}
          >
            {showSample ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showSample
              ? lang === 'vi'
                ? 'Ẩn bài mẫu'
                : 'Hide Sample'
              : lang === 'vi'
              ? 'Xem bài nói mẫu'
              : 'Show Sample'}
          </button>
        </div>

        {showGuide && activeLesson.guidingPoints.length > 0 && (
          <div className={`p-3.5 rounded-2xl space-y-1.5 ${subtleCardCls}`}>
            <div className="text-xs font-bold opacity-80 flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
              {lang === 'vi' ? 'Gợi ý 3 ý nói nhanh:' : 'Quick 3-step outline:'}
            </div>
            <ul className="space-y-1 text-xs">
              {activeLesson.guidingPoints.map((gp, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="font-bold opacity-60">{idx + 1}.</span>
                  <div>
                    <span className="font-medium">{gp.en}</span>
                    {gp.vi && <span className={`block text-[11px] ${mutedTextCls}`}>{gp.vi}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {showSample && (
          <div className={`p-4 rounded-2xl space-y-2 ${subtleCardCls}`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-sky-500" />
                {lang === 'vi' ? 'Bài nói mẫu tham khảo' : 'Sample Spoken Answer'}
              </span>
              <button
                type="button"
                onClick={() => speak(activeLesson.sampleAnswer)}
                className="text-xs font-semibold text-sky-500 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                {lang === 'vi' ? 'Nghe mẫu' : 'Listen'}
              </button>
            </div>
            <p className="text-sm leading-relaxed">{activeLesson.sampleAnswer}</p>
            {activeLesson.sampleTranslation && (
              <p className={`text-xs ${mutedTextCls}`}>{activeLesson.sampleTranslation}</p>
            )}
          </div>
        )}
      </div>

      {/* Recording & Transcript Card */}
      <div className={`p-5 sm:p-6 rounded-3xl shadow-sm space-y-4 ${cardCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={isRecording ? stopRecording : startRecording}
              className={`px-4 py-2.5 rounded-2xl font-bold text-sm flex items-center gap-2 transition-all cursor-pointer shadow-sm ${
                isRecording
                  ? 'bg-rose-500 hover:bg-rose-600 text-white animate-pulse'
                  : accentBtnCls
              }`}
            >
              {isRecording ? (
                <>
                  <MicOff className="w-4 h-4" />
                  {lang === 'vi' ? 'Dừng ghi âm' : 'Stop Recording'}
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  {lang === 'vi' ? 'Bấm để nói' : 'Start Speaking'}
                </>
              )}
            </button>
            <span className="text-xs font-mono font-bold opacity-75">
              {formatDuration(elapsedSec)}
            </span>
          </div>

          <button
            type="button"
            onClick={handleRetryLesson}
            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${subtleCardCls}`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {lang === 'vi' ? 'Nói lại' : 'Reset'}
          </button>
        </div>

        {!speechSupported && (
          <div className="text-xs text-amber-500 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
            {lang === 'vi'
              ? 'Trình duyệt hiện tại chưa hỗ trợ Web Speech API. Bạn vẫn có thể gõ hoặc dán bài nói tiếng Anh vào ô bên dưới để AI chấm điểm.'
              : 'Web Speech API is unavailable in this browser. You can still type or paste your English response below for AI feedback.'}
          </div>
        )}

        <div>
          <label className="text-xs font-bold opacity-75 mb-1.5 block">
            {lang === 'vi'
              ? 'Nội dung bài nói của bạn (có thể chỉnh sửa trước khi chấm điểm):'
              : 'Your spoken transcript (editable before evaluation):'}
          </label>
          <textarea
            rows={4}
            value={fullDisplayTranscript}
            onChange={(e) => {
              if (isRecording) stopRecording();
              setTranscript(e.target.value);
              setInterimText('');
            }}
            placeholder={
              lang === 'vi'
                ? 'Bấm "Bấm để nói" rồi nói bằng tiếng Anh, hoặc gõ câu trả lời của bạn tại đây...'
                : 'Click "Start Speaking" and speak in English, or type your response here...'
            }
            className={`w-full p-3.5 rounded-2xl text-sm outline-none resize-y border transition-colors ${
              theme === 'cinema'
                ? 'bg-[#0e0a07] border-amber-500/30 text-amber-100 placeholder:text-amber-200/35 focus:border-amber-400'
                : theme === 'retro'
                ? 'bg-[#faf4e8] border-amber-300 text-stone-900 placeholder:text-stone-400 focus:border-amber-600'
                : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-sky-500'
            }`}
          />
        </div>

        <button
          type="button"
          disabled={evaluating || !fullDisplayTranscript.trim()}
          onClick={() => void handleEvaluate()}
          className={`w-full py-3 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${accentBtnCls}`}
        >
          {evaluating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {lang === 'vi' ? 'AI đang chấm điểm & góp ý...' : 'Evaluating your response...'}
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              {lang === 'vi' ? 'Chấm điểm & Góp ý AI' : 'Get AI Feedback & Score'}
            </>
          )}
        </button>
      </div>

      {/* AI Feedback Card */}
      {feedback && (
        <div className={`p-5 sm:p-6 rounded-3xl shadow-sm space-y-5 ${cardCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                <Award className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold">
                  {lang === 'vi' ? 'Đánh giá từ AI Coach' : 'AI Coach Evaluation'}
                </h3>
                <p className={`text-xs ${mutedTextCls}`}>
                  {lang === 'vi'
                    ? 'Nhận xét dựa trên từ vựng, độ tự nhiên và mức độ bám sát chủ đề'
                    : 'Scored on vocabulary usage, fluency, and topic relevance'}
                </p>
              </div>
            </div>

            <div className="text-right">
              <div className="text-3xl font-black text-emerald-500">
                {feedback.overallScore}
                <span className="text-sm font-semibold opacity-60">/100</span>
              </div>
            </div>
          </div>

          {/* Sub-scores */}
          <div className="grid grid-cols-3 gap-2.5">
            {[
              { label: lang === 'vi' ? 'Từ vựng' : 'Vocabulary', score: feedback.vocabScore },
              { label: lang === 'vi' ? 'Lưu loát' : 'Fluency', score: feedback.fluencyScore },
              { label: lang === 'vi' ? 'Đúng chủ đề' : 'Relevance', score: feedback.relevanceScore },
            ].map((s) => (
              <div key={s.label} className={`p-3 rounded-2xl text-center ${subtleCardCls}`}>
                <div className="text-lg font-extrabold">{s.score}%</div>
                <div className={`text-[11px] font-semibold ${mutedTextCls}`}>{s.label}</div>
              </div>
            ))}
          </div>

          {/* Feedback text */}
          <div className={`p-4 rounded-2xl ${subtleCardCls}`}>
            <div className="text-xs font-bold mb-1 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-sky-500" />
              {lang === 'vi' ? 'Nhận xét chi tiết' : 'Detailed Feedback'}
            </div>
            <p className="text-sm leading-relaxed">{feedback.feedbackVi}</p>
          </div>

          {/* Grammar Corrections */}
          {feedback.grammarCorrections.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider opacity-75">
                {lang === 'vi' ? 'Gợi ý sửa câu tự nhiên hơn' : 'Suggested Improvements'}
              </div>
              <div className="space-y-2">
                {feedback.grammarCorrections.map((c, idx) => (
                  <div key={idx} className={`p-3 rounded-2xl text-xs space-y-1 ${subtleCardCls}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="line-through text-rose-500">{c.original}</span>
                      <ArrowRight className="w-3 h-3 opacity-60" />
                      <span className="font-bold text-emerald-500">{c.corrected}</span>
                    </div>
                    {c.reasonVi && <p className={mutedTextCls}>{c.reasonVi}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Upgraded Response */}
          <div className={`p-4 rounded-2xl space-y-2 border-2 ${
            theme === 'cinema'
              ? 'bg-amber-500/5 border-amber-500/30'
              : theme === 'retro'
              ? 'bg-amber-100/50 border-amber-300'
              : 'bg-sky-50/70 border-sky-200'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                {lang === 'vi'
                  ? 'Phiên bản nói tự nhiên hơn (giữ nguyên ý của bạn)'
                  : 'Natural Upgraded Version'}
              </span>
              <button
                type="button"
                onClick={() => speak(feedback.improvedResponse)}
                className="text-xs font-bold text-sky-500 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                {lang === 'vi' ? 'Nghe & Nhại lại' : 'Listen & Shadow'}
              </button>
            </div>
            <p className="text-sm font-medium leading-relaxed">{feedback.improvedResponse}</p>
            {feedback.improvedTranslation && (
              <p className={`text-xs ${mutedTextCls}`}>{feedback.improvedTranslation}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
