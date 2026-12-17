'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Radio,
  Calendar,
  MessageSquare,
  Users,
  Search,
  Music,
  Menu,
  X,
  ChevronRight,
  ExternalLink,
  Heart,
  PanelRightClose,
  Sparkles,
} from 'lucide-react';
import PublicPlayer from '@/components/public/PublicPlayer';
import { InstallAppHeaderButton } from '@/components/public/PwaInstallPrompt';
import PushNotificationButton from '@/components/public/PushNotificationButton';
import PushPermissionPrompt from '@/components/public/PushPermissionPrompt';
import RequestModal from '@/components/public/RequestModal';
import WelcomeNameModal from '@/components/public/WelcomeNameModal';
import { LiveChatView, LiveChatDrawer } from '@/components/public/LiveChat';
import ScheduleView, { ScheduleDrawer } from '@/components/public/ScheduleView';
import { radioStore } from '@/lib/radioStore';
import { chatStore } from '@/lib/chatStore';
import { scheduleStore, ScheduleItem } from '@/lib/scheduleStore';
import { Song, StationState } from '@/lib/types';

export default function NexoRadioPublicPage() {
  const [stationState, setStationState] = useState<StationState>(radioStore.getStationState());
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'home' | 'chat' | 'schedule'>('home');
  const [isDesktopChatVisible, setIsDesktopChatVisible] = useState(true);
  const [desktopPanelTab, setDesktopPanelTab] = useState<'chat' | 'schedule'>('chat');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [currentShow, setCurrentShow] = useState<ScheduleItem>(() => scheduleStore.getCurrentShow());
  const [isWelcomeModalOpen, setIsWelcomeModalOpen] = useState(false);

  useEffect(() => {
    // When visitors enter the website on mobile or desktop, ask for their name if not set yet
    if (!chatStore.hasCustomName()) {
      setIsWelcomeModalOpen(true);
    }
  }, []);

  useEffect(() => {
    const update = () => {
      setStationState(radioStore.getStationState());
    };
    const unsubscribe = radioStore.subscribe(update);
    const unsubSchedule = scheduleStore.subscribe(() => {
      setCurrentShow(scheduleStore.getCurrentShow());
    });
    update();
    setCurrentShow(scheduleStore.getCurrentShow());
    return () => {
      unsubscribe();
      unsubSchedule();
    };
  }, []);

  useEffect(() => {
    const updateUnread = () => {
      setUnreadChatCount(chatStore.getUnreadCount());
    };
    const unsubscribeChat = chatStore.subscribe(updateUnread);
    return () => unsubscribeChat();
  }, []);

  // Clear unread badge when user switches to mobile Chat section
  useEffect(() => {
    if (mobileTab === 'chat') {
      chatStore.clearUnread();
    }
  }, [mobileTab]);

  const discordInviteUrl = stationState.discord_url || 'https://discord.gg/9AksstuAC';
  const whatsappChannelUrl = 'https://whatsapp.com/channel/0029VbE8iyG6BIEmBpfKPK0g';

  return (
    <div className="relative h-screen bg-[#07080b] text-[#f3f4f6] flex flex-col font-sans overflow-hidden">
      {/* Background Graphic */}
      <div
        className="fixed inset-0 bg-cover bg-center bg-no-repeat pointer-events-none"
        style={{ backgroundImage: `url('/fondo.png')` }}
      />
      <div className="fixed inset-0 bg-gradient-to-b from-[#07080b]/75 via-[#07080b]/50 to-[#07080b]/85 pointer-events-none" />

      {/* Top Header */}
      <header className="relative z-30 flex items-center justify-between px-4 sm:px-6 py-3 border-b border-white/5 glass-panel-subtle shrink-0">
        {/* Mobile Brand & Hamburger */}
        <div className="flex items-center gap-3 lg:hidden">
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/5"
          >
            {isMobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
          <img
            src="/logo_nexo_radio.png"
            alt="RADIO NEXO"
            className="h-8 w-auto object-contain filter drop-shadow-[0_0_8px_rgba(229,180,95,0.4)]"
          />
        </div>

        {/* Desktop Live Status Pill (replaces unused search bar) */}
        <div className="hidden lg:flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/10">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
          </span>
          <span className="text-[11px] font-black uppercase tracking-wider text-rose-400">
            Al Aire
          </span>
          <span className="text-white/20">·</span>
          <span className="text-xs font-semibold text-white truncate max-w-[240px]">
            {stationState.current_song_title && stationState.current_song_title !== 'Summer Vibes'
              ? stationState.current_song_title
              : currentShow.title}
          </span>
          <span className="text-[10px] text-[#e5b45f] font-medium hidden xl:inline">
            ({currentShow.timeSlot})
          </span>
        </div>

        {/* Right Top Header Actions */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Permanent PWA Install App button (Desktop & Mobile) */}
          <InstallAppHeaderButton />

          {/* PWA Push Notifications Opt-in Bell */}
          <PushNotificationButton />

          {/* Listener counter pill */}
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-medium text-gray-300">
            <Users className="w-3.5 h-3.5 text-[#e5b45f]" />
            <span>
              <strong suppressHydrationWarning className="text-white font-semibold">{stationState.listeners_count.toLocaleString()}</strong> {stationState.listeners_count === 1 ? 'oyente' : 'oyentes'}
            </span>
          </div>

          {/* Desktop Toggle Chat Panel Button */}
          <button
            onClick={() => setIsDesktopChatVisible((prev) => !prev)}
            className={`hidden lg:flex items-center gap-2 px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-full text-xs font-semibold transition-all border cursor-pointer ${
              isDesktopChatVisible
                ? 'bg-[#e5b45f]/15 border-[#e5b45f]/30 text-[#e5b45f] hover:bg-[#e5b45f]/25 shadow-sm shadow-[#e5b45f]/15'
                : 'bg-white/5 border-white/10 text-gray-300 hover:text-white hover:bg-white/10'
            }`}
            title={isDesktopChatVisible ? 'Ocultar panel interactivo' : 'Mostrar panel interactivo (Chat / Programación)'}
          >
            <MessageSquare className="w-3.5 h-3.5 text-[#e5b45f]" />
            <span>{isDesktopChatVisible ? 'Ocultar chat' : 'Mostrar chat'}</span>
            {unreadChatCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#e5b45f] text-black text-[10px] font-bold">
                {unreadChatCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Mobile Menu Dropdown */}
      {isMobileMenuOpen && (
        <div className="lg:hidden p-4 bg-[#0d0f14] border-b border-white/10 space-y-2 animate-in slide-in-from-top-4 duration-200 z-40 relative">
          <button
            onClick={() => {
              setIsMobileMenuOpen(false);
              setMobileTab('home');
            }}
            className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl font-medium text-sm ${
              mobileTab === 'home' ? 'text-[#e5b45f] bg-[#e5b45f]/15' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Radio className="w-4 h-4" />
            En vivo
          </button>
          <button
            onClick={() => {
              setIsMobileMenuOpen(false);
              setMobileTab('schedule');
            }}
            className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl font-medium text-sm ${
              mobileTab === 'schedule' ? 'text-[#e5b45f] bg-[#e5b45f]/15' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Calendar className="w-4 h-4" />
            Programación
          </button>
          <button
            onClick={() => {
              setIsMobileMenuOpen(false);
              setMobileTab('chat');
            }}
            className={`w-full flex items-center justify-between px-4 py-2.5 rounded-xl font-medium text-sm transition-all ${
              mobileTab === 'chat'
                ? 'text-[#e5b45f] bg-[#e5b45f]/15'
                : 'text-gray-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <div className="flex items-center gap-3">
              <MessageSquare className="w-4 h-4 text-[#e5b45f]" />
              Chat en vivo
            </div>
            {unreadChatCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[#e5b45f] text-black text-[10px] font-bold">
                {unreadChatCount}
              </span>
            )}
          </button>
          <button
            onClick={() => {
              setIsMobileMenuOpen(false);
              setIsRequestModalOpen(true);
            }}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl font-medium text-sm text-[#e5b45f] bg-[#e5b45f]/10 border border-[#e5b45f]/20 hover:bg-[#e5b45f]/20 transition-all"
          >
            <Music className="w-4 h-4 text-[#e5b45f]" />
            Pedir una canción
          </button>
          <a
            href={discordInviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl font-semibold text-sm text-[#5865F2] bg-[#5865F2]/10 border border-[#5865F2]/20"
          >
            <span>Unirse a Discord</span>
            <ExternalLink className="w-4 h-4" />
          </a>
          <a
            href={whatsappChannelUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl font-semibold text-sm text-[#25D366] bg-[#25D366]/10 border border-[#25D366]/25"
          >
            <span>Canal de WhatsApp</span>
            <ExternalLink className="w-4 h-4" />
          </a>
          <Link
            href="/studio/login"
            className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl font-medium text-sm text-gray-400 hover:text-[#e5b45f]"
          >
            <span>Acceso NEXO Studio</span>
            <ExternalLink className="w-4 h-4" />
          </Link>
        </div>
      )}

      {/* Main Body Workspace (Height: Remaining Viewport) */}
      <div className="relative z-10 flex flex-1 min-h-0 overflow-hidden">
        {/* ========================================================= */}
        {/* DESKTOP LEFT SIDEBAR */}
        {/* ========================================================= */}
        <aside className="hidden lg:flex flex-col justify-between w-60 xl:w-64 p-5 glass-panel border-r border-white/5 shrink-0 overflow-y-auto">
          <div>
            {/* Logo */}
            <div className="flex items-center gap-3 mb-8">
              <img
                src="/logo_nexo_radio.png"
                alt="RADIO NEXO"
                className="h-9 w-auto object-contain filter drop-shadow-[0_0_12px_rgba(229,180,95,0.4)]"
              />
            </div>

            {/* Navigation */}
            <nav className="space-y-1.5">
              <button
                onClick={() => {
                  setDesktopPanelTab('chat');
                  setIsDesktopChatVisible(true);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-medium text-sm transition-all cursor-pointer ${
                  desktopPanelTab === 'chat' && isDesktopChatVisible
                    ? 'text-[#e5b45f] bg-[#e5b45f]/15 border border-[#e5b45f]/30 shadow-sm shadow-[#e5b45f]/20 font-bold'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Radio className="w-4 h-4 text-[#e5b45f]" />
                En vivo
              </button>

              <button
                onClick={() => {
                  setDesktopPanelTab('schedule');
                  setIsDesktopChatVisible(true);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-medium text-sm transition-all cursor-pointer ${
                  desktopPanelTab === 'schedule' && isDesktopChatVisible
                    ? 'text-[#e5b45f] bg-[#e5b45f]/15 border border-[#e5b45f]/30 shadow-sm shadow-[#e5b45f]/20 font-bold'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Calendar className="w-4 h-4" />
                Programación
              </button>

              <button
                onClick={() => {
                  setDesktopPanelTab('chat');
                  setIsDesktopChatVisible(true);
                }}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-sm text-gray-400 hover:text-white hover:bg-white/5 transition-all cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <MessageSquare className="w-4 h-4 text-[#e5b45f]" />
                  <span>Chat en vivo</span>
                </div>
                {unreadChatCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#e5b45f] text-black text-[10px] font-bold">
                    {unreadChatCount}
                  </span>
                )}
              </button>

              {/* Discord Link */}
              <a
                href={discordInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-sm text-gray-400 hover:text-white hover:bg-[#5865F2]/15 hover:border-[#5865F2]/30 border border-transparent transition-all group"
              >
                <div className="flex items-center gap-3">
                  <svg className="w-4 h-4 text-[#5865F2] fill-current group-hover:scale-110 transition-transform" viewBox="0 0 24 24">
                    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
                  </svg>
                  <span>Discord</span>
                </div>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#5865F2]/20 text-[#5865F2] border border-[#5865F2]/30">
                  Unirse
                </span>
              </a>

              {/* WhatsApp Channel Link */}
              <a
                href={whatsappChannelUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-sm text-gray-400 hover:text-white hover:bg-[#25D366]/15 hover:border-[#25D366]/30 border border-transparent transition-all group"
              >
                <div className="flex items-center gap-3">
                  <svg className="w-4 h-4 text-[#25D366] fill-current group-hover:scale-110 transition-transform" viewBox="0 0 24 24">
                    <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.469 3.484 1.344 5l-1.406 5.156 5.281-1.391c1.469.797 3.109 1.219 4.75 1.219 5.516 0 9.969-4.453 9.969-9.984 0-5.516-4.453-9.969-9.969-9.969zm5.813 14.094c-.25.703-1.438 1.344-2 1.422-.516.078-1.188.109-1.922-.125-.453-.141-1.031-.344-1.766-.656-3.109-1.344-5.141-4.5-5.297-4.703-.156-.203-1.266-1.688-1.266-3.219s.797-2.281 1.078-2.594c.281-.312.625-.391.828-.391s.422.016.609.016c.188 0 .453-.078.703.531.266.625.891 2.172.969 2.328.078.156.125.344.031.547-.109.203-.156.344-.312.531-.156.188-.328.406-.469.547-.156.156-.328.328-.141.641.188.312.828 1.359 1.781 2.203 1.219 1.094 2.25 1.438 2.562 1.594.312.156.5.125.688-.078.188-.203.781-.922 1-.1.219-.312.422-.266.719-.156.297.109 1.875.891 2.203 1.047.328.156.547.234.625.375.078.141.078.812-.172 1.516z"/>
                  </svg>
                  <span>WhatsApp</span>
                </div>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#25D366]/20 text-[#25D366] border border-[#25D366]/30">
                  Seguir
                </span>
              </a>
            </nav>
          </div>

          {/* Sidebar Footer */}
          <div className="space-y-4 pt-4 border-t border-white/5">
            <Link
              href="/studio/login"
              className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold text-gray-400 hover:text-[#e5b45f] bg-white/5 hover:bg-[#e5b45f]/10 border border-white/5 hover:border-[#e5b45f]/30 transition-all"
            >
              <span>Acceso NEXO Studio</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>

            <div className="text-[10px] tracking-widest uppercase text-gray-500 font-semibold text-center">
              DONDE TODO CONECTA
            </div>
          </div>
        </aside>

        {/* ========================================================= */}
        {/* CENTER STAGE & REORGANIZED RIGHT CHAT HUB */}
        {/* ========================================================= */}
        <div className="flex-1 flex flex-col lg:flex-row min-w-0 h-full overflow-hidden">
          {/* Main Stage (Always mounted so live radio audio NEVER cuts when switching mobile tabs!) */}
          <main
            className={`${
              mobileTab === 'home' ? 'flex' : 'hidden lg:flex'
            } flex-1 flex-col justify-between p-4 sm:p-5 lg:p-6 overflow-y-auto scrollbar-thin`}
          >
            {/* Top Stage Tagline & Station Slogan */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2 shrink-0">
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#e5b45f] opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-[#e5b45f]"></span>
                  </span>
                  <span className="text-[10px] sm:text-[11px] font-bold text-[#e5b45f] tracking-widest uppercase">
                    Señal Oficial en Vivo · Frecuencia HD
                  </span>
                </div>
                <h1 className="text-lg sm:text-xl font-black tracking-tight text-white uppercase leading-tight">
                  Más que música, somos <span className="text-[#e5b45f]">conexión.</span>
                </h1>
              </div>

              {/* Quick Program Pill */}
              <button
                onClick={() => {
                  setDesktopPanelTab('schedule');
                  setIsDesktopChatVisible(true);
                  if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                    setMobileTab('schedule');
                  }
                }}
                className="self-start sm:self-center flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-[#e5b45f]/10 border border-white/10 hover:border-[#e5b45f]/30 transition-all text-left group shrink-0 cursor-pointer"
                title="Ver programación completa"
              >
                <div className="w-7 h-7 rounded-lg overflow-hidden shrink-0 bg-neutral-800 border border-white/10">
                  <img src="/cover_default.webp" alt="NEXO Morning" className="w-full h-full object-cover" />
                </div>
                <div>
                  <span className="text-[9px] text-[#e5b45f] font-semibold flex items-center gap-1">
                    <Calendar className="w-2.5 h-2.5" />
                    Al aire · {currentShow.timeSlot}
                  </span>
                  <h4 className="text-xs font-bold text-white group-hover:text-[#e5b45f] transition-colors truncate max-w-[140px]">
                    {currentShow.title}
                  </h4>
                </div>
                <ChevronRight className="w-3 h-3 text-gray-400 group-hover:text-[#e5b45f] transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>

            {/* Center Vinyl & Live Radio Player */}
            <div className="my-auto py-1 sm:py-2 flex flex-col items-center justify-center">
              <PublicPlayer onOpenRequestModal={() => setIsRequestModalOpen(true)} />
            </div>

            {/* Compact Community Bar: Discord + WhatsApp Channel side by side */}
            <div className="mt-2 shrink-0 flex justify-center">
              <div className="w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={discordInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative overflow-hidden flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-gradient-to-r from-[#5865F2]/20 via-[#121526]/90 to-[#5865F2]/15 border border-[#5865F2]/30 hover:border-[#5865F2]/60 backdrop-blur-xl shadow-lg shadow-black/30 transition-all group cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-[#5865F2] flex items-center justify-center text-white shadow-md shadow-[#5865F2]/40 shrink-0 group-hover:scale-105 transition-transform">
                      <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                        <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-white truncate">Comunidad Discord</h3>
                      <p className="text-[10px] text-gray-400 truncate">Pide temas y comparte 24/7</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-bold text-[11px] text-white bg-[#5865F2] group-hover:bg-[#4752c4] shadow-md shadow-[#5865F2]/30 transition-all shrink-0">
                    <span>Unirme</span>
                    <ExternalLink className="w-3 h-3" />
                  </span>
                </a>

                <a
                  href={whatsappChannelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative overflow-hidden flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-gradient-to-r from-[#25D366]/20 via-[#0e1f17]/90 to-[#25D366]/15 border border-[#25D366]/30 hover:border-[#25D366]/60 backdrop-blur-xl shadow-lg shadow-black/30 transition-all group cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-[#25D366] flex items-center justify-center text-black shadow-md shadow-[#25D366]/40 shrink-0 group-hover:scale-105 transition-transform">
                      <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                        <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.469 3.484 1.344 5l-1.406 5.156 5.281-1.391c1.469.797 3.109 1.219 4.75 1.219 5.516 0 9.969-4.453 9.969-9.984 0-5.516-4.453-9.969-9.969-9.969zm5.813 14.094c-.25.703-1.438 1.344-2 1.422-.516.078-1.188.109-1.922-.125-.453-.141-1.031-.344-1.766-.656-3.109-1.344-5.141-4.5-5.297-4.703-.156-.203-1.266-1.688-1.266-3.219s.797-2.281 1.078-2.594c.281-.312.625-.391.828-.391s.422.016.609.016c.188 0 .453-.078.703.531.266.625.891 2.172.969 2.328.078.156.125.344.031.547-.109.203-.156.344-.312.531-.156.188-.328.406-.469.547-.156.156-.328.328-.141.641.188.312.828 1.359 1.781 2.203 1.219 1.094 2.25 1.438 2.562 1.594.312.156.5.125.688-.078.188-.203.781-.922 1-.1.219-.312.422-.266.719-.156.297.109 1.875.891 2.203 1.047.328.156.547.234.625.375.078.141.078.812-.172 1.516z"/>
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-white truncate">Canal de WhatsApp</h3>
                      <p className="text-[10px] text-gray-400 truncate">Avisos en vivo y novedades</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-bold text-[11px] text-black bg-[#25D366] group-hover:bg-[#20bd5a] shadow-md shadow-[#25D366]/30 transition-all shrink-0">
                    <span>Seguir</span>
                    <ExternalLink className="w-3 h-3" />
                  </span>
                </a>
              </div>
            </div>
          </main>

          {/* ========================================================= */}
          {/* MOBILE NATIVE FULL-SECTION VIEWS (CHAT & SCHEDULE) */}
          {/* ========================================================= */}
          {mobileTab === 'chat' && (
            <section className="lg:hidden flex-1 flex flex-col min-h-0 overflow-hidden bg-[#0a0c10]/95">
              <LiveChatView />
            </section>
          )}

          {mobileTab === 'schedule' && (
            <section className="lg:hidden flex-1 flex flex-col min-h-0 overflow-hidden bg-[#0a0c10]/95">
              <ScheduleView />
            </section>
          )}

          {/* ========================================================= */}
          {/* RIGHT INTERACTIVE HUB: DESKTOP CHAT & SCHEDULE (FULL HEIGHT) */}
          {/* ========================================================= */}
          {isDesktopChatVisible && (
            <aside className="hidden lg:flex flex-col w-[380px] xl:w-[420px] 2xl:w-[460px] h-full shrink-0 border-l border-white/10 bg-[#080a0e]/95 backdrop-blur-2xl z-20 shadow-2xl animate-in slide-in-from-right-4 duration-300">
              {/* Unified Header & Tab Switcher */}
              <div className="flex items-center justify-between px-3 py-2 border-b border-white/10 bg-white/[0.02] shrink-0">
                <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/5">
                  <button
                    onClick={() => setDesktopPanelTab('chat')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      desktopPanelTab === 'chat'
                        ? 'bg-[#e5b45f] text-black shadow-md font-bold'
                        : 'text-gray-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Chat en vivo</span>
                    {unreadChatCount > 0 && desktopPanelTab !== 'chat' && (
                      <span className="px-1.5 py-0.2 rounded-full bg-[#e5b45f] text-black text-[9px] font-bold">
                        {unreadChatCount}
                      </span>
                    )}
                  </button>

                  <button
                    onClick={() => setDesktopPanelTab('schedule')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      desktopPanelTab === 'schedule'
                        ? 'bg-[#e5b45f] text-black shadow-md font-bold'
                        : 'text-gray-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Programación</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href={discordInviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#5865F2]/20 hover:bg-[#5865F2] text-[#5865F2] hover:text-white border border-[#5865F2]/30 text-[11px] font-semibold transition-all shadow-sm"
                    title="Servidor de Discord"
                  >
                    <svg className="w-3 h-3 fill-current" viewBox="0 0 24 24">
                      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
                    </svg>
                    <span>Discord</span>
                  </a>

                  {/* Collapse Button */}
                  <button
                    onClick={() => setIsDesktopChatVisible(false)}
                    className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    title="Ocultar panel lateral"
                  >
                    <PanelRightClose className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Panel Body: Full Height message feed or schedule without double header */}
              <div className="flex-1 min-h-0 overflow-hidden relative">
                {desktopPanelTab === 'chat' ? (
                  <LiveChatView hideHeader onClose={() => setIsDesktopChatVisible(false)} />
                ) : (
                  <ScheduleView hideHeader onClose={() => setIsDesktopChatVisible(false)} />
                )}
              </div>
            </aside>
          )}

          {/* Floating Re-Open Chat Pill (When collapsed on Desktop) */}
          {!isDesktopChatVisible && (
            <div className="hidden lg:block fixed bottom-6 right-6 z-30 animate-in fade-in zoom-in-95 duration-200">
              <button
                onClick={() => {
                  setDesktopPanelTab('chat');
                  setIsDesktopChatVisible(true);
                }}
                className="flex items-center gap-2.5 px-4 py-3 rounded-full bg-gradient-to-r from-[#e5b45f] to-[#f3c87a] hover:from-[#f3c87a] hover:to-[#e5b45f] text-black font-bold text-xs uppercase tracking-wider shadow-2xl shadow-[#e5b45f]/30 active:scale-95 transition-all border border-[#e5b45f]/50 cursor-pointer"
                title="Abrir chat en vivo"
              >
                <MessageSquare className="w-4 h-4 fill-current" />
                <span>Abrir Chat</span>
                {unreadChatCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-black text-[#e5b45f] text-[10px] font-black">
                    {unreadChatCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="lg:hidden flex items-center justify-around py-2.5 px-2 glass-panel border-t border-white/10 sticky bottom-0 z-30 shrink-0">
        <button
          onClick={() => setMobileTab('home')}
          className={`flex flex-col items-center gap-1 transition-colors cursor-pointer ${
            mobileTab === 'home' ? 'text-[#e5b45f]' : 'text-gray-400 hover:text-white'
          }`}
        >
          <Radio className="w-5 h-5" />
          <span className="text-[10px] font-medium">Inicio</span>
        </button>
        <button
          onClick={() => setMobileTab('schedule')}
          className={`flex flex-col items-center gap-1 transition-colors cursor-pointer ${
            mobileTab === 'schedule' ? 'text-[#e5b45f]' : 'text-gray-400 hover:text-white'
          }`}
        >
          <Calendar className="w-5 h-5" />
          <span className="text-[10px] font-medium">Programación</span>
        </button>
        <button
          onClick={() => setMobileTab('chat')}
          className={`relative flex flex-col items-center gap-1 transition-colors cursor-pointer ${
            mobileTab === 'chat' ? 'text-[#e5b45f]' : 'text-gray-400 hover:text-white'
          }`}
        >
          <div className="relative">
            <MessageSquare className="w-5 h-5" />
            {unreadChatCount > 0 && mobileTab !== 'chat' && (
              <span className="absolute -top-1.5 -right-2 px-1.5 py-0.2 rounded-full bg-[#e5b45f] text-black text-[9px] font-bold animate-pulse">
                {unreadChatCount}
              </span>
            )}
          </div>
          <span className="text-[10px] font-medium">Chat</span>
        </button>
        <a
          href={discordInviteUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-col items-center gap-1 text-gray-400 hover:text-[#5865F2] transition-colors"
        >
          <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
            <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
          </svg>
          <span className="text-[10px] font-medium">Discord</span>
        </a>
      </nav>

      {/* Song Request Modal */}
      <RequestModal
        isOpen={isRequestModalOpen}
        onClose={() => setIsRequestModalOpen(false)}
      />

      {/* Welcome Name Modal (Mobile & Desktop) */}
      <WelcomeNameModal
        isOpen={isWelcomeModalOpen}
        onClose={() => setIsWelcomeModalOpen(false)}
      />

      {/* Push Notifications Permission Popup (shows cleanly once welcome modal closes) */}
      <PushPermissionPrompt blockedByOtherModal={isWelcomeModalOpen} />
    </div>
  );
}
