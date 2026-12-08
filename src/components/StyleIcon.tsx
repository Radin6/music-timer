import type { ReactNode } from 'react';
import type { StyleId } from '../audio/styles';

/** Simple line icons, drawn inline so no icon library is needed. */
const ICONS: Record<StyleId, ReactNode> = {
  // Headphones
  lofi: (
    <>
      <path d="M3 15v-3a9 9 0 0 1 18 0v3" />
      <rect x="3" y="14" width="4.5" height="7" rx="1.5" />
      <rect x="16.5" y="14" width="4.5" height="7" rx="1.5" />
    </>
  ),
  // Drifting waves
  ambient: (
    <>
      <path d="M2 7c2.5-2 5-2 7.5 0s5 2 7.5 0 3.5-1.5 5 0" />
      <path d="M2 12.5c2.5-2 5-2 7.5 0s5 2 7.5 0 3.5-1.5 5 0" />
      <path d="M2 18c2.5-2 5-2 7.5 0s5 2 7.5 0 3.5-1.5 5 0" />
    </>
  ),
  // Piano keys
  piano: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M8 13v7M12 4v16M16 13v7" />
      <rect x="6.6" y="4" width="2.8" height="9" rx="0.6" fill="currentColor" stroke="none" />
      <rect x="14.6" y="4" width="2.8" height="9" rx="0.6" fill="currentColor" stroke="none" />
    </>
  ),
  // Pulse / heartbeat line
  pulse: <path d="M2 12h4l3-7 4.5 14 3-7H22" />,
};

export function StyleIcon({ style, className = 'h-5 w-5' }: { style: StyleId; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {ICONS[style]}
    </svg>
  );
}
