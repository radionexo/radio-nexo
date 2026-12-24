// Lightweight client-side bridge between PublicPlayer and the Mobile Floating Mini-Player

export interface PublicPlayerSnapshot {
  isPlaying: boolean;
  isLoading: boolean;
  title: string;
  subtitle: string;
  liveDjName: string | null;
  artworkUrl: string;
}

type StateListener = (snap: PublicPlayerSnapshot) => void;
type CommandHandler = () => void;

class PublicPlayerBus {
  private snapshot: PublicPlayerSnapshot = {
    isPlaying: false,
    isLoading: false,
    title: 'RADIO NEXO',
    subtitle: 'Señal Oficial · En Vivo',
    liveDjName: null,
    artworkUrl: '/cover_default.webp',
  };
  private listeners = new Set<StateListener>();
  private toggleHandler: CommandHandler | null = null;

  getSnapshot(): PublicPlayerSnapshot {
    return this.snapshot;
  }

  publish(next: Partial<PublicPlayerSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next };
    this.listeners.forEach((fn) => fn(this.snapshot));
  }

  subscribe(fn: StateListener) {
    this.listeners.add(fn);
    fn(this.snapshot);
    return () => {
      this.listeners.delete(fn);
    };
  }

  registerToggleHandler(fn: CommandHandler | null) {
    this.toggleHandler = fn;
  }

  triggerTogglePlay() {
    if (this.toggleHandler) {
      this.toggleHandler();
    }
  }
}

export const publicPlayerBus = new PublicPlayerBus();
