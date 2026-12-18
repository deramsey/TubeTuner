import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './app/AppShell';

const DevComponents = lazy(() => import('./routes/DevComponents'));
const Watch = lazy(() => import('./routes/Watch'));
const Guide = lazy(() => import('./routes/Guide'));
const Browse = lazy(() => import('./routes/Browse'));
const Favorites = lazy(() => import('./routes/Favorites'));
const ChannelDetail = lazy(() => import('./routes/ChannelDetail'));
const Admin = lazy(() => import('./routes/Admin'));
const LegalPage = lazy(() => import('./routes/LegalPage').then((module) => ({ default: module.LegalPage })));
const DevPlayerPage = lazy(() => import('./player/DevPlayerPage').then((module) => ({ default: module.DevPlayerPage })));

export default function App() {
  useEffect(() => {
    const tvMode = new URLSearchParams(window.location.search).get('tv') === '1';
    document.body.classList.toggle('tv-mode', tvMode);
    return () => document.body.classList.remove('tv-mode');
  }, []);

  return (
    <BrowserRouter>
      <AppShell>
        <Suspense fallback={<div className="route-loading" role="status">Loading…</div>}>
          <Routes>
            <Route element={<Watch />}>
              <Route index element={null} />
              <Route path="/c/:number" element={null} />
              <Route path="/guide" element={<Guide />} />
            </Route>
            <Route path="/browse" element={<Browse />} />
            <Route path="/favorites" element={<Favorites />} />
            <Route path="/channel/:number" element={<ChannelDetail />} />
            <Route path="/about" element={<LegalPage page="about" />} />
            <Route path="/terms" element={<LegalPage page="terms" />} />
            <Route path="/privacy" element={<LegalPage page="privacy" />} />
            <Route path="/admin" element={<Admin />} />
            {import.meta.env.DEV && <Route path="/dev/components" element={<DevComponents />} />}
            {import.meta.env.DEV && <Route path="/dev/player" element={<DevPlayerPage />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </BrowserRouter>
  );
}
