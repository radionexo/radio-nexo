'use client';

import React, { useEffect, useState } from 'react';

export default function AppSplashScreen() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      // Show sleek native launch splash once per app session (especially noticeable in installed PWA)
      const shown = sessionStorage.getItem('nexo_splash_shown_v1');
      if (shown) return;
      sessionStorage.setItem('nexo_splash_shown_v1', '1');
      setVisible(true);
      const timer = setTimeout(() => setVisible(false), 1100);
      return () => clearTimeout(timer);
    } catch {
      return;
    }
  }, []);

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#050608] animate-splash-out pointer-events-none select-none">
      <div className="absolute w-72 h-72 rounded-full bg-[#e5b45f]/15 blur-3xl animate-pulse" />
      <div className="relative flex flex-col items-center gap-4">
        <div className="w-24 h-24 rounded-3xl p-0.5 bg-gradient-to-tr from-[#b9832d] via-[#f5cd82] to-[#7c5318] shadow-2xl shadow-[#e5b45f]/30">
          <div className="w-full h-full rounded-[22px] bg-[#0a0c11] flex items-center justify-center overflow-hidden">
            <img
              src="/icon-192.png"
              alt="RADIO NEXO"
              className="w-18 h-18 object-contain drop-shadow-[0_0_16px_rgba(229,180,95,0.55)]"
            />
          </div>
        </div>
        <div className="text-center">
          <p className="font-display text-lg font-bold tracking-[0.22em] text-white uppercase">
            RADIO <span className="text-[#e5b45f]">NEXO</span>
          </p>
          <p className="text-[10px] tracking-[0.28em] text-[#e5b45f]/80 uppercase mt-1 font-semibold">
            Donde Todo Conecta
          </p>
        </div>
      </div>
    </div>
  );
}
