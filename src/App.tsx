import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './app/AppShell';

const DevComponents = lazy(() => import('./routes/DevComponents'));
const Watch = lazy(() => import('./routes/Watch'));
const Guide = lazy(() => import('./routes/Guide'));

function Placeholder({ title }: { title: string }) {
  return <section className="placeholder"><h1>{title}</h1><p>Foundation route ready for the next phase.</p></section>;
}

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
            <Route path="/" element={<Watch />} />
            <Route path="/c/:number" element={<Watch />} />
            <Route path="/guide" element={<Guide />} />
            <Route path="/browse" element={<Placeholder title="Browse" />} />
            <Route path="/channel/:number" element={<Placeholder title="Channel" />} />
            <Route path="/about" element={<Placeholder title="About" />} />
            <Route path="/terms" element={<Placeholder title="Terms" />} />
            <Route path="/privacy" element={<Placeholder title="Privacy" />} />
            <Route path="/admin" element={<Placeholder title="Admin" />} />
            {import.meta.env.DEV && <Route path="/dev/components" element={<DevComponents />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </BrowserRouter>
  );
}
