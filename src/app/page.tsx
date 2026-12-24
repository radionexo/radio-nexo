'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Radio,
  Calendar,
  MessageSquare,
  Users,
  Music,
  ChevronRight,
  ExternalLink,
  PanelRightClose,
  Compass,
  Play,
  Pause,
  Sparkles,
} from 'lucide-react';
import PublicPlayer from '@/components/public/PublicPlayer';
import AppSplashScreen from '@/components/public/AppSplashScreen';
import { InstallAppHeaderButton } from '@/components/public/PwaInstallPrompt';
import PushNotificationButton from '@/components/public/PushNotificationButton';
import PushPermissionPrompt from '@/components/public/PushPermissionPrompt';
import RequestModal from '@/components/public/RequestModal';
import WelcomeNameModal from '@/components/public/WelcomeNameModal';
import { LiveChatView } from '@/components/public/LiveChat';
import ScheduleView from '@/components/public/ScheduleView';
import { radioStore } from '@/lib/radioStore';
import { chatStore } from '@/lib/chatStore';
import { scheduleStore, ScheduleItem } from '@/lib/scheduleStore';
import { publicPlayerBus, PublicPlayerSnapshot } from '@/lib/publicPlayerBus';
import { hapticTap } from '@/lib/artworkService';
import { StationState } from '@/lib/types';

type MobileTab = 'home' | 'chat' | 'schedule' | 'community';

export default function NexoRadioPublicPage() {
  const [stationState, setStationState] = useState<StationState>(radioStore.getStationState());
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>('home');
  const [isDesktopChatVisible, setIsDesktopChatVisible] = useState(true);
  const [desktopPanelTab, setDesktopPanelTab] = useState<'chat' | 'schedule'>('chat');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [currentShow, setCurrentShow] = useState<ScheduleItem>(() => scheduleStore.getCurrentShow());
  const [isWelcomeModalOpen, setIsWelcomeModalOpen] = useState(false);
  const [playerSnap, setPlayerSnap] = useState<PublicPlayerSnapshot>(() => publicPlayerBus.getSnapshot());

  useEffect(() => {
    if (!chatStore.hasCustomName()) {
      setIsWelcomeModalOpen(true);
    }
  }, []);

  useEffect(() => {
    const update = () => setStationState(radioStore.getStationState());
    const unsubscribe = radioStore.subscribe(update);
    const unsubSchedule = scheduleStore.subscribe(() => {
      setCurrentShow(scheduleStore.getCurrentShow());
    });
    const unsubPlayer = publicPlayerBus.subscribe(setPlayerSnap);
    update();
    setCurrentShow(scheduleStore.getCurrentShow());
    return () => {
      unsubscribe();
      unsubSchedule();
      unsubPlayer();
    };
  }, []);

  useEffect(() => {
    const updateUnread = () => setUnreadChatCount(chatStore.getUnreadCount());
    const unsubscribeChat = chatStore.subscribe(updateUnread);
    return () => unsubscribeChat();
  }, []);

  useEffect(() => {
    if (mobileTab === 'chat') {
      chatStore.clearUnread();
    }
  }, [mobileTab]);

  const discordInviteUrl = stationState.discord_url || 'https://discord.gg/9AksstuAC';
  const whatsappChannelUrl = 'https://whatsapp.com/channel/0029VbE8iyG6BIEmBpfKPK0g';

  return (
    <div className="relative h-dvh-app bg-[#050608] text-[#f4f5f7] flex flex-col font-sans overflow-hidden">
      {/* Native Launch Splash Screen */}
      <AppSplashScreen />

      {/* Atmospheric Obsidian Studio Background */}
      <div
        className="fixed inset-0 bg-cover bg-center bg-no-repeat pointer-events-none opacity-35 scale-105"
        style={{ backgroundImage: `url('/fondo.png')` }}
      />
      <div className="fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(229,180,95,0.12),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(244,63,94,0.08),transparent_50%),linear-gradient(180deg,rgba(5,6,8,0.82)_0%,rgba(5,6,8,0.92)_55%,rgba(5,6,8,0.98)_100%)] pointer-events-none" />

      {/* ========================================================= */}
      {/* TOP APP HEADER (SAFE-AREA AWARE FOR INSTALLED MOBILE PWA) */}
      {/* ========================================================= */}
      <header className="relative z-30 pt-safe border-b border-white/[0.06] glass-panel-subtle shrink-0">
        <div className="flex items-center justify-between px-4 sm:px-6 h-14">
          {/* Mobile Brand Mark */}
          <div className="flex items-center gap-2.5 lg:hidden">
            <img
              src="/logo_nexo_radio.png"
              alt="RADIO NEXO"
              className="h-7 w-auto object-contain drop-shadow-[0_0_10px_rgba(229,180,95,0.4)]"
            />
            <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-[10px] font-semibold text-gray-300">
              <Users className="w-3 h-3 text-[#e5b45f]" />
              <span suppressHydrationWarning className="text-white font-bold">
                {stationState.listeners_count.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Desktop Live Telemetry Pill */}
          <div className="hidden lg:flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/[0.08]">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500" />
            </span>
            <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-rose-400">
              Al Aire
            </span>
            <span className="text-white/20">·</span>
            <span className="text-xs font-semibold text-white truncate max-w-[260px]">
              {stationState.current_song_title && stationState.current_song_title !== 'Summer Vibes'
                ? stationState.current_song_title
                : currentShow.title}
            </span>
            <span className="text-[10px] text-[#e5b45f] font-medium hidden xl:inline">
              ({currentShow.timeSlot})
            </span>
          </div>

          {/* Right Header Actions */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            <InstallAppHeaderButton />
            <PushNotificationButton />

            {/* Desktop Listener Counter */}
            <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-xs font-medium text-gray-300">
              <Users className="w-3.5 h-3.5 text-[#e5b45f]" />
              <span>
                <strong suppressHydrationWarning className="text-white font-semibold">
                  {stationState.listeners_count.toLocaleString()}
                </strong>{' '}
                {stationState.listeners_count === 1 ? 'oyente' : 'oyentes'}
              </span>
            </div>

            {/* Desktop Toggle Interactive Hub */}
            <button
              onClick={() => setIsDesktopChatVisible((prev) => !prev)}
              className={`hidden lg:flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border cursor-pointer ${
                isDesktopChatVisible
                  ? 'bg-[#e5b45f]/15 border-[#e5b45f]/35 text-[#e5b45f] hover:bg-[#e5b45f]/25'
                  : 'bg-white/5 border-white/10 text-gray-300 hover:text-white hover:bg-white/10'
              }`}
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
        </div>
      </header>

      {/* ========================================================= */}
      {/* MAIN APP WORKSPACE */}
      {/* ========================================================= */}
      <div className="relative z-10 flex flex-1 min-h-0 overflow-hidden">
        {/* DESKTOP LEFT SIDEBAR */}
        <aside className="hidden lg:flex flex-col justify-between w-60 xl:w-64 p-5 glass-panel border-r border-white/[0.06] shrink-0 overflow-y-auto">
          <div>
            <div className="flex items-center gap-3 mb-8 px-1">
              <img
                src="/logo_nexo_radio.png"
                alt="RADIO NEXO"
                className="h-9 w-auto object-contain drop-shadow-[0_0_14px_rgba(229,180,95,0.4)]"
              />
            </div>

            <nav className="space-y-1.5">
              <button
                onClick={() => {
                  setDesktopPanelTab('chat');
                  setIsDesktopChatVisible(true);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-medium text-sm transition-all cursor-pointer ${
                  desktopPanelTab === 'chat' && isDesktopChatVisible
                    ? 'text-[#e5b45f] bg-[#e5b45f]/12 border border-[#e5b45f]/30 font-bold'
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
                    ? 'text-[#e5b45f] bg-[#e5b45f]/12 border border-[#e5b45f]/30 font-bold'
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

              <div className="pt-3 mt-3 border-t border-white/[0.06] space-y-1.5">
                <p className="px-3.5 text-[10px] font-bold uppercase tracking-[0.16em] text-gray-500">
                  Comunidad
                </p>

                <a
                  href={discordInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-sm text-gray-400 hover:text-white hover:bg-[#5865F2]/15 border border-transparent hover:border-[#5865F2]/30 transition-all group"
                >
                  <div className="flex items-center gap-3">
                    <svg className="w-4 h-4 text-[#5865F2] fill-current group-hover:scale-110 transition-transform" viewBox="0 0 24 24">
                      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
                    </svg>
                    <span>Discord</span>
                  </div>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#5865F2]/20 text-[#818cf8]">
                    Unirse
                  </span>
                </a>

                <a
                  href={whatsappChannelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium text-sm text-gray-400 hover:text-white hover:bg-[#25D366]/15 border border-transparent hover:border-[#25D366]/30 transition-all group"
                >
                  <div className="flex items-center gap-3">
                    <svg className="w-4 h-4 text-[#25D366] fill-current group-hover:scale-110 transition-transform" viewBox="0 0 24 24">
                      <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.469 3.484 1.344 5l-1.406 5.156 5.281-1.391c1.469.797 3.109 1.219 4.75 1.219 5.516 0 9.969-4.453 9.969-9.984 0-5.516-4.453-9.969-9.969-9.969zm5.813 14.094c-.25.703-1.438 1.344-2 1.422-.516.078-1.188.109-1.922-.125-.453-.141-1.031-.344-1.766-.656-3.109-1.344-5.141-4.5-5.297-4.703-.156-.203-1.266-1.688-1.266-3.219s.797-2.281 1.078-2.594c.281-.312.625-.391.828-.391s.422.016.609.016c.188 0 .453-.078.703.531.266.625.891 2.172.969 2.328.078.156.125.344.031.547-.109.203-.156.344-.312.531-.156.188-.328.406-.469.547-.156.156-.328.328-.141.641.188.312.828 1.359 1.781 2.203 1.219 1.094 2.25 1.438 2.562 1.594.312.156.5.125.688-.078.188-.203.781-.922 1-.1.219-.312.422-.266.719-.156.297.109 1.875.891 2.203 1.047.328.156.547.234.625.375.078.141.078.812-.172 1.516z"/>
                    </svg>
                    <span>WhatsApp</span>
                  </div>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#25D366]/20 text-[#25D366]">
                    Seguir
                  </span>
                </a>
              </div>
            </nav>
          </div>

          <div className="space-y-4 pt-4 border-t border-white/[0.06]">
            <Link
              href="/studio/login"
              className="flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold text-gray-400 hover:text-[#e5b45f] bg-white/[0.03] hover:bg-[#e5b45f]/10 border border-white/[0.06] hover:border-[#e5b45f]/30 transition-all"
            >
              <span>Acceso NEXO Studio</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
            <div className="text-[10px] tracking-[0.22em] uppercase text-gray-500 font-semibold text-center">
              DONDE TODO CONECTA
            </div>
          </div>
        </aside>

        {/* CENTER STAGE + RIGHT DESKTOP HUB */}
        <div className="flex-1 flex flex-col lg:flex-row min-w-0 h-full overflow-hidden">
          {/* MAIN PLAYER STAGE (Always mounted so audio NEVER interrupts across mobile tabs!) */}
          <main
            className={`${
              mobileTab === 'home' ? 'flex' : 'hidden lg:flex'
            } flex-1 flex-col justify-between px-3 pt-2 pb-24 sm:p-5 lg:p-6 lg:pb-6 overflow-y-auto`}
          >
            {/* Desktop Top Tagline & Current Show Pill (cleanly hidden on mobile so player fills screen) */}
            <div className="hidden lg:flex items-center justify-between gap-3 mb-2 shrink-0">
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#e5b45f] opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-[#e5b45f]" />
                  </span>
                  <span className="text-[10px] font-bold text-[#e5b45f] tracking-[0.2em] uppercase">
                    Señal Oficial en Vivo · Frecuencia HD
                  </span>
                </div>
                <h1 className="font-display text-xl font-bold tracking-tight text-white uppercase leading-tight">
                  Más que música, somos <span className="text-[#e5b45f]">conexión.</span>
                </h1>
              </div>

              <button
                onClick={() => {
                  setDesktopPanelTab('schedule');
                  setIsDesktopChatVisible(true);
                }}
                className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl glass-panel-subtle hover:border-[#e5b45f]/35 transition-all text-left group shrink-0 cursor-pointer"
              >
                <div className="w-8 h-8 rounded-lg overflow-hidden shrink-0 bg-neutral-900 border border-white/10">
                  <img src="/cover_default.webp" alt="Show actual" className="w-full h-full object-cover" />
                </div>
                <div>
                  <span className="text-[9px] text-[#e5b45f] font-semibold flex items-center gap-1">
                    <Calendar className="w-2.5 h-2.5" />
                    Ahora · {currentShow.timeSlot}
                  </span>
                  <h4 className="text-xs font-bold text-white group-hover:text-[#e5b45f] transition-colors truncate max-w-[150px]">
                    {currentShow.title}
                  </h4>
                </div>
                <ChevronRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#e5b45f]" />
              </button>
            </div>

            {/* IMMERSIVE CENTER PLAYER */}
            <div className="my-auto flex flex-col items-center justify-center w-full">
              <PublicPlayer onOpenRequestModal={() => setIsRequestModalOpen(true)} />
            </div>

            {/* Desktop Compact Community Bar (Mobile has dedicated Comunidad tab!) */}
            <div className="hidden lg:flex mt-2 shrink-0 justify-center">
              <div className="w-full max-w-2xl grid grid-cols-2 gap-2.5">
                <a
                  href={discordInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-[#5865F2]/18 via-[#101322]/90 to-[#5865F2]/12 border border-[#5865F2]/25 hover:border-[#5865F2]/55 transition-all group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-[#5865F2] flex items-center justify-center text-white shadow-md shadow-[#5865F2]/30 shrink-0 group-hover:scale-105 transition-transform">
                      <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                        <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-white truncate">Comunidad Discord</h3>
                      <p className="text-[10px] text-gray-400 truncate">Cabina de voz y pedidos 24/7</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl font-bold text-[11px] text-white bg-[#5865F2] group-hover:bg-[#4752c4] shrink-0">
                    Unirme <ExternalLink className="w-3 h-3" />
                  </span>
                </a>

                <a
                  href={whatsappChannelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-[#25D366]/18 via-[#0c1d15]/90 to-[#25D366]/12 border border-[#25D366]/25 hover:border-[#25D366]/55 transition-all group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-[#25D366] flex items-center justify-center text-black shadow-md shadow-[#25D366]/30 shrink-0 group-hover:scale-105 transition-transform">
                      <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                        <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.469 3.484 1.344 5l-1.406 5.156 5.281-1.391c1.469.797 3.109 1.219 4.75 1.219 5.516 0 9.969-4.453 9.969-9.984 0-5.516-4.453-9.969-9.969-9.969zm5.813 14.094c-.25.703-1.438 1.344-2 1.422-.516.078-1.188.109-1.922-.125-.453-.141-1.031-.344-1.766-.656-3.109-1.344-5.141-4.5-5.297-4.703-.156-.203-1.266-1.688-1.266-3.219s.797-2.281 1.078-2.594c.281-.312.625-.391.828-.391s.422.016.609.016c.188 0 .453-.078.703.531.266.625.891 2.172.969 2.328.078.156.125.344.031.547-.109.203-.156.344-.312.531-.156.188-.328.406-.469.547-.156.156-.328.328-.141.641.188.312.828 1.359 1.781 2.203 1.219 1.094 2.25 1.438 2.562 1.594.312.156.5.125.688-.078.188-.203.781-.922 1-.1.219-.312.422-.266.719-.156.297.109 1.875.891 2.203 1.047.328.156.547.234.625.375.078.141.078.812-.172 1.516z"/>
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-white truncate">Canal de WhatsApp</h3>
                      <p className="text-[10px] text-gray-400 truncate">Avisos en vivo y novedades</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl font-bold text-[11px] text-black bg-[#25D366] group-hover:bg-[#20bd5a] shrink-0">
                    Seguir <ExternalLink className="w-3 h-3" />
                  </span>
                </a>
              </div>
            </div>
          </main>

          {/* ========================================================= */}
          {/* MOBILE NATIVE FULL-SCREEN TABS (CHAT / SHOWS / COMUNIDAD) */}
          {/* ========================================================= */}
          {mobileTab === 'chat' && (
            <section className="lg:hidden flex-1 flex flex-col min-h-0 overflow-hidden bg-[#06080c]/95 pb-[134px]">
              <LiveChatView />
            </section>
          )}

          {mobileTab === 'schedule' && (
            <section className="lg:hidden flex-1 flex flex-col min-h-0 overflow-hidden bg-[#06080c]/95 pb-[134px]">
              <ScheduleView />
            </section>
          )}

          {mobileTab === 'community' && (
            <section className="lg:hidden flex-1 flex flex-col min-h-0 overflow-y-auto px-4 pt-5 pb-40 space-y-4 bg-[#06080c]/90">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#e5b45f]">
                  Radio Nexo · Comunidad
                </p>
                <h2 className="font-display text-2xl font-bold text-white mt-0.5">
                  Conecta con la cabina
                </h2>
              </div>

              {/* Current Show Card */}
              <button
                type="button"
                onClick={() => setMobileTab('schedule')}
                className="w-full flex items-center gap-3.5 p-3.5 rounded-2xl glass-panel text-left active:scale-[0.98] transition-transform"
              >
                <img
                  src="/cover_default.webp"
                  alt={currentShow.title}
                  className="w-14 h-14 rounded-xl object-cover border border-[#e5b45f]/30 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#e5b45f]">
                    Al aire ahora · {currentShow.timeSlot}
                  </span>
                  <p className="text-sm font-bold text-white truncate mt-0.5">{currentShow.title}</p>
                  <p className="text-[11px] text-gray-400">Ver programación completa</p>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
              </button>

              {/* Song Request Card */}
              <button
                type="button"
                onClick={() => setIsRequestModalOpen(true)}
                className="w-full flex items-center justify-between gap-3 p-4 rounded-2xl glass-panel-gold text-left active:scale-[0.98] transition-transform"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-2xl bg-[#e5b45f] text-black flex items-center justify-center shadow-lg shadow-[#e5b45f]/30">
                    <Music className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">Pedir una canción</h3>
                    <p className="text-xs text-amber-100/75">Envía tu tema o dedicatoria al DJ</p>
                  </div>
                </div>
                <Sparkles className="w-4 h-4 text-[#e5b45f] shrink-0" />
              </button>

              {/* Discord & WhatsApp Native Cards */}
              <div className="space-y-2.5">
                <a
                  href={discordInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-gradient-to-r from-[#5865F2]/25 to-[#121526]/95 border border-[#5865F2]/35 active:scale-[0.98] transition-transform"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-[#5865F2] text-white flex items-center justify-center shadow-lg shadow-[#5865F2]/35">
                      <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
                        <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
                      </svg>
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">Servidor de Discord</h3>
                      <p className="text-xs text-gray-300/80">Entra a cabina de voz y comparte 24/7</p>
                    </div>
                  </div>
                  <ExternalLink className="w-4 h-4 text-[#818cf8] shrink-0" />
                </a>

                <a
                  href={whatsappChannelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-gradient-to-r from-[#25D366]/20 to-[#0d1f16]/95 border border-[#25D366]/35 active:scale-[0.98] transition-transform"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-[#25D366] text-black flex items-center justify-center shadow-lg shadow-[#25D366]/35">
                      <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
                        <path d="M12.031 2c-5.516 0-9.969 4.453-9.969 9.969 0 1.766.469 3.484 1.344 5l-1.406 5.156 5.281-1.391c1.469.797 3.109 1.219 4.75 1.219 5.516 0 9.969-4.453 9.969-9.984 0-5.516-4.453-9.969-9.969-9.969zm5.813 14.094c-.25.703-1.438 1.344-2 1.422-.516.078-1.188.109-1.922-.125-.453-.141-1.031-.344-1.766-.656-3.109-1.344-5.141-4.5-5.297-4.703-.156-.203-1.266-1.688-1.266-3.219s.797-2.281 1.078-2.594c.281-.312.625-.391.828-.391s.422.016.609.016c.188 0 .453-.078.703.531.266.625.891 2.172.969 2.328.078.156.125.344.031.547-.109.203-.156.344-.312.531-.156.188-.328.406-.469.547-.156.156-.328.328-.141.641.188.312.828 1.359 1.781 2.203 1.219 1.094 2.25 1.438 2.562 1.594.312.156.5.125.688-.078.188-.203.781-.922 1-.1.219-.312.422-.266.719-.156.297.109 1.875.891 2.203 1.047.328.156.547.234.625.375.078.141.078.812-.172 1.516z"/>
                      </svg>
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">Canal de WhatsApp</h3>
                      <p className="text-xs text-gray-300/80">Entérate cuando salimos en vivo</p>
                    </div>
                  </div>
                  <ExternalLink className="w-4 h-4 text-[#25D366] shrink-0" />
                </a>
              </div>

              {/* Studio Access Link */}
              <div className="pt-2">
                <Link
                  href="/studio/login"
                  className="w-full flex items-center justify-between px-4 py-3.5 rounded-2xl glass-panel text-xs font-semibold text-gray-300 active:scale-[0.98] transition-transform"
                >
                  <span>🎙️ Acceso Locutores (NEXO Studio)</span>
                  <ExternalLink className="w-3.5 h-3.5 text-[#e5b45f]" />
                </Link>
              </div>
            </section>
          )}

          {/* ========================================================= */}
          {/* DESKTOP RIGHT INTERACTIVE HUB (CHAT & PROGRAMACIÓN) */}
          {/* ========================================================= */}
          {isDesktopChatVisible && (
            <aside className="hidden lg:flex flex-col w-[380px] xl:w-[420px] 2xl:w-[460px] h-full shrink-0 border-l border-white/[0.07] bg-[#07090e]/95 backdrop-blur-2xl z-20 shadow-2xl">
              <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.07] bg-white/[0.02] shrink-0">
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

                <button
                  onClick={() => setIsDesktopChatVisible(false)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  title="Ocultar panel lateral"
                >
                  <PanelRightClose className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-hidden relative">
                {desktopPanelTab === 'chat' ? (
                  <LiveChatView hideHeader onClose={() => setIsDesktopChatVisible(false)} />
                ) : (
                  <ScheduleView hideHeader onClose={() => setIsDesktopChatVisible(false)} />
                )}
              </div>
            </aside>
          )}

          {/* Floating Re-Open Chat Pill (Desktop Collapsed) */}
          {!isDesktopChatVisible && (
            <div className="hidden lg:block fixed bottom-6 right-6 z-30">
              <button
                onClick={() => {
                  setDesktopPanelTab('chat');
                  setIsDesktopChatVisible(true);
                }}
                className="flex items-center gap-2.5 px-4 py-3 rounded-full bg-gradient-to-r from-[#e5b45f] to-[#f5cd82] text-black font-bold text-xs uppercase tracking-wider shadow-2xl shadow-[#e5b45f]/30 active:scale-95 transition-all cursor-pointer"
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

      {/* ========================================================= */}
      {/* MOBILE PERSISTENT FLOATING MINI-PLAYER (PINNED ABOVE BOTTOM BAR) */}
      {/* ========================================================= */}
      {mobileTab !== 'home' && (
        <div className="lg:hidden fixed bottom-[64px] inset-x-0 px-3 pb-2 z-40 pointer-events-none">
          <div
            onClick={() => setMobileTab('home')}
            className="pointer-events-auto flex items-center gap-3 px-3 py-2 rounded-2xl glass-panel border border-[#e5b45f]/30 shadow-2xl shadow-black/80 active:scale-[0.99] transition-transform cursor-pointer"
          >
            <div className="relative w-10 h-10 rounded-full p-[1.5px] bg-gradient-to-tr from-[#b9832d] to-[#f5cd82] shrink-0">
              <img
                src={playerSnap.artworkUrl || '/cover_default.webp'}
                alt={playerSnap.title}
                className={`w-full h-full rounded-full object-cover ${playerSnap.isPlaying ? 'animate-spin-slow' : ''}`}
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                {playerSnap.isPlaying && (
                  <span className="flex items-end gap-[2px] h-2.5 shrink-0">
                    <span className="w-[2px] h-full rounded-full bg-[#e5b45f] eq-bar eq-bar-1" />
                    <span className="w-[2px] h-full rounded-full bg-[#e5b45f] eq-bar eq-bar-2" />
                    <span className="w-[2px] h-full rounded-full bg-[#e5b45f] eq-bar eq-bar-3" />
                  </span>
                )}
                <p className="text-xs font-bold text-white truncate">{playerSnap.title}</p>
              </div>
              <p className="text-[10px] text-[#e5b45f] truncate">
                {playerSnap.liveDjName ? `🎧 ${playerSnap.liveDjName} · ` : ''}
                {playerSnap.subtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                hapticTap(14);
                publicPlayerBus.triggerTogglePlay();
              }}
              aria-label={playerSnap.isPlaying ? 'Pausar' : 'Reproducir'}
              className="w-9 h-9 rounded-full bg-[#e5b45f] text-black flex items-center justify-center shadow-md shadow-[#e5b45f]/30 active:scale-90 transition-transform shrink-0"
            >
              {playerSnap.isLoading ? (
                <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
              ) : playerSnap.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* NATIVE MOBILE BOTTOM TAB BAR (FIXED TO VIEWPORT BOTTOM) */}
      {/* ========================================================= */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-50 bg-[#090b10]/85 backdrop-blur-2xl border-t border-white/[0.09] pb-safe shadow-[0_-8px_30px_rgba(0,0,0,0.65)]">
        <div className="grid grid-cols-4 items-center px-2 pt-2 pb-0.5">
          <button
            type="button"
            onClick={() => {
              hapticTap(10);
              setMobileTab('home');
            }}
            className={`relative flex flex-col items-center gap-1 py-1 rounded-xl transition-all active:scale-90 cursor-pointer ${
              mobileTab === 'home' ? 'text-[#e5b45f]' : 'text-gray-400'
            }`}
          >
            {mobileTab === 'home' && (
              <span className="absolute -top-2 w-6 h-[2.5px] rounded-full bg-[#e5b45f] shadow-[0_0_8px_#e5b45f]" />
            )}
            <Radio className="w-5 h-5" />
            <span className="text-[10px] font-bold">En Vivo</span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap(10);
              setMobileTab('chat');
            }}
            className={`relative flex flex-col items-center gap-1 py-1 rounded-xl transition-all active:scale-90 cursor-pointer ${
              mobileTab === 'chat' ? 'text-[#e5b45f]' : 'text-gray-400'
            }`}
          >
            {mobileTab === 'chat' && (
              <span className="absolute -top-2 w-6 h-[2.5px] rounded-full bg-[#e5b45f] shadow-[0_0_8px_#e5b45f]" />
            )}
            <div className="relative">
              <MessageSquare className="w-5 h-5" />
              {unreadChatCount > 0 && mobileTab !== 'chat' && (
                <span className="absolute -top-1.5 -right-2.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-extrabold shadow">
                  {unreadChatCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-bold">Chat</span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap(10);
              setMobileTab('schedule');
            }}
            className={`relative flex flex-col items-center gap-1 py-1 rounded-xl transition-all active:scale-90 cursor-pointer ${
              mobileTab === 'schedule' ? 'text-[#e5b45f]' : 'text-gray-400'
            }`}
          >
            {mobileTab === 'schedule' && (
              <span className="absolute -top-2 w-6 h-[2.5px] rounded-full bg-[#e5b45f] shadow-[0_0_8px_#e5b45f]" />
            )}
            <Calendar className="w-5 h-5" />
            <span className="text-[10px] font-bold">Shows</span>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticTap(10);
              setMobileTab('community');
            }}
            className={`relative flex flex-col items-center gap-1 py-1 rounded-xl transition-all active:scale-90 cursor-pointer ${
              mobileTab === 'community' ? 'text-[#e5b45f]' : 'text-gray-400'
            }`}
          >
            {mobileTab === 'community' && (
              <span className="absolute -top-2 w-6 h-[2.5px] rounded-full bg-[#e5b45f] shadow-[0_0_8px_#e5b45f]" />
            )}
            <Compass className="w-5 h-5" />
            <span className="text-[10px] font-bold">Comunidad</span>
          </button>
        </div>
      </nav>

      {/* Modals */}
      <RequestModal
        isOpen={isRequestModalOpen}
        onClose={() => setIsRequestModalOpen(false)}
      />
      <WelcomeNameModal
        isOpen={isWelcomeModalOpen}
        onClose={() => setIsWelcomeModalOpen(false)}
      />
      <PushPermissionPrompt blockedByOtherModal={isWelcomeModalOpen} />
    </div>
  );
}
