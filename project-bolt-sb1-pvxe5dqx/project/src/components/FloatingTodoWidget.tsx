import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Pin,
  X,
  Minus,
  Maximize2,
  CheckCircle2,
  Circle,
  Plus,
  ExternalLink,
  Calendar,
  PictureInPicture2,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import {
  getTodoNotes,
  createTodoNote,
  updateTodoNote,
} from '@/lib/storage';
import type { TodoNote, TodoPriority } from '@/lib/types';

export const TODO_WIDGET_PINNED_KEY = 'vocabmaster_todo_widget_pinned';
export const TODO_WIDGET_EVENT = 'vocabmaster_todo_widget_toggle';
export const TODO_PIP_OPEN_EVENT = 'vocabmaster_todo_pip_open';

interface DocumentPictureInPictureAPI {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  window?: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureAPI;
  }
}

export function isTodoWidgetPinned(): boolean {
  try {
    return localStorage.getItem(TODO_WIDGET_PINNED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setTodoWidgetPinned(pinned: boolean): void {
  try {
    localStorage.setItem(TODO_WIDGET_PINNED_KEY, pinned ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent(TODO_WIDGET_EVENT, { detail: { pinned } }));
  } catch {
    // ignore storage errors
  }
}

export function isDocumentPipSupported(): boolean {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}

export function triggerOpenTodoPip(): void {
  window.dispatchEvent(new CustomEvent(TODO_PIP_OPEN_EVENT));
}

function copyStylesToPipWindow(pipWin: Window): void {
  const targetHead = pipWin.document.head;
  Array.from(document.styleSheets).forEach((styleSheet) => {
    try {
      const cssRules = Array.from(styleSheet.cssRules)
        .map((rule) => rule.cssText)
        .join('');
      const style = pipWin.document.createElement('style');
      style.textContent = cssRules;
      targetHead.appendChild(style);
    } catch {
      if (styleSheet.href) {
        const link = pipWin.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = styleSheet.href;
        targetHead.appendChild(link);
      }
    }
  });
}

const PRIORITY_ORDER: Record<TodoPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

interface FloatingTodoWidgetProps {
  onOpenTodos: () => void;
}

export function FloatingTodoWidget({ onOpenTodos }: FloatingTodoWidgetProps) {
  const { lang } = useLanguage();
  const { theme } = useTheme();
  const [pinned, setPinned] = useState<boolean>(() => isTodoWidgetPinned());
  const [minimized, setMinimized] = useState<boolean>(false);
  const [showCompleted, setShowCompleted] = useState<boolean>(false);
  const [quickTitle, setQuickTitle] = useState<string>('');
  const [todos, setTodos] = useState<TodoNote[]>(() => getTodoNotes());
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const pipExpandedSizeRef = useRef<{ width: number; height: number } | null>(null);

  const openPipWindow = async () => {
    if (!isDocumentPipSupported() || !window.documentPictureInPicture) return;
    if (pipWindow && !pipWindow.closed) {
      pipWindow.focus();
      return;
    }
    try {
      const initialWidth = minimized ? 150 : 340;
      const initialHeight = minimized ? 32 : 480;
      const win = await window.documentPictureInPicture.requestWindow({
        width: initialWidth,
        height: initialHeight,
      });
      if (!minimized) {
        pipExpandedSizeRef.current = null;
      }
      win.document.title = lang === 'vi' ? 'Việc cần làm - VocabMaster' : 'To-Do - VocabMaster';
      copyStylesToPipWindow(win);
      win.document.body.style.margin = '0';
      win.document.body.style.overflow = 'hidden';
      win.addEventListener('pagehide', () => {
        setPipWindow(null);
      });
      setPipWindow(win);
    } catch {
      // User gesture required or browser blocked PiP — fallback to in-page widget
    }
  };

  useEffect(() => {
    const refreshTodos = () => setTodos(getTodoNotes());
    const handleWidgetToggle = (e: Event) => {
      const ce = e as CustomEvent<{ pinned?: boolean }>;
      const nextPinned = ce.detail?.pinned ?? isTodoWidgetPinned();
      setPinned(nextPinned);
      if (!nextPinned && pipWindow && !pipWindow.closed) {
        pipWindow.close();
        setPipWindow(null);
      }
    };
    const handleOpenPip = () => {
      void openPipWindow();
    };

    window.addEventListener('vocabmaster_todos_updated', refreshTodos);
    window.addEventListener('vocabmaster_sync_completed', refreshTodos);
    window.addEventListener(TODO_WIDGET_EVENT, handleWidgetToggle);
    window.addEventListener(TODO_PIP_OPEN_EVENT, handleOpenPip);

    return () => {
      window.removeEventListener('vocabmaster_todos_updated', refreshTodos);
      window.removeEventListener('vocabmaster_sync_completed', refreshTodos);
      window.removeEventListener(TODO_WIDGET_EVENT, handleWidgetToggle);
      window.removeEventListener(TODO_PIP_OPEN_EVENT, handleOpenPip);
    };
  }, [pipWindow, lang]);

  const todayStr = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const pendingCount = useMemo(
    () => todos.filter((t) => !t.completed).length,
    [todos]
  );

  const visibleTodos = useMemo(() => {
    return todos
      .filter((item) => (showCompleted ? true : !item.completed))
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        if (PRIORITY_ORDER[a.priority] !== PRIORITY_ORDER[b.priority]) {
          return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        }
        return b.createdAt - a.createdAt;
      });
  }, [todos, showCompleted]);

  if (!pinned) return null;

  const handleToggleComplete = (item: TodoNote) => {
    const next = updateTodoNote(item.id, { completed: !item.completed });
    setTodos(next);
  };

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    const next = createTodoNote({
      title: trimmed,
      priority: 'medium',
      category: 'other',
      dueDate: todayStr,
    });
    setTodos(next);
    setQuickTitle('');
  };

  const handleUnpin = () => {
    if (pipWindow && !pipWindow.closed) {
      pipWindow.close();
      setPipWindow(null);
    }
    setTodoWidgetPinned(false);
  };

  const handleToggleMinimize = () => {
    const nextMinimized = !minimized;
    if (pipWindow && !pipWindow.closed) {
      try {
        const chromeWidth = Math.max(0, pipWindow.outerWidth - pipWindow.innerWidth);
        const chromeHeight = Math.max(0, pipWindow.outerHeight - pipWindow.innerHeight);
        if (nextMinimized) {
          pipExpandedSizeRef.current = {
            width: pipWindow.outerWidth,
            height: pipWindow.outerHeight,
          };
          pipWindow.resizeTo(150 + chromeWidth, 28 + chromeHeight);
        } else {
          const target = pipExpandedSizeRef.current ?? {
            width: 340 + chromeWidth,
            height: 480 + chromeHeight,
          };
          pipWindow.resizeTo(target.width, target.height);
        }
      } catch {
        // Ignore resize restrictions from browser/OS
      }
    }
    setMinimized(nextMinimized);
  };

  const priorityDotCls = (p: TodoPriority) => {
    if (p === 'high') return 'bg-rose-500';
    if (p === 'medium') return 'bg-amber-500';
    return 'bg-emerald-500';
  };

  const shellCls =
    theme === 'cinema'
      ? 'bg-[#16110d] border-amber-500/35 text-amber-100'
      : theme === 'retro'
      ? 'bg-[#fffdf8] border-amber-300 text-amber-950'
      : 'bg-white border-slate-200 text-slate-800';

  const headerCls =
    theme === 'cinema'
      ? 'border-amber-500/20 bg-[#1d150f]'
      : theme === 'retro'
      ? 'border-amber-200 bg-amber-50/90'
      : 'border-slate-100 bg-slate-50/90';

  const inputCls =
    theme === 'cinema'
      ? 'bg-[#0e0a07] border-amber-500/30 text-amber-100 placeholder:text-amber-200/40 focus:border-amber-400'
      : theme === 'retro'
      ? 'bg-[#faf4e8] border-amber-300 text-stone-900 placeholder:text-stone-400 focus:border-amber-600'
      : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-sky-500';

  const isInPip = Boolean(pipWindow && !pipWindow.closed);

  const widgetBody = (
    <aside
      aria-label={lang === 'vi' ? 'Danh sách việc cần làm đã ghim' : 'Pinned to-do list'}
      className={
        isInPip
          ? `w-full h-screen flex flex-col ${shellCls}`
          : `fixed right-3 sm:right-4 top-20 z-40 backdrop-blur-md rounded-2xl border shadow-2xl transition-all duration-200 overflow-hidden ${shellCls} ${
              minimized ? 'w-auto' : 'w-72 sm:w-80'
            }`
      }
    >
      {/* Widget Header */}
      <div
        ref={headerRef}
        className={`flex items-center justify-between ${
          minimized
            ? 'gap-1.5 px-2 py-1'
            : 'gap-2 px-3 py-2.5 border-b'
        } shrink-0 ${isInPip && minimized ? 'flex-1' : ''} ${headerCls}`}
      >
        <div
          onClick={minimized ? handleToggleMinimize : undefined}
          title={
            minimized
              ? lang === 'vi'
                ? 'Nhấn để mở rộng'
                : 'Click to expand'
              : undefined
          }
          className={`flex items-center min-w-0 ${
            minimized ? 'gap-1.5 cursor-pointer' : 'gap-2'
          }`}
        >
          <Pin
            className={`${minimized ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0 ${
              theme === 'cinema'
                ? 'text-amber-400'
                : theme === 'retro'
                ? 'text-amber-700'
                : 'text-sky-600'
            }`}
          />
          {!minimized && (
            <span className="text-xs font-bold truncate">
              {lang === 'vi' ? 'Việc cần làm' : 'To-Do'}
            </span>
          )}
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
              theme === 'cinema'
                ? 'bg-amber-500/25 text-amber-300'
                : theme === 'retro'
                ? 'bg-amber-200 text-amber-900'
                : 'bg-sky-100 text-sky-700'
            }`}
          >
            {pendingCount}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {!isInPip && !minimized && isDocumentPipSupported() && (
            <button
              type="button"
              onClick={() => void openPipWindow()}
              title={
                lang === 'vi'
                  ? 'Tách cửa sổ nổi trên mọi tab trình duyệt'
                  : 'Pop out floating window across all browser tabs'
              }
              className={`p-1 rounded-lg transition-colors cursor-pointer ${
                theme === 'cinema'
                  ? 'text-amber-300 hover:bg-amber-500/15'
                  : theme === 'retro'
                  ? 'text-amber-800 hover:bg-amber-200/70'
                  : 'text-sky-600 hover:bg-sky-100'
              }`}
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
            </button>
          )}
          {!minimized && (
            <button
              type="button"
              onClick={() => {
                window.focus();
                onOpenTodos();
              }}
              title={lang === 'vi' ? 'Mở trang Việc cần làm' : 'Open To-Do page'}
              className="p-1 rounded-lg opacity-70 hover:opacity-100 hover:bg-slate-500/10 transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleMinimize}
            title={
              minimized
                ? lang === 'vi'
                  ? 'Mở rộng'
                  : 'Expand'
                : lang === 'vi'
                ? 'Thu gọn'
                : 'Minimize'
            }
            className={`${
              minimized ? 'p-0.5' : 'p-1'
            } rounded-lg opacity-70 hover:opacity-100 hover:bg-slate-500/10 transition-colors cursor-pointer`}
          >
            {minimized ? (
              <Maximize2 className="w-3 h-3" />
            ) : (
              <Minus className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={handleUnpin}
            title={lang === 'vi' ? 'Bỏ ghim khỏi màn hình' : 'Unpin from screen'}
            className={`${
              minimized ? 'p-0.5' : 'p-1'
            } rounded-lg text-rose-500/80 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer`}
          >
            <X className={minimized ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
          </button>
        </div>
      </div>

      {!minimized && (
        <div className={`p-2.5 space-y-2.5 ${isInPip ? 'flex-1 flex flex-col min-h-0' : ''}`}>
          {/* Quick Add */}
          <form onSubmit={handleQuickAdd} className="flex items-center gap-1.5 shrink-0">
            <input
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder={lang === 'vi' ? 'Thêm nhanh việc...' : 'Quick add task...'}
              className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border text-xs outline-none ${inputCls}`}
            />
            <button
              type="submit"
              disabled={!quickTitle.trim()}
              title={lang === 'vi' ? 'Thêm' : 'Add'}
              className={`p-1.5 rounded-xl transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                theme === 'cinema'
                  ? 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                  : theme === 'retro'
                  ? 'bg-amber-700 text-amber-50 hover:bg-amber-800'
                  : 'bg-sky-500 text-white hover:bg-sky-600'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>

          {/* Task List */}
          <div className={`${isInPip ? 'flex-1 min-h-0' : 'max-h-[48vh]'} overflow-y-auto space-y-1 pr-0.5`}>
            {visibleTodos.length === 0 ? (
              <div className="py-6 text-center text-xs opacity-60">
                {lang === 'vi'
                  ? 'Không có việc nào cần làm 🎉'
                  : 'All caught up! 🎉'}
              </div>
            ) : (
              visibleTodos.map((item) => {
                const isOverdue = Boolean(
                  item.dueDate && !item.completed && item.dueDate < todayStr
                );
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleToggleComplete(item)}
                    className={`w-full flex items-start gap-2 px-2 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                      item.completed ? 'opacity-55' : ''
                    } ${
                      theme === 'cinema'
                        ? 'hover:bg-[#241b15]'
                        : theme === 'retro'
                        ? 'hover:bg-amber-100/70'
                        : 'hover:bg-slate-100/80'
                    }`}
                  >
                    {item.completed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    ) : (
                      <Circle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          theme === 'cinema' ? 'text-amber-400/70' : 'text-slate-400'
                        }`}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div
                        className={`text-xs font-medium leading-snug break-words ${
                          item.completed ? 'line-through' : ''
                        }`}
                      >
                        {item.title}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${priorityDotCls(
                            item.priority
                          )}`}
                        />
                        {item.dueDate && (
                          <span
                            className={`inline-flex items-center gap-0.5 text-[10px] ${
                              isOverdue
                                ? 'text-rose-500 font-semibold'
                                : 'opacity-65'
                            }`}
                          >
                            <Calendar className="w-2.5 h-2.5" />
                            {item.dueDate.split('-').reverse().slice(0, 2).join('/')}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer Filter */}
          <div
            className={`pt-2 border-t flex items-center justify-between text-[11px] shrink-0 ${
              theme === 'cinema' ? 'border-amber-500/20' : 'border-slate-200/70'
            }`}
          >
            <button
              type="button"
              onClick={() => setShowCompleted((prev) => !prev)}
              className="opacity-75 hover:opacity-100 underline underline-offset-2 cursor-pointer"
            >
              {showCompleted
                ? lang === 'vi'
                  ? 'Ẩn việc đã xong'
                  : 'Hide completed'
                : lang === 'vi'
                ? 'Hiện cả việc đã xong'
                : 'Show completed'}
            </button>
            <button
              type="button"
              onClick={() => {
                window.focus();
                onOpenTodos();
              }}
              className={`font-semibold cursor-pointer ${
                theme === 'cinema'
                  ? 'text-amber-400 hover:text-amber-300'
                  : theme === 'retro'
                  ? 'text-amber-800 hover:text-amber-950'
                  : 'text-sky-600 hover:text-sky-700'
              }`}
            >
              {lang === 'vi' ? 'Chi tiết →' : 'Manage →'}
            </button>
          </div>
        </div>
      )}
    </aside>
  );

  if (isInPip && pipWindow) {
    return createPortal(widgetBody, pipWindow.document.body);
  }

  return widgetBody;
}
