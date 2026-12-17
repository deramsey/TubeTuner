import { useEffect, useRef, useState } from 'react';
import { createPlayerEngine, type CouchWavePlayerEngine, type PlaybackState } from './engine';

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3_600);
  const mins = Math.floor((s % 3_600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

/**
 * Minimal dev harness for /dev/player (TT-G4).
 * Kept inside src/player/ so Copilot can mount it as a dev-only route.
 * Zero overlays touch the player stage container.
 */
export function DevPlayerPage() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CouchWavePlayerEngine | null>(null);
  const [channelInput, setChannelInput] = useState('101');
  const [state, setState] = useState<PlaybackState | null>(null);
  const [lastError, setLastError] = useState<{ code: number; videoId: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const engine = createPlayerEngine({
      onToast: (msg) => setToast(msg),
    });
    engineRef.current = engine;
    const unsubscribe = engine.subscribe((next) => {
      setState(next);
      if (next.errorCode !== undefined) {
        setLastError({ code: next.errorCode, videoId: next.lastErrorVideoId ?? next.videoId });
      }
    });

    if (stageRef.current) {
      void engine.mount(stageRef.current);
    }

    return () => {
      unsubscribe();
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const handleTune = () => {
    const num = Number.parseInt(channelInput, 10);
    if (Number.isFinite(num) && num > 0) {
      setToast(null);
      void engineRef.current?.tune(num);
    }
  };

  return (
    <main style={{ background: '#0A0C11', color: '#ECEFF6', minHeight: '100vh', padding: 24, fontFamily: 'sans-serif' }}>
      <h1 style={{ margin: '0 0 16px' }}>CouchWave — Dev Player Harness</h1>

      {/* Dedicated player stage: never overlay anything on top of this box */}
      <div
        ref={stageRef}
        style={{
          width: '100%',
          maxWidth: 960,
          aspectRatio: '16 / 9',
          minWidth: 200,
          minHeight: 200,
          background: '#000',
          borderRadius: 12,
          overflow: 'hidden',
        }}
      />

      {/* Controls strictly below the player */}
      <section style={{ marginTop: 16, maxWidth: 960, background: '#121621', padding: 16, borderRadius: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label htmlFor="dev-channel-input">Channel #</label>
          <input
            id="dev-channel-input"
            type="number"
            value={channelInput}
            onChange={(e) => setChannelInput(e.target.value)}
            style={{ width: 96, padding: '6px 8px', background: '#1A1F2D', color: '#ECEFF6', border: '1px solid #262C3D', borderRadius: 6 }}
          />
          <button type="button" onClick={handleTune}>Tune In</button>
          <button type="button" onClick={() => engineRef.current?.startOver()}>Start Over</button>
          <button type="button" onClick={() => engineRef.current?.goLive()}>Back to Live</button>
          <button
            type="button"
            onClick={() => {
              if (state?.needsUserPlay) {
                engineRef.current?.resume();
              } else {
                engineRef.current?.setMuted(!(state?.muted ?? false));
              }
            }}
          >
            {state?.needsUserPlay
              ? 'Tap to play'
              : state?.status === 'blocked-autoplay'
                ? 'Tap for sound'
                : state?.muted
                  ? 'Unmute'
                  : 'Mute'}
          </button>
        </div>

        {toast ? (
          <p role="status" style={{ marginTop: 12, color: '#22D3EE' }}>{toast}</p>
        ) : null}

        {state ? (
          <dl style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '140px 1fr', gap: '6px 12px', fontSize: 14 }}>
            <dt>Status</dt><dd>{state.status}</dd>
            <dt>Channel</dt><dd>{state.channelNumber || '—'}</dd>
            <dt>Mode</dt><dd>{state.mode}</dd>
            <dt>Title</dt><dd>{state.title || '—'}</dd>
            <dt>Video ID</dt><dd>{state.videoId || '—'}</dd>
            <dt>Position</dt><dd>{formatTime(state.position)}</dd>
            <dt>Behind Live</dt><dd>{state.behindLiveSec > 0 ? `-${formatTime(state.behindLiveSec)}` : 'Live'}</dd>
            <dt>Muted</dt><dd>{state.muted ? 'Yes' : 'No'}</dd>
            <dt>Up Next</dt><dd>{state.upNext ? state.upNext.title : '—'}</dd>
            <dt>Last Error</dt>
            <dd style={{ color: lastError ? '#f87171' : undefined }}>
              {lastError ? `error ${lastError.code} (${lastError.videoId || '—'})` : '—'}
            </dd>
            {state.errorMessage ? (
              <>
                <dt>Error</dt><dd style={{ color: '#f87171' }}>{state.errorMessage}</dd>
              </>
            ) : null}
          </dl>
        ) : null}
      </section>
    </main>
  );
}
