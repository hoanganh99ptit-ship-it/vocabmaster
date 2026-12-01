import { useState, useEffect, useRef, useMemo } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';

interface DatePickerProps {
  value: string; // YYYY-MM-DD or ''
  onChange: (value: string) => void;
  placeholder?: string;
  compact?: boolean;
}

function toYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDisplayDate(ymd: string): string {
  if (!ymd) return '';
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function DatePicker({ value, onChange, placeholder, compact = false }: DatePickerProps) {
  const { theme } = useTheme();
  const { lang } = useLanguage();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const today = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => toYMD(today), [today]);
  const tomorrowStr = useMemo(() => {
    const t = new Date(today);
    t.setDate(t.getDate() + 1);
    return toYMD(t);
  }, [today]);

  const initialViewDate = useMemo(() => {
    if (value) {
      const [y, m, d] = value.split('-').map(Number);
      if (y && m && d) return new Date(y, m - 1, 1);
    }
    return new Date(today.getFullYear(), today.getMonth(), 1);
  }, [value, today]);

  const [viewYear, setViewYear] = useState(initialViewDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialViewDate.getMonth()); // 0-11

  useEffect(() => {
    if (open) {
      if (value) {
        const [y, m] = value.split('-').map(Number);
        if (y && m) {
          setViewYear(y);
          setViewMonth(m - 1);
          return;
        }
      }
      setViewYear(today.getFullYear());
      setViewMonth(today.getMonth());
    }
  }, [open, value, today]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const weekdays = lang === 'vi'
    ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
    : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

  const monthNames = lang === 'vi'
    ? [
        'Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6',
        'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12',
      ]
    : [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December',
      ];

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    // Monday-based index: Mon=0 ... Sun=6
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number; ymd: string } | null> = [];

    for (let i = 0; i < startOffset; i++) {
      cells.push(null);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, ymd });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const yearOptions = useMemo(() => {
    const current = today.getFullYear();
    const years: number[] = [];
    for (let y = current - 2; y <= current + 5; y++) {
      years.push(y);
    }
    return years;
  }, [today]);

  const triggerCls =
    theme === 'cinema'
      ? 'bg-[#0e0a07] border border-amber-500/30 text-amber-100 hover:border-amber-400 focus:border-amber-400'
      : theme === 'retro'
      ? 'bg-[#faf4e8] border border-amber-300/80 text-stone-900 hover:border-amber-600'
      : 'bg-slate-50 border border-slate-200 text-slate-900 hover:border-sky-400';

  const popoverCls =
    theme === 'cinema'
      ? 'bg-[#1a130e] border border-amber-500/40 text-amber-100 shadow-2xl shadow-black/70'
      : theme === 'retro'
      ? 'bg-[#fffdf8] border border-amber-300 text-stone-900 shadow-xl'
      : 'bg-white border border-slate-200 text-slate-800 shadow-xl';

  const selectCls =
    theme === 'cinema'
      ? 'bg-[#261c14] border border-amber-500/30 text-amber-200'
      : theme === 'retro'
      ? 'bg-amber-50 border border-amber-300 text-amber-950'
      : 'bg-slate-100 border border-slate-200 text-slate-800';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 rounded-xl text-left outline-none transition-all cursor-pointer ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs font-medium'
        } ${triggerCls}`}
      >
        <span className={value ? '' : 'opacity-55'}>
          {value
            ? formatDisplayDate(value)
            : placeholder || (lang === 'vi' ? 'Chọn ngày / tháng / năm' : 'Select date')}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {value && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  onChange('');
                }
              }}
              className="p-0.5 rounded hover:bg-rose-500/20 text-rose-400"
              title={lang === 'vi' ? 'Xóa ngày' : 'Clear date'}
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <CalendarIcon
            className={`w-3.5 h-3.5 ${
              theme === 'cinema'
                ? 'text-amber-400'
                : theme === 'retro'
                ? 'text-amber-700'
                : 'text-sky-600'
            }`}
          />
        </div>
      </button>

      {open && (
        <div
          className={`absolute right-0 sm:left-0 mt-2 w-72 rounded-2xl p-3.5 z-50 animate-fade-in ${popoverCls}`}
        >
          {/* Month & Year Navigation */}
          <div className="flex items-center justify-between gap-1.5 mb-3">
            <button
              type="button"
              onClick={prevMonth}
              className="p-1.5 rounded-lg hover:bg-amber-500/15 transition-colors cursor-pointer"
              aria-label="Previous month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5">
              <select
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className={`px-2 py-1 rounded-lg text-xs font-bold outline-none cursor-pointer ${selectCls}`}
              >
                {monthNames.map((name, idx) => (
                  <option key={idx} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className={`px-2 py-1 rounded-lg text-xs font-bold outline-none cursor-pointer ${selectCls}`}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={nextMonth}
              className="p-1.5 rounded-lg hover:bg-amber-500/15 transition-colors cursor-pointer"
              aria-label="Next month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1 mb-1.5">
            {weekdays.map((wd) => (
              <div
                key={wd}
                className="text-center text-[10px] font-bold uppercase tracking-wider opacity-60 py-1"
              >
                {wd}
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell, idx) => {
              if (!cell) return <div key={`empty-${idx}`} />;
              const isSelected = value === cell.ymd;
              const isToday = cell.ymd === todayStr;

              return (
                <button
                  key={cell.ymd}
                  type="button"
                  onClick={() => {
                    onChange(cell.ymd);
                    setOpen(false);
                  }}
                  className={`h-8 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center ${
                    isSelected
                      ? theme === 'cinema'
                        ? 'bg-amber-500 text-stone-950 font-black shadow-sm'
                        : theme === 'retro'
                        ? 'bg-amber-700 text-amber-50 font-bold'
                        : 'bg-sky-500 text-white font-bold shadow-xs'
                      : isToday
                      ? theme === 'cinema'
                        ? 'border border-amber-400 text-amber-300 hover:bg-amber-500/20'
                        : theme === 'retro'
                        ? 'border border-amber-600 text-amber-900 hover:bg-amber-100'
                        : 'border border-sky-500 text-sky-600 hover:bg-sky-50'
                      : theme === 'cinema'
                      ? 'hover:bg-[#2a2018] text-amber-100'
                      : theme === 'retro'
                      ? 'hover:bg-amber-100 text-stone-800'
                      : 'hover:bg-slate-100 text-slate-700'
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {/* Quick Shortcuts */}
          <div
            className={`mt-3 pt-2.5 border-t flex items-center justify-between gap-1.5 ${
              theme === 'cinema'
                ? 'border-amber-500/20'
                : theme === 'retro'
                ? 'border-amber-200'
                : 'border-slate-100'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onChange(todayStr);
                  setOpen(false);
                }}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                  theme === 'cinema'
                    ? 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    : theme === 'retro'
                    ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                    : 'bg-sky-50 text-sky-700 hover:bg-sky-100'
                }`}
              >
                {lang === 'vi' ? 'Hôm nay' : 'Today'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange(tomorrowStr);
                  setOpen(false);
                }}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                  theme === 'cinema'
                    ? 'bg-[#261c14] text-amber-200/80 hover:bg-[#33261b]'
                    : theme === 'retro'
                    ? 'bg-amber-50 text-stone-700 hover:bg-amber-100'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {lang === 'vi' ? 'Ngày mai' : 'Tomorrow'}
              </button>
            </div>
            {value && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                {lang === 'vi' ? 'Xóa' : 'Clear'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
