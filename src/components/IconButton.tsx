import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  children: ReactNode;
  pressed?: boolean;
}

export function IconButton({ label, children, pressed, className = '', ...props }: IconButtonProps) {
  return (
    <button
      className={`cw-icon-button ${className}`}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}
