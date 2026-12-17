import type { ReactNode } from 'react';
import { IconButton } from './IconButton';

export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  if (!open) return null;
  return (
    <aside className="cw-sheet" role="dialog" aria-modal="true" aria-label={title}>
      <header className="cw-sheet__header">
        <h2>{title}</h2>
        <IconButton label={`Close ${title}`} onClick={onClose}>×</IconButton>
      </header>
      <div className="cw-sheet__body">{children}</div>
    </aside>
  );
}
