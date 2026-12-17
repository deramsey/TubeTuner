import type { YTNamespace } from './types';

/** IFrame API script must always load from youtube.com (youtube-nocookie.com returns 404). */
export const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api';

interface WindowWithYT extends Window {
  YT?: YTNamespace;
  onYouTubeIframeAPIReady?: () => void;
}

let apiPromise: Promise<YTNamespace> | null = null;

/** Loads the official YouTube IFrame Player API once per page. */
export function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API can only be loaded in a browser'));
  }

  const win = window as WindowWithYT;
  if (win.YT?.Player) {
    return Promise.resolve(win.YT);
  }

  if (apiPromise) return apiPromise;

  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const previousReady = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      try {
        previousReady?.();
      } finally {
        if (win.YT?.Player) {
          resolve(win.YT);
        } else {
          apiPromise = null;
          reject(new Error('YouTube IFrame API loaded without YT.Player'));
        }
      }
    };

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${YOUTUBE_IFRAME_API_URL}"]`,
    );
    if (existing) {
      return;
    }

    const script = document.createElement('script');
    script.src = YOUTUBE_IFRAME_API_URL;
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error('Failed to load YouTube IFrame Player API script'));
    };
    document.head.appendChild(script);
  });

  return apiPromise;
}

/** Test-only helper to clear the cached loader promise. */
export function resetYouTubeIframeApiLoader(): void {
  apiPromise = null;
}
