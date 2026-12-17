import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  active?: boolean;
  accent?: string;
}

export function Chip({ children, active = false, accent, className = '', ...props }: ChipProps) {
  return (
    <button
      className={`cw-chip ${active ? 'is-active' : ''} ${className}`}
      aria-pressed={active}
      style={accent ? { '--chip-accent': accent } as CSSProperties : undefined}
      {...props}
    >
      {children}
    </button>
  );
}
