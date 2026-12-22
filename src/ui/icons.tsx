import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Line icons on a 24 × 24 grid, drawn for this app so nothing is fetched. */
const ICONS = {
  build: 'M4 19 19 4M8.5 20.5 20.5 8.5M8 11l5 5M11.5 7.5l5 5',
  guide: 'M9 6h11M9 12h11M9 18h11M3.5 6l1.2 1.2L7 4.8M3.5 12l1.2 1.2L7 10.8M4 18h2',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  wand: 'M5 19 15 9M13 7l4 4M17 3v4M15 5h4M20 11v3M18.5 12.5h3M7 4v3M5.5 5.5h3',
  box: 'M4 8l2-4h12l2 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 8h16M10 12h4',
  catalog: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  gallery: 'M4 5h16v14H4zM4 16l4.5-4.5L13 16l3-3 4 4M15.5 9.5h.01',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  undo: 'M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-4',
  redo: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h4',
  turn: 'M12 3v18M8.5 7 4 12l4.5 5zM15.5 7 20 12l-4.5 5z',
  rotate: 'M19.5 12a7.5 7.5 0 1 1-2.5-5.6M17.5 2.5v4.2h-4.2',
  up: 'M12 15V4M7.5 8 12 3.5 16.5 8M4 20h16',
  down: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M4 20h16',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  select: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z',
  fit: 'M9 4H4v5M15 4h5v5M20 15v5h-5M4 15v5h5',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.3a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4z',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  plus: 'M12 5v14M5 12h14',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  download: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M4 16v4h16v-4',
  upload: 'M12 15V4M7.5 8 12 3.5 16.5 8M4 16v4h16v-4',
  picture: 'M4 5h16v14H4zM4 16l4.5-4.5L13 16l3-3 4 4',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
  chevron: 'M6 9.5l6 6 6-6',
  check: 'M4.5 12.5l5 5 10-11',
  error: 'M12 3.5 21.5 20h-19zM12 10v4.5M12 17.3h.01',
  warning: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5v5.5M12 16.3h.01',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.5M12 7.7h.01',
  parts: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  close: 'M6 6l12 12M18 6 6 18',
  play: 'M7 4.5v15l12-7.5z',
  stop: 'M6 6h12v12H6z',
  print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z',
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3.4 : 2.1}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

/** A loop of toy track with a signal in the middle. */
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <ellipse cx="25" cy="27" rx="18" ry="15.5" fill="none" stroke="#000" strokeOpacity=".28" strokeWidth="9" />
      <ellipse cx="24" cy="24" rx="18" ry="15.5" fill="none" stroke="#8a4a0c" strokeWidth="9" />
      <ellipse cx="24" cy="24" rx="18" ry="15.5" fill="none" stroke="#f08a24" strokeWidth="9" strokeDasharray="3.3 2.3" />
      <ellipse cx="24" cy="24" rx="20" ry="17.5" fill="none" stroke="#ffd9a8" strokeWidth="1.5" />
      <ellipse cx="24" cy="24" rx="16" ry="13.5" fill="none" stroke="#ffd9a8" strokeWidth="1.5" />
      <circle cx="24" cy="24" r="6.2" fill="#8fc93a" stroke="#fff" strokeWidth="2.2" />
    </svg>
  );
}

/** Toolbar button: an icon with its name underneath. */
export function Tool({
  icon,
  label,
  title,
  pressed,
  ...rest
}: { icon: IconName; label: string; title?: string; pressed?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className={`tool ${pressed ? 'active' : ''}`} aria-pressed={pressed} title={title ?? label}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
}

/** Button that opens a small panel of choices; closes on a choice, a tap elsewhere or Escape. */
export function Menu({
  icon,
  label,
  title,
  children,
  keepOpen = false,
}: {
  icon: IconName;
  label: string;
  title?: string;
  children: ReactNode;
  /** Leave the panel open when something in it is chosen (for tick boxes). */
  keepOpen?: boolean;
}) {
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!place) return;
    const away = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setPlace(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPlace(null);
      button.current?.focus();
    };
    const close = () => setPlace(null);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', close);
    };
  }, [place]);
  const toggle = () => {
    if (place) return setPlace(null);
    const r = button.current!.getBoundingClientRect();
    // fixed, so the scrolling toolbar doesn't clip it; kept inside the window
    setPlace({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 268)) });
  };
  return (
    <div className="menu" ref={root}>
      <button
        ref={button}
        className={`tool ${place ? 'open' : ''}`}
        aria-haspopup="true"
        aria-expanded={!!place}
        title={title ?? label}
        onClick={toggle}
      >
        <Icon name={icon} />
        <span>{label}</span>
      </button>
      {place && (
        <div
          className="menu-panel"
          style={place}
          onClick={keepOpen ? undefined : (e) => (e.target as Element).closest('button') && setPlace(null)}
        >
          {children}
        </div>
      )}
    </div>
  );
}
