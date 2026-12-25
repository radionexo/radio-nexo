'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Mic, Square, RotateCcw, Send, CheckCircle2, AlertCircle } from 'lucide-react';
import { submitVoiceNote } from '@/lib/voiceNotesStore';
import { chatStore } from '@/lib/chatStore';
import { hapticTap } from '@/lib/artworkService';

const MAX_SECONDS = 15;

interface VoiceNoteRecorderProps {
  onSuccessClose: () => void;
}

export default function VoiceNoteRecorder({ onSuccessClose }: VoiceNoteRecorderProps) {
  const [senderName, setSenderName] = useState(() => {
    const saved = chatStore.getUserName();
    return saved && !saved.startsWith('Oyente #') ? saved : '';
  });
  const [note, setNote] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);
  const [recordedMime, setRecordedMime] = useState('audio/webm');
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [isSending, setIsSending] = useState(false);
  const [isSent, setIsSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startMsRef = useRef<number>(0);

  const cleanupRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  useEffect(() => {
    return () => cleanupRecording();
  }, []);

  const pickSupportedMime = (): string => {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c)) return c;
    }
    return '';
  };

  const startRecording = async () => {
    setErrorMsg('');
    setAudioDataUrl(null);
    hapticTap(16);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const mimeType = pickSupportedMime();
      const options: MediaRecorderOptions = { audioBitsPerSecond: 24000 };
      if (mimeType) options.mimeType = mimeType;

      const recorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];
      startMsRef.current = Date.now();
      setElapsedSec(0);
      setRecordedMime(mimeType || recorder.mimeType || 'audio/webm');

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = () => {
        const finalSec = Math.max(1, Math.min(MAX_SECONDS, Math.round((Date.now() - startMsRef.current) / 1000)));
        setRecordedDuration(finalSec);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') {
            setAudioDataUrl(reader.result);
          }
        };
        reader.readAsDataURL(blob);
        cleanupRecording();
        setIsRecording(false);
      };

      recorder.start(250);
      setIsRecording(true);

      timerRef.current = setInterval(() => {
        const secs = Math.floor((Date.now() - startMsRef.current) / 1000);
        setElapsedSec(secs);
        if (secs >= MAX_SECONDS) {
          stopRecording();
        }
      }, 250);
    } catch {
      cleanupRecording();
      setIsRecording(false);
      setErrorMsg('Activa el permiso del micrófono en tu navegador para grabar tu saludo.');
    }
  };

  const stopRecording = () => {
    hapticTap(12);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecording();
      setIsRecording(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!senderName.trim() || !audioDataUrl) return;

    setIsSending(true);
    setErrorMsg('');
    const res = await submitVoiceNote({
      senderName: senderName.trim(),
      note: note.trim() || undefined,
      durationSec: recordedDuration || elapsedSec || 3,
      mimeType: recordedMime,
      audioDataUrl,
    });
    setIsSending(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'No se pudo enviar la nota de voz.');
      return;
    }

    hapticTap(20);
    setIsSent(true);
    setTimeout(() => {
      setIsSent(false);
      onSuccessClose();
    }, 2200);
  };

  if (isSent) {
    return (
      <div className="py-10 flex flex-col items-center justify-center text-center">
        <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mb-4">
          <CheckCircle2 className="w-8 h-8" />
        </div>
        <h4 className="text-xl font-bold text-white mb-1.5">¡Saludo enviado a cabina!</h4>
        <p className="text-sm text-gray-300 max-w-xs">
          El DJ ya recibió tu nota de voz y podrá ponerla al aire en Radio Nexo 🎙️
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSend} className="mt-4 space-y-4">
      {errorMsg && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-300 mb-1.5">
            Tu nombre <span className="text-[#e5b45f]">*</span>
          </label>
          <input
            type="text"
            required
            maxLength={32}
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            placeholder="Ej. Laura, Andrés..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white placeholder-gray-500 text-sm focus:outline-none focus:border-[#e5b45f]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-300 mb-1.5">
            Ciudad o dedicatoria (opcional)
          </label>
          <input
            type="text"
            maxLength={80}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ej. Saludos desde Cali..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white placeholder-gray-500 text-sm focus:outline-none focus:border-[#e5b45f]"
          />
        </div>
      </div>

      {/* Voice Recorder Stage */}
      <div className="p-4 rounded-2xl bg-black/40 border border-white/10 flex flex-col items-center gap-3 text-center">
        {!audioDataUrl ? (
          <>
            <button
              type="button"
              onClick={isRecording ? stopRecording : startRecording}
              className={`w-18 h-18 rounded-full flex items-center justify-center transition-all active:scale-90 cursor-pointer ${
                isRecording
                  ? 'bg-rose-500 text-white shadow-[0_0_32px_rgba(244,63,94,0.65)] ring-4 ring-rose-500/25 animate-pulse'
                  : 'bg-gradient-to-tr from-[#d9a149] to-[#f5cd82] text-black shadow-[0_0_26px_rgba(229,180,95,0.4)] hover:scale-105'
              }`}
              aria-label={isRecording ? 'Detener grabación' : 'Grabar nota de voz'}
            >
              {isRecording ? <Square className="w-7 h-7 fill-current" /> : <Mic className="w-8 h-8" />}
            </button>

            <div>
              <p className={`text-xs font-bold ${isRecording ? 'text-rose-400' : 'text-white'}`}>
                {isRecording
                  ? `🔴 Grabando... ${elapsedSec}s / ${MAX_SECONDS}s (toca para parar)`
                  : `Toca para grabar tu saludo (máx. ${MAX_SECONDS} seg)`}
              </p>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Tu voz llegará directo a la consola del DJ en vivo
              </p>
            </div>
          </>
        ) : (
          <div className="w-full space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-emerald-400">
                ✓ Audio listo ({recordedDuration}s)
              </span>
              <button
                type="button"
                onClick={() => {
                  setAudioDataUrl(null);
                  setElapsedSec(0);
                }}
                className="inline-flex items-center gap-1 text-gray-400 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Grabar otro</span>
              </button>
            </div>
            <audio src={audioDataUrl} controls className="w-full h-10" />
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={!senderName.trim() || !audioDataUrl || isSending}
        className="w-full py-3 rounded-xl bg-gradient-to-r from-[#e5b45f] to-[#f5cd82] hover:from-[#f5cd82] hover:to-[#e5b45f] text-black font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#e5b45f]/25 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition-all cursor-pointer"
      >
        <Send className="w-4 h-4" />
        <span>{isSending ? 'Enviando a cabina...' : 'Enviar Saludo de Voz a Cabina'}</span>
      </button>
    </form>
  );
}
