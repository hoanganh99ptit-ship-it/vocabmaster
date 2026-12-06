import { useState, useEffect, useRef } from 'react';
import {
  BookOpen,
  LogOut,
  Menu,
  X,
  Flame,
  PlusCircle,
  Archive,
  HelpCircle,
  Keyboard,
  PenTool,
  Layers,
  BarChart3,
  ListTodo,
  Volume2,
  VolumeX,
  ChevronDown,
  GraduationCap,
  Settings,
  Mic,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { getStreakData, getTodoNotes } from '@/lib/storage';
import { isSoundEnabled, toggleSound } from '@/lib/soundEffects';
import { AuthModal } from './AuthModal';
import type { TabKey } from '@/lib/types';
import type { TranslationKey } from '@/lib/i18n';

interface HeaderProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
}

const TABS: {
  key: TabKey;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
  descriptionVi: string;
  descriptionEn: string;
}[] = [
  { key: 'add', labelKey: 'tabAdd', icon: PlusCircle, descriptionVi: 'Thêm từ vựng mới', descriptionEn: 'Add vocabulary' },
  { key: 'chest', labelKey: 'tabChest', icon: Archive, descriptionVi: 'Rương từ vựng cá nhân', descriptionEn: 'Vocabulary chest' },
  { key: 'quiz', labelKey: 'tabQuiz', icon: HelpCircle, descriptionVi: 'Luyện trắc nghiệm phản xạ', descriptionEn: 'Multiple choice quiz' },
  { key: 'typing', labelKey: 'tabTyping', icon: Keyboard, descriptionVi: 'Luyện gõ từ vựng', descriptionEn: 'Typing test' },
  { key: 'sentence', labelKey: 'tabSentence', icon: PenTool, descriptionVi: 'Luyện đặt câu ngữ pháp', descriptionEn: 'Sentence building' },
  { key: 'cloze', labelKey: 'tabCloze', icon: Layers, descriptionVi: 'Đục lỗ ngữ cảnh', descriptionEn: 'Cloze test' },
  { key: 'speaking', labelKey: 'tabSpeaking', icon: Mic, descriptionVi: 'Luyện nói ngắn với AI', descriptionEn: 'AI short speaking' },
  { key: 'todos', labelKey: 'tabTodos', icon: ListTodo, descriptionVi: 'Ghi chú việc cần làm', descriptionEn: 'Study to-do & notes' },
  { key: 'analytics', labelKey: 'tabAnalytics', icon: BarChart3, descriptionVi: 'Thống kê & Mục tiêu tuần', descriptionEn: 'Skill stats & weekly goals' },
];

const PRACTICE_KEYS: TabKey[] = ['quiz', 'typing', 'sentence', 'cloze', 'speaking'];

export function Header({ activeTab, onTabChange }: HeaderProps) {
  const { user, signOut } = useAuth();
  const { lang, toggleLang, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [practiceMenuOpen, setPracticeMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [sfxEnabled, setSfxEnabled] = useState(() => isSoundEnabled());
  const [pendingTodoCount, setPendingTodoCount] = useState(() => getTodoNotes().filter((n) => !n.completed).length);
  const practiceMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const streak = getStreakData();

  const practiceTabs = TABS.filter((tab) => PRACTICE_KEYS.includes(tab.key));
  const activePracticeTab = practiceTabs.find((tab) => tab.key === activeTab);
  const primaryTabs = TABS.filter((tab) => !PRACTICE_KEYS.includes(tab.key));

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (practiceMenuRef.current && !practiceMenuRef.current.contains(e.target as Node)) {
        setPracticeMenuOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPracticeMenuOpen(false);
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    const handleSfxChange = (e: Event) => {
      const ce = e as CustomEvent<{ enabled: boolean }>;
      setSfxEnabled(ce.detail?.enabled ?? isSoundEnabled());
    };
    const handleTodosChange = () => {
      setPendingTodoCount(getTodoNotes().filter((n) => !n.completed).length);
    };
    window.addEventListener('vocabmaster_sfx_toggle', handleSfxChange);
    window.addEventListener('vocabmaster_todos_updated', handleTodosChange);
    window.addEventListener('vocabmaster_sync_completed', handleTodosChange);
    return () => {
      window.removeEventListener('vocabmaster_sfx_toggle', handleSfxChange);
      window.removeEventListener('vocabmaster_todos_updated', handleTodosChange);
      window.removeEventListener('vocabmaster_sync_completed', handleTodosChange);
    };
  }, []);

  const handleToggleSound = () => {
    const next = toggleSound();
    setSfxEnabled(next);
  };

  const openAuth = (mode: 'login' | 'signup') => {
    setAuthMode(mode);
    setAuthOpen(true);
  };

  const handleSignOut = async () => {
    await signOut();
  };

  return (
    <>
      <header className={`sticky top-0 z-50 backdrop-blur-md border-b transition-colors duration-200 ${
        theme === 'cinema'
          ? 'bg-[#120e0b]/95 border-amber-500/30 text-amber-100 shadow-md shadow-black/50'
          : theme === 'retro'
          ? 'bg-[#fdfaf4]/95 border-[#ebd8c2] text-amber-950 shadow-2xs'
          : 'bg-white/95 border-slate-200/90 text-slate-800 shadow-2xs'
      }`}>
        <div className="max-w-[1440px] mx-auto px-2 sm:px-4">
          <div className="flex items-center justify-between h-16 gap-1 sm:gap-2">
            {/* Logo */}
            <div
              onClick={() => onTabChange('chest')}
              className="flex items-center gap-2 flex-shrink-0 cursor-pointer group"
              title="VocabMaster - Trang chủ"
            >
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform ${
                theme === 'cinema'
                  ? 'bg-gradient-to-br from-amber-500 to-yellow-600 text-stone-950 border border-amber-400/50 shadow-sm'
                  : theme === 'retro'
                  ? 'bg-gradient-to-br from-amber-600 to-amber-900 border border-amber-500/40 text-amber-100'
                  : 'bg-gradient-to-br from-sky-500 to-teal-500 text-white'
              }`}>
                <BookOpen className={`w-4 h-4 ${theme === 'cinema' ? 'text-stone-950' : 'text-white'}`} />
              </div>
              <span className={`text-base sm:text-lg font-bold tracking-tight block ${
                theme === 'cinema'
                  ? 'font-serif text-amber-200'
                  : theme === 'retro'
                  ? 'font-serif text-amber-950'
                  : 'text-slate-800'
              }`}>
                VocabMaster
              </span>
            </div>

            {/* Desktop Tabs: 4 primary tabs + Practice dropdown = 5 compact items */}
            <nav className="hidden lg:flex items-center gap-1 xl:gap-1.5 flex-1 justify-center px-1">
              {primaryTabs.slice(0, 2).map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => onTabChange(tab.key)}
                    title={lang === 'vi' ? tab.descriptionVi : tab.descriptionEn}
                    className={`flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl text-xs xl:text-sm font-semibold whitespace-nowrap transition-all duration-150 shrink-0 select-none cursor-pointer ${
                      isActive
                        ? (theme === 'cinema'
                            ? 'bg-gradient-to-r from-amber-600 to-amber-700 text-stone-950 border border-amber-400 font-black shadow-sm'
                            : theme === 'retro'
                            ? 'bg-amber-200/90 text-amber-950 border border-amber-300 font-bold shadow-2xs'
                            : 'bg-sky-50 text-sky-700 shadow-xs border border-sky-200/80 font-bold')
                        : (theme === 'cinema'
                            ? 'text-amber-200/80 hover:text-amber-100 hover:bg-[#221a14]'
                            : theme === 'retro'
                            ? 'text-stone-700 hover:text-stone-950 hover:bg-amber-100/70'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80')
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${
                      isActive
                        ? (theme === 'cinema' ? 'text-stone-950' : theme === 'retro' ? 'text-amber-800' : 'text-sky-600')
                        : (theme === 'cinema' ? 'text-amber-400/80' : theme === 'retro' ? 'text-amber-700/60' : 'text-slate-400')
                    }`} />
                    <span>{t(tab.labelKey)}</span>
                  </button>
                );
              })}

              {/* Practice Dropdown (Quiz, Typing, Sentence, Cloze) */}
              <div className="relative" ref={practiceMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setPracticeMenuOpen((prev) => !prev);
                    setUserMenuOpen(false);
                  }}
                  aria-expanded={practiceMenuOpen}
                  aria-haspopup="menu"
                  className={`flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl text-xs xl:text-sm font-semibold whitespace-nowrap transition-all duration-150 shrink-0 select-none cursor-pointer ${
                    activePracticeTab
                      ? (theme === 'cinema'
                          ? 'bg-gradient-to-r from-amber-600 to-amber-700 text-stone-950 border border-amber-400 font-black shadow-sm'
                          : theme === 'retro'
                          ? 'bg-amber-200/90 text-amber-950 border border-amber-300 font-bold shadow-2xs'
                          : 'bg-sky-50 text-sky-700 shadow-xs border border-sky-200/80 font-bold')
                      : (theme === 'cinema'
                          ? 'text-amber-200/80 hover:text-amber-100 hover:bg-[#221a14]'
                          : theme === 'retro'
                          ? 'text-stone-700 hover:text-stone-950 hover:bg-amber-100/70'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80')
                  }`}
                >
                  {activePracticeTab ? (
                    <activePracticeTab.icon className={`w-4 h-4 shrink-0 ${
                      theme === 'cinema' ? 'text-stone-950' : theme === 'retro' ? 'text-amber-800' : 'text-sky-600'
                    }`} />
                  ) : (
                    <GraduationCap className={`w-4 h-4 shrink-0 ${
                      theme === 'cinema' ? 'text-amber-400/80' : theme === 'retro' ? 'text-amber-700/60' : 'text-slate-400'
                    }`} />
                  )}
                  <span>
                    {activePracticeTab
                      ? t(activePracticeTab.labelKey)
                      : (lang === 'vi' ? 'Luyện tập' : 'Practice')}
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${practiceMenuOpen ? 'rotate-180' : ''}`} />
                </button>

                {practiceMenuOpen && (
                  <div
                    role="menu"
                    className={`absolute left-0 mt-2 w-64 rounded-2xl border p-1.5 shadow-xl z-50 ${
                      theme === 'cinema'
                        ? 'bg-[#18120e] border-amber-500/30 text-amber-100 shadow-black/70'
                        : theme === 'retro'
                        ? 'bg-[#fdfaf4] border-[#ebd8c2] text-amber-950'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    {practiceTabs.map((tab) => {
                      const Icon = tab.icon;
                      const isActive = activeTab === tab.key;
                      return (
                        <button
                          key={tab.key}
                          role="menuitem"
                          onClick={() => {
                            onTabChange(tab.key);
                            setPracticeMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                            isActive
                              ? (theme === 'cinema'
                                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                                  : theme === 'retro'
                                  ? 'bg-amber-200/70 text-amber-950'
                                  : 'bg-sky-50 text-sky-700')
                              : (theme === 'cinema'
                                  ? 'hover:bg-[#241b15] text-amber-100/90'
                                  : theme === 'retro'
                                  ? 'hover:bg-amber-100/70 text-stone-700'
                                  : 'hover:bg-slate-50 text-slate-700')
                          }`}
                        >
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            isActive
                              ? (theme === 'cinema' ? 'bg-amber-500 text-stone-950' : theme === 'retro' ? 'bg-amber-300 text-amber-950' : 'bg-sky-100 text-sky-600')
                              : (theme === 'cinema' ? 'bg-amber-500/10 text-amber-400' : theme === 'retro' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500')
                          }`}>
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold leading-tight">{t(tab.labelKey)}</div>
                            <div className={`text-[11px] leading-tight mt-0.5 truncate ${
                              theme === 'cinema' ? 'text-amber-300/60' : 'text-slate-400'
                            }`}>
                              {lang === 'vi' ? tab.descriptionVi : tab.descriptionEn}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {primaryTabs.slice(2).map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => onTabChange(tab.key)}
                    title={lang === 'vi' ? tab.descriptionVi : tab.descriptionEn}
                    className={`flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl text-xs xl:text-sm font-semibold whitespace-nowrap transition-all duration-150 shrink-0 select-none cursor-pointer ${
                      isActive
                        ? (theme === 'cinema'
                            ? 'bg-gradient-to-r from-amber-600 to-amber-700 text-stone-950 border border-amber-400 font-black shadow-sm'
                            : theme === 'retro'
                            ? 'bg-amber-200/90 text-amber-950 border border-amber-300 font-bold shadow-2xs'
                            : 'bg-sky-50 text-sky-700 shadow-xs border border-sky-200/80 font-bold')
                        : (theme === 'cinema'
                            ? 'text-amber-200/80 hover:text-amber-100 hover:bg-[#221a14]'
                            : theme === 'retro'
                            ? 'text-stone-700 hover:text-stone-950 hover:bg-amber-100/70'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80')
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${
                      isActive
                        ? (theme === 'cinema' ? 'text-stone-950' : theme === 'retro' ? 'text-amber-800' : 'text-sky-600')
                        : (theme === 'cinema' ? 'text-amber-400/80' : theme === 'retro' ? 'text-amber-700/60' : 'text-slate-400')
                    }`} />
                    <span>{t(tab.labelKey)}</span>
                    {tab.key === 'todos' && pendingTodoCount > 0 && (
                      <span className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold leading-tight ${
                        isActive
                          ? (theme === 'cinema' ? 'bg-stone-950/20 text-stone-950' : 'bg-sky-600 text-white')
                          : (theme === 'cinema' ? 'bg-amber-500/25 text-amber-300' : 'bg-sky-100 text-sky-700')
                      }`}>
                        {pendingTodoCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Right side actions: Streak + Account/Settings Popover */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Daily Streak Badge: Always visible and compact */}
              <button
                onClick={() => onTabChange('analytics')}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer shrink-0 ${
                  theme === 'cinema'
                    ? 'bg-[#18130e] border-amber-500/40 text-amber-300 hover:border-amber-400 hover:shadow-xs'
                    : 'bg-gradient-to-r from-amber-50 to-orange-50 border-amber-200 text-amber-900 hover:border-amber-300 hover:shadow-xs'
                }`}
                title={lang === 'vi' ? `Chuỗi học tập: ${streak.currentStreak} ngày liên tiếp!` : `Study streak: ${streak.currentStreak} days in a row!`}
              >
                <Flame className={`w-3.5 h-3.5 ${streak.currentStreak > 0 ? (theme === 'cinema' ? 'text-amber-400 fill-amber-400' : 'text-orange-500 fill-orange-500') : 'text-slate-400'}`} />
                <span className={`text-xs font-bold ${theme === 'cinema' ? 'text-amber-300' : 'text-orange-700'}`}>{streak.currentStreak}</span>
              </button>

              {/* Desktop Settings + Account Dropdown */}
              <div className="hidden sm:flex items-center gap-1.5 shrink-0 relative" ref={userMenuRef}>
                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen((prev) => !prev);
                      setPracticeMenuOpen(false);
                    }}
                    aria-expanded={userMenuOpen}
                    aria-haspopup="menu"
                    title={user.email || ''}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-xl border transition-all cursor-pointer shrink-0 ${
                      theme === 'cinema'
                        ? 'bg-[#18130e] border-amber-500/30 text-amber-200 hover:border-amber-400'
                        : theme === 'retro'
                        ? 'bg-amber-100/70 border-amber-300/80 text-amber-950 hover:bg-amber-100'
                        : 'bg-slate-100/90 border-slate-200/80 text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shadow-2xs ${
                      theme === 'cinema'
                        ? 'bg-gradient-to-br from-amber-500 to-yellow-600 text-stone-950 font-black'
                        : 'bg-gradient-to-br from-teal-400 to-sky-500 text-white'
                    }`}>
                      {user.email?.[0]?.toUpperCase() || 'U'}
                    </div>
                    <ChevronDown className={`w-3.5 h-3.5 opacity-75 transition-transform duration-150 ${userMenuOpen ? 'rotate-180' : ''}`} />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen((prev) => !prev);
                        setPracticeMenuOpen(false);
                      }}
                      aria-expanded={userMenuOpen}
                      aria-haspopup="menu"
                      title={lang === 'vi' ? 'Cài đặt giao diện & âm thanh' : 'Appearance & sound settings'}
                      className={`p-2 rounded-xl border transition-colors cursor-pointer shrink-0 ${
                        theme === 'cinema'
                          ? 'bg-[#18130e] border-amber-500/30 text-amber-200 hover:border-amber-400'
                          : theme === 'retro'
                          ? 'bg-amber-100/70 border-amber-300/80 text-amber-900 hover:bg-amber-100'
                          : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200/70'
                      }`}
                    >
                      <Settings className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => openAuth('login')}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        theme === 'cinema'
                          ? 'text-amber-200 hover:bg-[#201812]'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {t('login')}
                    </button>
                    <button
                      onClick={() => openAuth('signup')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all shadow-xs cursor-pointer ${
                        theme === 'cinema'
                          ? 'bg-gradient-to-r from-amber-500 to-yellow-600 text-stone-950 font-bold hover:from-amber-400 hover:to-yellow-500'
                          : 'text-white bg-gradient-to-r from-sky-500 to-teal-500 hover:from-sky-600 hover:to-teal-600'
                      }`}
                    >
                      {t('signUp')}
                    </button>
                  </>
                )}

                {userMenuOpen && (
                  <div
                    role="menu"
                    className={`absolute right-0 top-full mt-2 w-64 rounded-2xl border p-2 shadow-xl z-50 space-y-1 ${
                      theme === 'cinema'
                        ? 'bg-[#18120e] border-amber-500/30 text-amber-100 shadow-black/70'
                        : theme === 'retro'
                        ? 'bg-[#fdfaf4] border-[#ebd8c2] text-amber-950'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    {user && (
                      <div className={`px-2.5 py-2 mb-1 rounded-xl border-b ${
                        theme === 'cinema' ? 'border-amber-500/20 bg-[#221912]' : theme === 'retro' ? 'border-amber-200/70 bg-amber-50/80' : 'border-slate-100 bg-slate-50'
                      }`}>
                        <div className={`text-[10px] uppercase tracking-wider font-semibold ${
                          theme === 'cinema' ? 'text-amber-400/70' : 'text-slate-400'
                        }`}>
                          {lang === 'vi' ? 'Tài khoản' : 'Account'}
                        </div>
                        <div className="text-xs font-semibold truncate mt-0.5">{user.email}</div>
                      </div>
                    )}

                    {/* Theme Switcher */}
                    <button
                      type="button"
                      onClick={toggleTheme}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        theme === 'cinema'
                          ? 'hover:bg-[#241b15] text-amber-100'
                          : theme === 'retro'
                          ? 'hover:bg-amber-100/70 text-amber-950'
                          : 'hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span>{theme === 'cinema' ? '🎞️' : theme === 'retro' ? '📜' : '☀️'}</span>
                        <span>{lang === 'vi' ? 'Giao diện' : 'Theme'}</span>
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[11px] font-mono ${
                        theme === 'cinema' ? 'bg-amber-500/20 text-amber-300' : theme === 'retro' ? 'bg-amber-200/80 text-amber-900' : 'bg-slate-200/80 text-slate-700'
                      }`}>
                        {theme === 'cinema' ? 'Tối (35mm)' : theme === 'retro' ? 'Paper' : 'Modern'}
                      </span>
                    </button>

                    {/* Sound Effects Toggle */}
                    <button
                      type="button"
                      onClick={handleToggleSound}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        theme === 'cinema'
                          ? 'hover:bg-[#241b15] text-amber-100'
                          : theme === 'retro'
                          ? 'hover:bg-amber-100/70 text-amber-950'
                          : 'hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        {sfxEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-500" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
                        <span>{lang === 'vi' ? 'Âm thanh (SFX)' : 'Sound (SFX)'}</span>
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[11px] font-mono ${
                        sfxEnabled
                          ? (theme === 'cinema' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-emerald-100 text-emerald-700')
                          : (theme === 'cinema' ? 'bg-stone-800 text-stone-400' : 'bg-slate-200 text-slate-500')
                      }`}>
                        {sfxEnabled ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    {/* Language Toggle */}
                    <button
                      type="button"
                      onClick={toggleLang}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        theme === 'cinema'
                          ? 'hover:bg-[#241b15] text-amber-100'
                          : theme === 'retro'
                          ? 'hover:bg-amber-100/70 text-amber-950'
                          : 'hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span>{lang === 'en' ? '🇬🇧' : '🇻🇳'}</span>
                        <span>{lang === 'vi' ? 'Ngôn ngữ' : 'Language'}</span>
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[11px] font-mono uppercase ${
                        theme === 'cinema' ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-200/80 text-slate-700'
                      }`}>
                        {lang}
                      </span>
                    </button>

                    {user && (
                      <div className={`pt-1 mt-1 border-t ${
                        theme === 'cinema' ? 'border-amber-500/20' : 'border-slate-100'
                      }`}>
                        <button
                          type="button"
                          onClick={async () => {
                            setUserMenuOpen(false);
                            await handleSignOut();
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>{t('logout')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Mobile menu button */}
              <button
                onClick={() => setMobileOpen(!mobileOpen)}
                className={`lg:hidden p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
                  theme === 'cinema'
                    ? 'text-amber-300 hover:bg-[#221a14] border border-amber-500/30'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
                aria-label="Toggle navigation menu"
              >
                {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile menu (Fully styled for Dark Mode / Cinema / Retro / Light) */}
        {mobileOpen && (
          <div className={`lg:hidden border-t shadow-2xl transition-colors animate-fade-in ${
            theme === 'cinema'
              ? 'bg-[#15100c] border-amber-500/30 text-amber-100'
              : theme === 'retro'
              ? 'bg-[#faf5ed] border-amber-200/80 text-stone-900'
              : 'bg-white border-slate-200 text-slate-800'
          }`}>
            <div className="px-4 py-3 space-y-3">
              {/* Quick Preferences Bar inside Mobile Menu */}
              <div className={`flex items-center justify-between pb-3 border-b ${
                theme === 'cinema' ? 'border-amber-500/20' : 'border-slate-200/80'
              }`}>
                {/* Theme Selector Button */}
                <button
                  onClick={toggleTheme}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                    theme === 'cinema'
                      ? 'bg-[#201812] text-amber-300 border-amber-500/40'
                      : theme === 'retro'
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  <span>{theme === 'cinema' ? '🎞️' : theme === 'retro' ? '📜' : '☀️'}</span>
                  <span>{theme === 'cinema' ? 'Giao diện: Tối 35mm' : theme === 'retro' ? 'Giao diện: Retro Paper' : 'Giao diện: Hiện đại'}</span>
                </button>

                {/* Language Switch Button */}
                <button
                  onClick={toggleLang}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                    theme === 'cinema'
                      ? 'bg-[#201812] text-amber-200 border-amber-500/40'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  <span>{lang === 'en' ? '🇬🇧 EN' : '🇻🇳 VI'}</span>
                </button>

                {/* Sound Effects Mobile Toggle */}
                <button
                  type="button"
                  onClick={handleToggleSound}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                    sfxEnabled
                      ? (theme === 'cinema' ? 'bg-[#201812] text-amber-300 border-amber-500/50' : 'bg-emerald-50 text-emerald-700 border-emerald-200')
                      : (theme === 'cinema' ? 'bg-[#140f0c] text-stone-500 border-stone-800' : 'bg-slate-100 text-slate-500 border-slate-200')
                  }`}
                >
                  {sfxEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-500" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
                  <span>{sfxEnabled ? 'Âm thanh: BẬT' : 'Âm thanh: TẮT'}</span>
                </button>
              </div>

              {/* Navigation Links with 2-line clean native layout (Title + Subtitle) */}
              <nav className="space-y-1.5">
                {TABS.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      onClick={() => {
                        onTabChange(tab.key);
                        setMobileOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                        isActive
                          ? (theme === 'cinema'
                              ? 'bg-gradient-to-r from-amber-600 to-amber-700 text-stone-950 font-black border border-amber-400 shadow-sm'
                              : theme === 'retro'
                              ? 'bg-amber-200/90 text-amber-950 font-bold border border-amber-300 shadow-2xs'
                              : 'bg-sky-50 text-sky-700 font-bold border border-sky-100')
                          : (theme === 'cinema'
                              ? 'text-amber-200/90 hover:bg-[#221a14] hover:text-amber-100'
                              : theme === 'retro'
                              ? 'text-stone-700 hover:bg-amber-100/60'
                              : 'text-slate-600 hover:bg-slate-50')
                      }`}
                    >
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isActive
                          ? (theme === 'cinema' ? 'bg-stone-950/20 text-stone-950' : 'bg-sky-100 text-sky-700')
                          : (theme === 'cinema' ? 'bg-amber-500/10 text-amber-400' : 'bg-slate-100 text-slate-500')
                      }`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="flex flex-col text-left flex-1 min-w-0">
                        <span className="text-sm font-bold leading-tight">{t(tab.labelKey)}</span>
                        <span className={`text-[11px] leading-tight mt-0.5 ${
                          isActive
                            ? (theme === 'cinema' ? 'text-stone-950/80 font-medium' : 'text-sky-800')
                            : (theme === 'cinema' ? 'text-amber-400/60 font-mono' : 'text-slate-400')
                        }`}>
                          {lang === 'vi' ? tab.descriptionVi : tab.descriptionEn}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </nav>

              {/* Mobile Auth Profile / Buttons */}
              {!user ? (
                <div className={`pt-3 border-t flex gap-2 ${theme === 'cinema' ? 'border-amber-500/20' : 'border-slate-100'}`}>
                  <button
                    onClick={() => { openAuth('login'); setMobileOpen(false); }}
                    className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      theme === 'cinema'
                        ? 'bg-[#201812] text-amber-200 border border-amber-500/30 hover:bg-[#2a2018]'
                        : 'text-slate-600 bg-slate-100 hover:bg-slate-200'
                    }`}
                  >
                    {t('login')}
                  </button>
                  <button
                    onClick={() => { openAuth('signup'); setMobileOpen(false); }}
                    className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all shadow-xs ${
                      theme === 'cinema'
                        ? 'bg-gradient-to-r from-amber-500 to-yellow-600 text-stone-950 font-bold border border-amber-400/50 hover:from-amber-400 hover:to-yellow-500'
                        : 'text-white bg-gradient-to-r from-sky-500 to-teal-500'
                    }`}
                  >
                    {t('signUp')}
                  </button>
                </div>
              ) : (
                <div className={`pt-3 border-t flex items-center justify-between px-3.5 py-2.5 rounded-xl ${
                  theme === 'cinema' ? 'border-amber-500/20 bg-[#1c1510]' : 'border-slate-100 bg-slate-50'
                }`}>
                  <div className="flex items-center gap-2.5 truncate flex-1 min-w-0 mr-2">
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                      theme === 'cinema'
                        ? 'bg-gradient-to-br from-amber-500 to-yellow-600 text-stone-950 font-black'
                        : 'bg-gradient-to-br from-teal-400 to-sky-500 text-white'
                    }`}>
                      {user.email?.[0]?.toUpperCase() || 'U'}
                    </div>
                    <div className="truncate">
                      <span className={`text-xs block truncate ${theme === 'cinema' ? 'text-amber-200 font-mono' : 'text-slate-700 font-medium'}`}>
                        {user.email}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      setMobileOpen(false);
                      await handleSignOut();
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-rose-500 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 transition-colors shrink-0 cursor-pointer"
                    title={t('logout')}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t('logout')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      <AuthModal open={authOpen} initialMode={authMode} onClose={() => setAuthOpen(false)} />
    </>
  );
}

