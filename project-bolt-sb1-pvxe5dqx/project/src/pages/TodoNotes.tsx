import { useState, useEffect, useMemo } from 'react';
import {
  CheckCircle2,
  Circle,
  Plus,
  Trash2,
  Pin,
  Edit3,
  Check,
  X,
  Search,
  Calendar,
  Flag,
  Sparkles,
  ListTodo,
  ChevronDown,
  ChevronUp,
  CalendarDays,
  List,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { useToast } from '@/components/Toast';
import { DatePicker } from '@/components/DatePicker';
import {
  getTodoNotes,
  createTodoNote,
  updateTodoNote,
  deleteTodoNote,
  clearCompletedTodoNotes,
} from '@/lib/storage';
import {
  isTodoWidgetPinned,
  setTodoWidgetPinned,
  triggerOpenTodoPip,
  TODO_WIDGET_EVENT,
} from '@/components/FloatingTodoWidget';
import type { TodoNote, TodoPriority, TodoCategory } from '@/lib/types';

type FilterStatus = 'all' | 'active' | 'completed' | 'pinned';

const PRIORITY_ORDER: Record<TodoPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const QUICK_SUGGESTIONS = [
  {
    vi: 'Ôn 20 từ vựng SRS hôm nay',
    en: 'Review 20 SRS flashcards today',
    category: 'vocab' as TodoCategory,
    priority: 'high' as TodoPriority,
  },
  {
    vi: 'Làm 10 câu Đục lỗ ngữ cảnh',
    en: 'Complete 10 Cloze test questions',
    category: 'grammar' as TodoCategory,
    priority: 'medium' as TodoPriority,
  },
  {
    vi: 'Luyện đặt 5 câu với từ mới',
    en: 'Write 5 sentences with new words',
    category: 'vocab' as TodoCategory,
    priority: 'medium' as TodoPriority,
  },
  {
    vi: 'Nghe & lặp lại tiếng Anh 15 phút',
    en: 'Listen & shadow English for 15 mins',
    category: 'listening' as TodoCategory,
    priority: 'low' as TodoPriority,
  },
];

export function TodoNotes() {
  const { lang } = useLanguage();
  const { theme } = useTheme();
  const { show: showToast } = useToast();

  const [todos, setTodos] = useState<TodoNote[]>(() => getTodoNotes());
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [priority, setPriority] = useState<TodoPriority>('medium');
  const [category, setCategory] = useState<TodoCategory>('vocab');
  const [dueDate, setDueDate] = useState('');
  const [showOptions, setShowOptions] = useState(false);

  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all');
  const [filterCategory, setFilterCategory] = useState<TodoCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [groupByDate, setGroupByDate] = useState(true);
  const [expandedDayOverrides, setExpandedDayOverrides] = useState<Record<string, boolean>>({});
  const [widgetPinned, setWidgetPinned] = useState<boolean>(() => isTodoWidgetPinned());

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editPriority, setEditPriority] = useState<TodoPriority>('medium');
  const [editCategory, setEditCategory] = useState<TodoCategory>('vocab');
  const [editDueDate, setEditDueDate] = useState('');

  useEffect(() => {
    const refresh = () => setTodos(getTodoNotes());
    const handleWidgetToggle = (e: Event) => {
      const ce = e as CustomEvent<{ pinned?: boolean }>;
      setWidgetPinned(ce.detail?.pinned ?? isTodoWidgetPinned());
    };
    window.addEventListener('vocabmaster_sync_completed', refresh);
    window.addEventListener('vocabmaster_todos_updated', refresh);
    window.addEventListener(TODO_WIDGET_EVENT, handleWidgetToggle);
    return () => {
      window.removeEventListener('vocabmaster_sync_completed', refresh);
      window.removeEventListener('vocabmaster_todos_updated', refresh);
      window.removeEventListener(TODO_WIDGET_EVENT, handleWidgetToggle);
    };
  }, []);

  const todayStr = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const tomorrowStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const stats = useMemo(() => {
    const total = todos.length;
    const completed = todos.filter((t) => t.completed).length;
    const active = total - completed;
    const pinned = todos.filter((t) => t.pinned).length;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, active, pinned, percent };
  }, [todos]);

  const filteredTodos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return todos
      .filter((item) => {
        if (filterStatus === 'active' && item.completed) return false;
        if (filterStatus === 'completed' && !item.completed) return false;
        if (filterStatus === 'pinned' && !item.pinned) return false;
        if (filterCategory !== 'all' && item.category !== filterCategory) return false;
        if (q) {
          const matchTitle = item.title.toLowerCase().includes(q);
          const matchNote = item.note?.toLowerCase().includes(q);
          if (!matchTitle && !matchNote) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        if (PRIORITY_ORDER[a.priority] !== PRIORITY_ORDER[b.priority]) {
          return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        }
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [todos, filterStatus, filterCategory, searchQuery]);

  const groupedByDay = useMemo(() => {
    const overdueItems: TodoNote[] = [];
    const byDateMap = new Map<string, TodoNote[]>();
    const noDateItems: TodoNote[] = [];

    for (const item of filteredTodos) {
      if (!item.dueDate) {
        noDateItems.push(item);
      } else if (!item.completed && item.dueDate < todayStr) {
        overdueItems.push(item);
      } else {
        const list = byDateMap.get(item.dueDate) || [];
        list.push(item);
        byDateMap.set(item.dueDate, list);
      }
    }

    const formatDateHeading = (ymd: string) => {
      const [y, m, d] = ymd.split('-').map(Number);
      const dateObj = new Date(y, m - 1, d);
      const ddmmyyyy = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
      if (ymd === todayStr) {
        return lang === 'vi' ? `Hôm nay — ${ddmmyyyy}` : `Today — ${ddmmyyyy}`;
      }
      if (ymd === tomorrowStr) {
        return lang === 'vi' ? `Ngày mai — ${ddmmyyyy}` : `Tomorrow — ${ddmmyyyy}`;
      }
      const weekday = dateObj.toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-US', {
        weekday: 'long',
      });
      const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
      return `${capitalized}, ${ddmmyyyy}`;
    };

    const groups: Array<{
      key: string;
      label: string;
      isOverdue?: boolean;
      isToday?: boolean;
      isPast?: boolean;
      items: TodoNote[];
    }> = [];

    if (overdueItems.length > 0) {
      groups.push({
        key: 'overdue',
        label: lang === 'vi' ? 'Quá hạn' : 'Overdue',
        isOverdue: true,
        items: overdueItems,
      });
    }

    const allDateKeys = Array.from(byDateMap.keys());
    const upcomingDates = allDateKeys
      .filter((k) => k >= todayStr)
      .sort((a, b) => a.localeCompare(b));
    const pastDates = allDateKeys
      .filter((k) => k < todayStr)
      .sort((a, b) => b.localeCompare(a)); // Most recent past day first

    for (const dateKey of upcomingDates) {
      groups.push({
        key: dateKey,
        label: formatDateHeading(dateKey),
        isToday: dateKey === todayStr,
        items: byDateMap.get(dateKey) || [],
      });
    }

    if (noDateItems.length > 0) {
      groups.push({
        key: 'no-date',
        label: lang === 'vi' ? 'Chưa đặt ngày' : 'No due date',
        items: noDateItems,
      });
    }

    for (const dateKey of pastDates) {
      groups.push({
        key: dateKey,
        label: formatDateHeading(dateKey),
        isPast: true,
        items: byDateMap.get(dateKey) || [],
      });
    }

    return groups;
  }, [filteredTodos, todayStr, tomorrowStr, lang]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast(
        lang === 'vi' ? 'Vui lòng nhập nội dung việc cần làm' : 'Please enter a task title',
        'error'
      );
      return;
    }
    const next = createTodoNote({
      title,
      note,
      priority,
      category,
      dueDate: dueDate || undefined,
    });
    setTodos(next);
    setTitle('');
    setNote('');
    setDueDate('');
    showToast(
      lang === 'vi' ? 'Đã thêm việc cần làm!' : 'Task added!',
      'success'
    );
  };

  const handleQuickAdd = (suggestion: (typeof QUICK_SUGGESTIONS)[number]) => {
    const next = createTodoNote({
      title: lang === 'vi' ? suggestion.vi : suggestion.en,
      category: suggestion.category,
      priority: suggestion.priority,
      dueDate: todayStr,
    });
    setTodos(next);
    showToast(
      lang === 'vi' ? 'Đã thêm vào danh sách hôm nay!' : 'Added to today’s list!',
      'success'
    );
  };

  const handleToggle = (item: TodoNote) => {
    const next = updateTodoNote(item.id, { completed: !item.completed });
    setTodos(next);
  };

  const handlePin = (item: TodoNote) => {
    const next = updateTodoNote(item.id, { pinned: !item.pinned });
    setTodos(next);
  };

  const handleDelete = (id: string) => {
    const next = deleteTodoNote(id);
    setTodos(next);
    if (editingId === id) setEditingId(null);
    showToast(lang === 'vi' ? 'Đã xóa ghi chú' : 'Note deleted', 'info');
  };

  const handleClearCompleted = () => {
    if (stats.completed === 0) return;
    const next = clearCompletedTodoNotes();
    setTodos(next);
    showToast(
      lang === 'vi'
        ? `Đã dọn ${stats.completed} việc đã hoàn thành`
        : `Cleared ${stats.completed} completed tasks`,
      'success'
    );
  };

  const startEdit = (item: TodoNote) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditNote(item.note || '');
    setEditPriority(item.priority);
    setEditCategory(item.category);
    setEditDueDate(item.dueDate || '');
  };

  const saveEdit = (id: string) => {
    if (!editTitle.trim()) {
      showToast(
        lang === 'vi' ? 'Tiêu đề không được để trống' : 'Title cannot be empty',
        'error'
      );
      return;
    }
    const next = updateTodoNote(id, {
      title: editTitle.trim(),
      note: editNote.trim() || undefined,
      priority: editPriority,
      category: editCategory,
      dueDate: editDueDate || undefined,
    });
    setTodos(next);
    setEditingId(null);
    showToast(lang === 'vi' ? 'Đã cập nhật ghi chú' : 'Note updated', 'success');
  };

  const getCategoryLabel = (cat: TodoCategory) => {
    const labels: Record<TodoCategory, { vi: string; en: string }> = {
      vocab: { vi: 'Từ vựng', en: 'Vocab' },
      grammar: { vi: 'Ngữ pháp', en: 'Grammar' },
      listening: { vi: 'Nghe', en: 'Listening' },
      speaking: { vi: 'Nói', en: 'Speaking' },
      other: { vi: 'Khác', en: 'Other' },
    };
    return lang === 'vi' ? labels[cat].vi : labels[cat].en;
  };

  const getPriorityBadge = (p: TodoPriority) => {
    if (p === 'high') {
      return {
        label: lang === 'vi' ? 'Cao' : 'High',
        cls:
          theme === 'cinema'
            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
            : 'bg-rose-50 text-rose-700 border-rose-200',
      };
    }
    if (p === 'medium') {
      return {
        label: lang === 'vi' ? 'Vừa' : 'Medium',
        cls:
          theme === 'cinema'
            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
            : 'bg-amber-50 text-amber-700 border-amber-200',
      };
    }
    return {
      label: lang === 'vi' ? 'Thấp' : 'Low',
      cls:
        theme === 'cinema'
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
          : 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  };

  const cardCls =
    theme === 'cinema'
      ? 'bg-[#16110d] border border-amber-500/25 shadow-lg shadow-black/40'
      : theme === 'retro'
      ? 'bg-[#fffdf8] border border-amber-200/90 shadow-xs'
      : 'bg-white border border-slate-200/90 shadow-xs';

  const inputCls =
    theme === 'cinema'
      ? 'bg-[#0e0a07] border border-amber-500/30 text-amber-100 placeholder:text-amber-200/40 focus:border-amber-400 focus:ring-1 focus:ring-amber-400/40'
      : theme === 'retro'
      ? 'bg-[#faf4e8] border border-amber-300/80 text-stone-900 placeholder:text-stone-400 focus:border-amber-600 focus:ring-1 focus:ring-amber-500/30'
      : 'bg-slate-50 border border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:ring-1 focus:ring-sky-500/30';

  const mutedTextCls =
    theme === 'cinema'
      ? 'text-amber-200/70'
      : theme === 'retro'
      ? 'text-stone-600'
      : 'text-slate-500';

  const renderTodoCard = (item: TodoNote, compact = false) => {
    const pBadge = getPriorityBadge(item.priority);
    const isOverdue = Boolean(item.dueDate && !item.completed && item.dueDate < todayStr);
    const isEditing = editingId === item.id;
    const formattedDate = item.dueDate
      ? item.dueDate.split('-').reverse().join('/')
      : '';

    return (
      <div
        key={item.id}
        className={`${compact ? 'rounded-xl p-2.5' : 'rounded-2xl p-4'} transition-all ${cardCls} ${
          item.completed ? 'opacity-65' : ''
        } ${
          item.pinned && !item.completed
            ? theme === 'cinema'
              ? 'ring-1 ring-amber-400/50'
              : theme === 'retro'
              ? 'ring-1 ring-amber-400'
              : 'ring-1 ring-sky-300'
            : ''
        }`}
      >
        {isEditing ? (
          <div className="space-y-2.5">
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className={`w-full px-3 py-2 rounded-xl text-sm font-medium outline-none ${inputCls}`}
            />
            <textarea
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              rows={2}
              placeholder={lang === 'vi' ? 'Ghi chú...' : 'Note...'}
              className={`w-full px-3 py-2 rounded-xl text-xs outline-none resize-none ${inputCls}`}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value as TodoPriority)}
                className={`px-2.5 py-1.5 rounded-xl text-xs outline-none ${inputCls}`}
              >
                <option value="high">{lang === 'vi' ? '🔴 Cao' : '🔴 High'}</option>
                <option value="medium">{lang === 'vi' ? '🟡 Trung bình' : '🟡 Medium'}</option>
                <option value="low">{lang === 'vi' ? '🟢 Thấp' : '🟢 Low'}</option>
              </select>
              <select
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value as TodoCategory)}
                className={`px-2.5 py-1.5 rounded-xl text-xs outline-none ${inputCls}`}
              >
                <option value="vocab">{getCategoryLabel('vocab')}</option>
                <option value="grammar">{getCategoryLabel('grammar')}</option>
                <option value="listening">{getCategoryLabel('listening')}</option>
                <option value="speaking">{getCategoryLabel('speaking')}</option>
                <option value="other">{getCategoryLabel('other')}</option>
              </select>
              <DatePicker
                value={editDueDate}
                onChange={setEditDueDate}
                placeholder={lang === 'vi' ? 'Chọn ngày' : 'Select date'}
                compact
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                  theme === 'cinema'
                    ? 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <X className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Hủy' : 'Cancel'}</span>
              </button>
              <button
                type="button"
                onClick={() => saveEdit(item.id)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 bg-emerald-500 text-white hover:bg-emerald-600 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => handleToggle(item)}
              className="mt-0.5 shrink-0 cursor-pointer transition-transform active:scale-90"
              title={
                item.completed
                  ? lang === 'vi'
                    ? 'Đánh dấu chưa xong'
                    : 'Mark as active'
                  : lang === 'vi'
                  ? 'Đánh dấu hoàn thành'
                  : 'Mark as completed'
              }
            >
              {item.completed ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-500" />
              ) : (
                <Circle
                  className={`w-5 h-5 ${
                    theme === 'cinema'
                      ? 'text-amber-400/70 hover:text-amber-300'
                      : theme === 'retro'
                      ? 'text-amber-700/60 hover:text-amber-800'
                      : 'text-slate-400 hover:text-sky-500'
                  }`}
                />
              )}
            </button>

            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-sm font-semibold break-words ${
                    item.completed ? 'line-through opacity-70' : ''
                  }`}
                >
                  {item.title}
                </span>
                {item.pinned && (
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                      theme === 'cinema'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    📌 {lang === 'vi' ? 'Ghim' : 'Pinned'}
                  </span>
                )}
              </div>

              {item.note && (
                <p className={`text-xs mt-1 whitespace-pre-wrap break-words ${mutedTextCls}`}>
                  {item.note}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border ${pBadge.cls}`}
                >
                  <Flag className="w-2.5 h-2.5" />
                  {pBadge.label}
                </span>

                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-lg border ${
                    theme === 'cinema'
                      ? 'bg-[#211912] border-amber-500/20 text-amber-200/80'
                      : theme === 'retro'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-slate-100 border-slate-200 text-slate-600'
                  }`}
                >
                  {getCategoryLabel(item.category)}
                </span>

                {item.dueDate && (!compact || isOverdue) && (
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-lg border ${
                      isOverdue
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-500'
                        : theme === 'cinema'
                        ? 'bg-[#211912] border-amber-500/20 text-amber-200/80'
                        : 'bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    <Calendar className="w-2.5 h-2.5" />
                    {formattedDate}
                    {isOverdue && (lang === 'vi' ? ' (Quá hạn)' : ' (Overdue)')}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handlePin(item)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  item.pinned
                    ? 'text-amber-500 bg-amber-500/10'
                    : `${mutedTextCls} hover:bg-slate-500/10`
                }`}
                title={
                  item.pinned
                    ? lang === 'vi'
                      ? 'Bỏ ghim'
                      : 'Unpin'
                    : lang === 'vi'
                    ? 'Ghim lên đầu'
                    : 'Pin to top'
                }
              >
                <Pin className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => startEdit(item)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${mutedTextCls} hover:bg-slate-500/10`}
                title={lang === 'vi' ? 'Chỉnh sửa' : 'Edit'}
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(item.id)}
                className="p-1.5 rounded-lg text-rose-500/80 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                title={lang === 'vi' ? 'Xóa' : 'Delete'}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
      {/* Header & Progress Card */}
      <div className={`rounded-2xl p-5 sm:p-6 ${cardCls}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                theme === 'cinema'
                  ? 'bg-gradient-to-br from-amber-500 to-yellow-600 text-stone-950 shadow-md'
                  : theme === 'retro'
                  ? 'bg-amber-200 text-amber-950 border border-amber-300'
                  : 'bg-gradient-to-br from-sky-500 to-teal-500 text-white shadow-sm'
              }`}
            >
              <ListTodo className="w-5 h-5" />
            </div>
            <div>
              <h1
                className={`text-xl sm:text-2xl font-bold tracking-tight ${
                  theme === 'cinema'
                    ? 'text-amber-100 font-serif'
                    : theme === 'retro'
                    ? 'text-amber-950 font-serif'
                    : 'text-slate-900'
                }`}
              >
                {lang === 'vi' ? 'Ghi chú việc cần làm' : 'Study To-Do & Notes'}
              </h1>
              <p className={`text-xs sm:text-sm mt-0.5 ${mutedTextCls}`}>
                {lang === 'vi'
                  ? 'Lên kế hoạch học tiếng Anh và theo dõi các đầu việc quan trọng mỗi ngày'
                  : 'Plan your English study tasks and keep track of daily priorities'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-start sm:self-center">
            <button
              type="button"
              onClick={() => {
                const next = !widgetPinned;
                setTodoWidgetPinned(next);
                setWidgetPinned(next);
                if (next) {
                  triggerOpenTodoPip();
                }
                showToast(
                  next
                    ? lang === 'vi'
                      ? 'Đã ghim danh sách việc cần làm lên màn hình'
                      : 'Pinned to-do list to screen'
                    : lang === 'vi'
                    ? 'Đã bỏ ghim danh sách khỏi màn hình'
                    : 'Unpinned to-do list from screen',
                  'info'
                );
              }}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                widgetPinned
                  ? theme === 'cinema'
                    ? 'bg-amber-500 text-stone-950 border-amber-400 shadow-sm'
                    : theme === 'retro'
                    ? 'bg-amber-200 text-amber-950 border-amber-400 shadow-2xs'
                    : 'bg-sky-600 text-white border-sky-600 shadow-xs'
                  : theme === 'cinema'
                  ? 'bg-[#211912] text-amber-200 border-amber-500/35 hover:border-amber-400'
                  : theme === 'retro'
                  ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/80'
              }`}
              title={
                lang === 'vi'
                  ? 'Ghim cửa sổ nhỏ việc cần làm ở góc phải khi đổi tab'
                  : 'Pin a floating to-do widget on screen across tabs'
              }
            >
              <Pin className="w-3.5 h-3.5" />
              <span>
                {widgetPinned
                  ? lang === 'vi'
                    ? 'Đang ghim màn hình'
                    : 'Pinned on screen'
                  : lang === 'vi'
                  ? 'Ghim lên màn hình'
                  : 'Pin to screen'}
              </span>
            </button>

            <div className="text-right">
              <div className="text-xs font-semibold uppercase tracking-wider opacity-75">
                {lang === 'vi' ? 'Hoàn thành' : 'Completed'}
              </div>
              <div
                className={`text-lg font-black ${
                  theme === 'cinema'
                    ? 'text-amber-300'
                    : theme === 'retro'
                    ? 'text-amber-900'
                    : 'text-sky-600'
                }`}
              >
                {stats.completed}/{stats.total} ({stats.percent}%)
              </div>
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div
          className={`mt-4 h-2.5 w-full rounded-full overflow-hidden ${
            theme === 'cinema'
              ? 'bg-[#261d16]'
              : theme === 'retro'
              ? 'bg-amber-100'
              : 'bg-slate-100'
          }`}
        >
          <div
            className={`h-full transition-all duration-500 rounded-full ${
              theme === 'cinema'
                ? 'bg-gradient-to-r from-amber-500 to-yellow-400'
                : theme === 'retro'
                ? 'bg-gradient-to-r from-amber-600 to-amber-500'
                : 'bg-gradient-to-r from-sky-500 to-teal-500'
            }`}
            style={{ width: `${stats.percent}%` }}
          />
        </div>
      </div>

      {/* Add Task Form */}
      <form onSubmit={handleAdd} className={`rounded-2xl p-4 sm:p-5 space-y-3 ${cardCls}`}>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              lang === 'vi'
                ? 'Thêm việc cần làm... (vd: Ôn 15 từ chủ đề Business)'
                : 'Add a new task... (e.g., Review 15 Business words)'
            }
            className={`flex-1 px-4 py-2.5 rounded-xl text-sm outline-none transition-all ${inputCls}`}
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowOptions((prev) => !prev)}
              className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                theme === 'cinema'
                  ? 'border-amber-500/30 text-amber-200 hover:bg-[#221a14]'
                  : theme === 'retro'
                  ? 'border-amber-300 text-amber-900 hover:bg-amber-100/70'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
              title={lang === 'vi' ? 'Tùy chọn chi tiết' : 'More options'}
            >
              <span>{lang === 'vi' ? 'Chi tiết' : 'Options'}</span>
              {showOptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <button
              type="submit"
              className={`px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                theme === 'cinema'
                  ? 'bg-gradient-to-r from-amber-500 to-yellow-600 text-stone-950 hover:from-amber-400 hover:to-yellow-500 shadow-sm'
                  : theme === 'retro'
                  ? 'bg-amber-700 text-amber-50 hover:bg-amber-800 shadow-xs'
                  : 'bg-gradient-to-r from-sky-500 to-teal-500 text-white hover:from-sky-600 hover:to-teal-600 shadow-xs'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>{lang === 'vi' ? 'Thêm' : 'Add'}</span>
            </button>
          </div>
        </div>

        {showOptions && (
          <div className="pt-2 space-y-3 animate-fade-in">
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder={
                lang === 'vi'
                  ? 'Ghi chú thêm (tùy chọn)...'
                  : 'Additional notes (optional)...'
              }
              className={`w-full px-3.5 py-2 rounded-xl text-sm outline-none resize-none transition-all ${inputCls}`}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedTextCls}`}>
                  {lang === 'vi' ? 'Mức ưu tiên' : 'Priority'}
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TodoPriority)}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-medium outline-none ${inputCls}`}
                >
                  <option value="high">{lang === 'vi' ? '🔴 Cao' : '🔴 High'}</option>
                  <option value="medium">{lang === 'vi' ? '🟡 Trung bình' : '🟡 Medium'}</option>
                  <option value="low">{lang === 'vi' ? '🟢 Thấp' : '🟢 Low'}</option>
                </select>
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedTextCls}`}>
                  {lang === 'vi' ? 'Nhóm kỹ năng' : 'Category'}
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as TodoCategory)}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-medium outline-none ${inputCls}`}
                >
                  <option value="vocab">{getCategoryLabel('vocab')}</option>
                  <option value="grammar">{getCategoryLabel('grammar')}</option>
                  <option value="listening">{getCategoryLabel('listening')}</option>
                  <option value="speaking">{getCategoryLabel('speaking')}</option>
                  <option value="other">{getCategoryLabel('other')}</option>
                </select>
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${mutedTextCls}`}>
                  {lang === 'vi' ? 'Hạn hoàn thành' : 'Due Date'}
                </label>
                <DatePicker
                  value={dueDate}
                  onChange={setDueDate}
                  placeholder={lang === 'vi' ? 'Chọn ngày / tháng / năm' : 'Select date'}
                />
              </div>
            </div>
          </div>
        )}

        {/* Quick suggestions */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className={`text-[11px] font-semibold flex items-center gap-1 mr-1 ${mutedTextCls}`}>
            <Sparkles className="w-3 h-3" />
            {lang === 'vi' ? 'Gợi ý nhanh:' : 'Quick add:'}
          </span>
          {QUICK_SUGGESTIONS.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => handleQuickAdd(s)}
              className={`text-[11px] px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                theme === 'cinema'
                  ? 'bg-[#201812] border-amber-500/25 text-amber-200/90 hover:border-amber-400 hover:text-amber-100'
                  : theme === 'retro'
                  ? 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-sky-50 hover:text-sky-700 hover:border-sky-200'
              }`}
            >
              + {lang === 'vi' ? s.vi : s.en}
            </button>
          ))}
        </div>
      </form>

      {/* Filters & Search */}
      <div className={`rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 ${cardCls}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'all', vi: `Tất cả (${stats.total})`, en: `All (${stats.total})` },
              { key: 'active', vi: `Chưa xong (${stats.active})`, en: `Active (${stats.active})` },
              { key: 'completed', vi: `Đã xong (${stats.completed})`, en: `Done (${stats.completed})` },
              { key: 'pinned', vi: `Đã ghim (${stats.pinned})`, en: `Pinned (${stats.pinned})` },
            ] as const
          ).map((tab) => {
            const active = filterStatus === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterStatus(tab.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  active
                    ? theme === 'cinema'
                      ? 'bg-amber-500 text-stone-950'
                      : theme === 'retro'
                      ? 'bg-amber-200 text-amber-950 border border-amber-300'
                      : 'bg-sky-500 text-white'
                    : theme === 'cinema'
                    ? 'text-amber-200/75 hover:bg-[#221a14]'
                    : theme === 'retro'
                    ? 'text-stone-700 hover:bg-amber-100/60'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {lang === 'vi' ? tab.vi : tab.en}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-initial">
            <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${mutedTextCls}`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={lang === 'vi' ? 'Tìm ghi chú...' : 'Search tasks...'}
              className={`pl-8 pr-3 py-1.5 rounded-xl text-xs outline-none w-full sm:w-44 ${inputCls}`}
            />
          </div>

          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value as TodoCategory | 'all')}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-medium outline-none ${inputCls}`}
          >
            <option value="all">{lang === 'vi' ? 'Mọi nhóm' : 'All categories'}</option>
            <option value="vocab">{getCategoryLabel('vocab')}</option>
            <option value="grammar">{getCategoryLabel('grammar')}</option>
            <option value="listening">{getCategoryLabel('listening')}</option>
            <option value="speaking">{getCategoryLabel('speaking')}</option>
            <option value="other">{getCategoryLabel('other')}</option>
          </select>

          <button
            type="button"
            onClick={() => setGroupByDate((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
              groupByDate
                ? theme === 'cinema'
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : theme === 'retro'
                  ? 'bg-amber-200/80 border-amber-300 text-amber-950'
                  : 'bg-sky-50 border-sky-200 text-sky-700'
                : theme === 'cinema'
                ? 'border-amber-500/25 text-amber-200/70 hover:bg-[#221a14]'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
            title={
              groupByDate
                ? lang === 'vi'
                  ? 'Đang chia theo ngày (bấm để xem danh sách phẳng)'
                  : 'Grouped by day (click for flat list)'
                : lang === 'vi'
                ? 'Đang xem danh sách phẳng (bấm để chia theo ngày)'
                : 'Flat list (click to group by day)'
            }
          >
            {groupByDate ? <CalendarDays className="w-3.5 h-3.5" /> : <List className="w-3.5 h-3.5" />}
            <span>{groupByDate ? (lang === 'vi' ? 'Theo ngày' : 'By Day') : (lang === 'vi' ? 'Danh sách' : 'List')}</span>
          </button>

          {stats.completed > 0 && (
            <button
              type="button"
              onClick={handleClearCompleted}
              className="px-3 py-1.5 rounded-xl text-xs font-bold text-rose-500 hover:bg-rose-500/10 border border-rose-500/25 transition-colors cursor-pointer"
            >
              {lang === 'vi' ? 'Dọn việc đã xong' : 'Clear done'}
            </button>
          )}
        </div>
      </div>

      {/* Task List */}
      <div className="space-y-2.5">
        {filteredTodos.length === 0 ? (
          <div className={`rounded-2xl p-10 text-center ${cardCls}`}>
            <ListTodo className={`w-10 h-10 mx-auto mb-3 opacity-40 ${mutedTextCls}`} />
            <p className="text-sm font-semibold">
              {todos.length === 0
                ? lang === 'vi'
                  ? 'Chưa có ghi chú việc cần làm nào'
                  : 'No tasks yet'
                : lang === 'vi'
                ? 'Không tìm thấy việc phù hợp với bộ lọc'
                : 'No tasks match your current filters'}
            </p>
            <p className={`text-xs mt-1 ${mutedTextCls}`}>
              {lang === 'vi'
                ? 'Hãy thêm một đầu việc ở phía trên hoặc chọn từ gợi ý nhanh.'
                : 'Add a task above or pick one from the quick suggestions.'}
            </p>
          </div>
        ) : groupByDate ? (
          (() => {
            const isSearchingOrCompletedTab =
              filterStatus === 'completed' || searchQuery.trim().length > 0;

            const isGroupExpanded = (g: (typeof groupedByDay)[number]) => {
              if (g.key in expandedDayOverrides) {
                return expandedDayOverrides[g.key];
              }
              if (isSearchingOrCompletedTab) return true;
              const allDone = g.items.every((i) => i.completed);
              if (g.isPast && allDone) return false;
              return true;
            };

            const toggleGroup = (g: (typeof groupedByDay)[number]) => {
              const current = isGroupExpanded(g);
              setExpandedDayOverrides((prev) => ({
                ...prev,
                [g.key]: !current,
              }));
            };

            const activeGroups = groupedByDay.filter(
              (g) => !(g.isPast && g.items.every((i) => i.completed))
            );
            const pastCompletedGroups = groupedByDay.filter(
              (g) => g.isPast && g.items.every((i) => i.completed)
            );

            const renderDayColumn = (group: (typeof groupedByDay)[number]) => {
              const doneInGroup = group.items.filter((i) => i.completed).length;
              const expanded = isGroupExpanded(group);
              const pct =
                group.items.length > 0
                  ? Math.round((doneInGroup / group.items.length) * 100)
                  : 0;

              return (
                <section
                  key={group.key}
                  className={`rounded-2xl border overflow-hidden transition-all ${cardCls} ${
                    group.isOverdue
                      ? theme === 'cinema'
                        ? 'border-rose-500/40'
                        : 'border-rose-300'
                      : group.isToday
                      ? theme === 'cinema'
                        ? 'border-amber-500/45'
                        : theme === 'retro'
                        ? 'border-amber-400'
                        : 'border-sky-300'
                      : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleGroup(group)}
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                      theme === 'cinema'
                        ? 'bg-[#1a130e] hover:bg-[#221912]'
                        : theme === 'retro'
                        ? 'bg-amber-50/90 hover:bg-amber-100/70'
                        : 'bg-slate-50/90 hover:bg-slate-100/80'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <CalendarDays
                        className={`w-4 h-4 shrink-0 ${
                          group.isOverdue
                            ? 'text-rose-500'
                            : group.isToday
                            ? theme === 'cinema'
                              ? 'text-amber-400'
                              : theme === 'retro'
                              ? 'text-amber-700'
                              : 'text-sky-500'
                            : mutedTextCls
                        }`}
                      />
                      <span
                        className={`text-xs font-bold tracking-wide uppercase truncate ${
                          group.isOverdue
                            ? 'text-rose-500'
                            : group.isToday
                            ? theme === 'cinema'
                              ? 'text-amber-300'
                              : theme === 'retro'
                              ? 'text-amber-900'
                              : 'text-sky-700'
                            : ''
                        }`}
                      >
                        {group.label}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          group.isOverdue
                            ? 'bg-rose-500/15 text-rose-400'
                            : doneInGroup === group.items.length
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : theme === 'cinema'
                            ? 'bg-[#2a2018] text-amber-300/90'
                            : theme === 'retro'
                            ? 'bg-amber-200/70 text-amber-900'
                            : 'bg-slate-200/70 text-slate-700'
                        }`}
                      >
                        {doneInGroup}/{group.items.length}
                      </span>
                      {expanded ? (
                        <ChevronUp className="w-3.5 h-3.5 opacity-60" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                      )}
                    </div>
                  </button>

                  {/* Thin progress bar */}
                  <div className="h-0.5 w-full bg-black/10 dark:bg-white/5">
                    <div
                      className={`h-full transition-all duration-300 ${
                        group.isOverdue
                          ? 'bg-rose-500'
                          : pct === 100
                          ? 'bg-emerald-500'
                          : theme === 'cinema'
                          ? 'bg-amber-400'
                          : theme === 'retro'
                          ? 'bg-amber-600'
                          : 'bg-sky-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  {expanded && (
                    <div className="p-2.5 space-y-2 max-h-[420px] overflow-y-auto">
                      {group.items.map((item) => renderTodoCard(item, true))}
                    </div>
                  )}
                </section>
              );
            };

            return (
              <div className="space-y-6">
                {activeGroups.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
                    {activeGroups.map(renderDayColumn)}
                  </div>
                )}

                {pastCompletedGroups.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between px-1">
                      <span className={`text-xs font-bold uppercase tracking-wider ${mutedTextCls}`}>
                        {lang === 'vi'
                          ? `Các ngày trước đã hoàn thành (${pastCompletedGroups.length} ngày)`
                          : `Past completed days (${pastCompletedGroups.length})`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const anyCollapsed = pastCompletedGroups.some(
                            (g) => !isGroupExpanded(g)
                          );
                          const nextOverrides = { ...expandedDayOverrides };
                          pastCompletedGroups.forEach((g) => {
                            nextOverrides[g.key] = anyCollapsed;
                          });
                          setExpandedDayOverrides(nextOverrides);
                        }}
                        className={`text-xs font-semibold hover:underline cursor-pointer ${
                          theme === 'cinema'
                            ? 'text-amber-400'
                            : theme === 'retro'
                            ? 'text-amber-800'
                            : 'text-sky-600'
                        }`}
                      >
                        {pastCompletedGroups.some((g) => !isGroupExpanded(g))
                          ? lang === 'vi'
                            ? 'Mở tất cả'
                            : 'Expand all'
                          : lang === 'vi'
                          ? 'Thu gọn tất cả'
                          : 'Collapse all'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-start">
                      {pastCompletedGroups.map(renderDayColumn)}
                    </div>
                  </div>
                )}
              </div>
            );
          })()
        ) : (
          filteredTodos.map((item) => renderTodoCard(item))
        )}
      </div>
    </div>
  );
}
