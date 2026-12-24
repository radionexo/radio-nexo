'use client';

import React, { useState, useEffect } from 'react';
import { Calendar, Clock, Radio, User, X } from 'lucide-react';
import { scheduleStore, ScheduleItem, DEFAULT_SCHEDULE } from '@/lib/scheduleStore';

export type { ScheduleItem };
export const STATION_SCHEDULE = DEFAULT_SCHEDULE;

interface ScheduleViewProps {
  onClose?: () => void;
  onSelectProgram?: (item: ScheduleItem) => void;
  hideHeader?: boolean;
}

export default function ScheduleView({ onClose, onSelectProgram, hideHeader = false }: ScheduleViewProps) {
  const [scheduleItems, setScheduleItems] = useState<ScheduleItem[]>(() => scheduleStore.getSchedule());
  const [hourProgress, setHourProgress] = useState(42);

  useEffect(() => {
    setScheduleItems(scheduleStore.getSchedule());
    const unsub = scheduleStore.subscribe(() => {
      setScheduleItems(scheduleStore.getSchedule());
    });
    const updateProg = () => {
      const now = new Date();
      setHourProgress(Math.max(8, Math.min(96, Math.round((now.getMinutes() / 60) * 100))));
    };
    updateProg();
    const timer = setInterval(updateProg, 60000);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, []);

  const currentIndex = scheduleItems.findIndex((s) => s.isCurrent);
  const nextIndex =
    currentIndex >= 0 && scheduleItems.length > 1
      ? (currentIndex + 1) % scheduleItems.length
      : -1;

  return (
    <div className="flex flex-col h-full bg-[#06080c]/95 backdrop-blur-xl text-white">
      {/* Header */}
      {!hideHeader && (
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/[0.07] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[#e5b45f]/15 border border-[#e5b45f]/30 flex items-center justify-center text-[#e5b45f]">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display text-sm font-bold text-white tracking-wide">Programación</h3>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-[#e5b45f]/15 text-[#e5b45f] border border-[#e5b45f]/30 uppercase tracking-wider">
                  Hoy
                </span>
              </div>
              <p className="text-[11px] text-gray-400">Parrilla oficial 24/7</p>
            </div>
          </div>

          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors cursor-pointer"
              title="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Schedule Items List */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
        {scheduleItems.map((item, idx) => {
          const isNext = idx === nextIndex;
          return (
            <div
              key={item.id}
              onClick={() => onSelectProgram?.(item)}
              className={`p-3.5 rounded-2xl border transition-all relative overflow-hidden group ${
                item.isCurrent
                  ? 'glass-panel-gold shadow-lg shadow-[#e5b45f]/10'
                  : 'bg-white/[0.03] border-white/[0.06] hover:bg-white/[0.06] hover:border-white/15'
              }`}
            >
              {item.isCurrent && (
                <div className="absolute top-3 right-3 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[9px] font-extrabold tracking-wider">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping" />
                  <span>AL AIRE</span>
                </div>
              )}

              {isNext && !item.isCurrent && (
                <div className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-white/[0.07] border border-white/10 text-gray-300 text-[9px] font-bold uppercase tracking-wider">
                  Siguiente
                </div>
              )}

              <div className="flex items-start gap-3">
                <div className="w-13 h-13 rounded-2xl overflow-hidden shrink-0 bg-neutral-900 border border-white/10 relative">
                  <img
                    src={item.coverUrl || '/cover_default.webp'}
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  {item.isCurrent && (
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                      <Radio className="w-4 h-4 text-[#e5b45f] animate-pulse" />
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0 pr-14">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-[#e5b45f] uppercase tracking-wider mb-0.5">
                    <Clock className="w-3 h-3" />
                    <span>{item.timeSlot}</span>
                  </div>
                  <h4 className="font-display text-sm font-bold text-white truncate group-hover:text-[#e5b45f] transition-colors">
                    {item.title}
                  </h4>
                  <div className="flex items-center gap-1 text-[11px] text-gray-400 mb-1.5">
                    <User className="w-3 h-3 text-gray-500" />
                    <span className="truncate">{item.host}</span>
                  </div>
                  <p className="text-[11px] text-gray-400 line-clamp-2 leading-relaxed">
                    {item.description}
                  </p>

                  {item.isCurrent && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <div className="flex-1 h-1 rounded-full bg-black/40 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#e5b45f] to-[#f5cd82] transition-all duration-1000"
                          style={{ width: `${hourProgress}%` }}
                        />
                      </div>
                      <span className="text-[9px] font-mono text-[#e5b45f] font-bold">EN CURSO</span>
                    </div>
                  )}

                  {item.tags && item.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-full bg-white/[0.05] text-[9px] text-gray-300 font-semibold border border-white/[0.06]"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface ScheduleDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectProgram?: (item: ScheduleItem) => void;
}

export function ScheduleDrawer({ isOpen, onClose, onSelectProgram }: ScheduleDrawerProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md transition-opacity animate-in fade-in duration-200">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative w-full max-w-lg h-[90dvh] max-h-[92dvh] sm:h-[640px] rounded-t-3xl sm:rounded-3xl border border-white/10 shadow-2xl overflow-hidden flex flex-col z-10 animate-in slide-in-from-bottom-5 duration-300">
        <div className="w-12 h-1 bg-white/20 rounded-full mx-auto my-2 sm:hidden shrink-0" />
        <ScheduleView onClose={onClose} onSelectProgram={onSelectProgram} />
      </div>
    </div>
  );
}
