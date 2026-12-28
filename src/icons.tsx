import type { CSSProperties, ReactNode } from "react";

export type IconName =
  | "dashboard"
  | "desktop"
  | "pointer"
  | "models"
  | "voice"
  | "automation"
  | "sessions"
  | "memory"
  | "integrations"
  | "safety"
  | "monitoring"
  | "diagnostics"
  | "settings"
  | "about"
  | "search"
  | "bell"
  | "panelRight"
  | "panelLeft"
  | "chevronDown"
  | "chevronRight"
  | "play"
  | "stop"
  | "refresh"
  | "check"
  | "x"
  | "alert"
  | "clock"
  | "copy"
  | "download"
  | "external"
  | "sun"
  | "moon"
  | "globe"
  | "command"
  | "sparkle"
  | "trash"
  | "filter"
  | "terminal"
  | "folder"
  | "lock"
  | "link"
  | "plus"
  | "eye"
  | "sliders"
  | "wave"
  | "arrowRight"
  | "more"
  | "info"
  | "menu"
  | "shieldCheck"
  | "power"
  | "monitor"
  | "keyboard"
  | "database"
  | "cube"
  | "mic"
  | "send";

const P: Record<IconName, ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7.5" height="7.5" rx="1.6" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6" />
    </>
  ),
  desktop: (
    <>
      <rect x="2.5" y="3.5" width="19" height="13" rx="2" />
      <path d="M8 20.5h8M12 16.5v4" />
    </>
  ),
  pointer: (
    <>
      <path d="M5.5 3.8l13 7.2-5.8 1.7-2.6 5.9z" />
      <path d="M13.4 13.6l4.8 4.8" />
    </>
  ),
  models: (
    <>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2" />
      <path d="M9.5 3v3.5M14.5 3v3.5M9.5 17.5V21M14.5 17.5V21M3 9.5h3.5M3 14.5h3.5M17.5 9.5H21M17.5 14.5H21" />
      <rect x="10" y="10" width="4" height="4" rx="0.8" />
    </>
  ),
  voice: (
    <>
      <rect x="9" y="2.5" width="6" height="11.5" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3.5M8.5 21.5h7" />
    </>
  ),
  automation: <path d="M13.2 2.5L4.8 13.4h6l-1 8.1 8.4-10.9h-6z" />,
  sessions: (
    <>
      <path d="M12 3l9 4.5-9 4.5-9-4.5z" />
      <path d="M3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5" />
    </>
  ),
  memory: (
    <>
      <path d="M6 3.5h12a2 2 0 012 2v13a2 2 0 01-2 2H6a2 2 0 01-2-2v-13a2 2 0 012-2z" />
      <path d="M8 8h8M8 12h8M8 16h4.5" />
    </>
  ),
  integrations: (
    <>
      <path d="M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 01-11 0z" />
      <path d="M12 17v4" />
    </>
  ),
  safety: (
    <>
      <path d="M12 2.8l7.5 3v6c0 4.6-3.1 8-7.5 9.4-4.4-1.4-7.5-4.8-7.5-9.4v-6z" />
      <path d="M8.5 12l2.4 2.4 4.6-5" />
    </>
  ),
  monitoring: <path d="M2.5 12h4l2.3-6.5 4 13 2.6-8 1.6 1.5h4.5" />,
  diagnostics: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5l5 5M7.8 10.5h1.7l1-2.2 1.7 4.4 1-2.2h1.5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9M4 12h3M11 12h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
      <circle cx="9" cy="12" r="2" />
    </>
  ),
  about: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.2" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5l5 5" />
    </>
  ),
  bell: (
    <>
      <path d="M6 9.5a6 6 0 0112 0c0 5 2 6 2 6H4s2-1 2-6z" />
      <path d="M10 19.5a2.2 2.2 0 004 0" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </>
  ),
  panelLeft: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </>
  ),
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  play: <path d="M7 4.6l12 7.4-12 7.4z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.8" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 10-2.3 6.3" />
      <path d="M20 4.5V11h-6.4" />
    </>
  ),
  check: <path d="M4.5 12.5l5 5 10-11" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  alert: (
    <>
      <path d="M12 3.2l9.6 16.6H2.4z" />
      <path d="M12 9.5v4.8M12 17.2v.2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.2l3.4 2" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11.5" height="12" rx="2" />
      <path d="M15.5 8.5v-2a2 2 0 00-2-2h-7a2 2 0 00-2 2v9a2 2 0 002 2h2" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11.5M7.5 11l4.5 4.5 4.5-4.5M4 20h16" />
    </>
  ),
  external: (
    <>
      <path d="M13.5 4H20v6.5M20 4l-9 9" />
      <path d="M18 14v4.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 014 18.5v-11A1.5 1.5 0 015.5 6H10" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18" />
    </>
  ),
  command: (
    <path d="M9 6.5A2.5 2.5 0 106.5 9H9zm0 0h6m0 0A2.5 2.5 0 1117.5 9H15zm0 0v6m0 0A2.5 2.5 0 1117.5 15H15zm0 0H9m0 0A2.5 2.5 0 116.5 15H9zm0 0V9" />
  ),
  sparkle: (
    <>
      <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z" />
      <path d="M19 16.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10 11v5M14 11v5" />
    </>
  ),
  filter: <path d="M3.5 5h17l-6.5 8v5.5l-4 2V13z" />,
  terminal: (
    <>
      <rect x="2.8" y="4" width="18.4" height="16" rx="2" />
      <path d="M7 9.5l3 2.8-3 2.8M12.5 15.5H17" />
    </>
  ),
  folder: <path d="M3 6.5a2 2 0 012-2h4l2 2.5h8a2 2 0 012 2V18a2 2 0 01-2 2H5a2 2 0 01-2-2z" />,
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 018 0v3M12 14.5v2.5" />
    </>
  ),
  link: (
    <>
      <path d="M10.2 13.8a4 4 0 005.7 0l3.3-3.3a4 4 0 00-5.7-5.7l-1.3 1.3" />
      <path d="M13.8 10.2a4 4 0 00-5.7 0l-3.3 3.3a4 4 0 005.7 5.7l1.3-1.3" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  wave: <path d="M3 12h2M7 8v8M11 4.5v15M15 7v10M19 10v4M21.5 12h-.5" />,
  arrowRight: <path d="M4 12h16M14 6l6 6-6 6" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="19" cy="12" r="1.2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.2" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  shieldCheck: (
    <>
      <path d="M12 2.8l7.5 3v6c0 4.6-3.1 8-7.5 9.4-4.4-1.4-7.5-4.8-7.5-9.4v-6z" />
      <path d="M8.5 12l2.4 2.4 4.6-5" />
    </>
  ),
  power: (
    <>
      <path d="M12 3v8" />
      <path d="M6.5 6.5a8 8 0 1011 0" />
    </>
  ),
  monitor: (
    <>
      <rect x="2.5" y="3.5" width="19" height="13" rx="2" />
      <path d="M8 20.5h8M12 16.5v4" />
    </>
  ),
  keyboard: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6 10h.2M10 10h.2M14 10h.2M18 10h.2M6 14h.2M18 14h.2M9.5 14h5" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5.5" rx="8" ry="3" />
      <path d="M4 5.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6M4 11.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
    </>
  ),
  mic: (<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></>),
  send: <path d="M4 12L20 4l-4.5 16-3.8-6.2zM11.7 13.8L20 4" />,
  cube: <path d="M12 2.8l8.5 4.7v9L12 21.2l-8.5-4.7v-9zM3.5 7.5L12 12.2l8.5-4.7M12 12.2v9" />,
};

export function Icon({
  name,
  size = 18,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`icon ${className ?? ""}`}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {P[name]}
    </svg>
  );
}
