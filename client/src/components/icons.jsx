/**
 * Inline SVG icons (no icon dependency). Stroke uses currentColor so the
 * active tab colour is driven purely by CSS.
 */

function Svg({ children }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function MicIcon() {
  return (
    <Svg>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
    </Svg>
  );
}

export function TrainingIcon() {
  return (
    <Svg>
      <path d="M2.5 9.5 12 4.5l9.5 5L12 14.5 2.5 9.5Z" />
      <path d="M6.5 12v4.6c0 1.6 2.5 2.9 5.5 2.9s5.5-1.3 5.5-2.9V12" />
      <path d="M21.5 9.5V15" />
    </Svg>
  );
}

export function ReportIcon() {
  return (
    <Svg>
      <path d="M8 4h8v3H8z" />
      <path d="M6.5 4.5H5A2 2 0 0 0 3 6.5v13A2 2 0 0 0 5 21.5h14a2 2 0 0 0 2-2v-13a2 2 0 0 0-2-2h-1.5" />
      <path d="M8 11h8" />
      <path d="M8 15h5" />
    </Svg>
  );
}

export function UserIcon() {
  return (
    <Svg>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c1.2-3.4 4-5 7.5-5s6.3 1.6 7.5 5" />
    </Svg>
  );
}

export function PauseIcon() {
  return (
    <Svg>
      <rect x="7" y="5" width="3.5" height="14" rx="1.2" />
      <rect x="13.5" y="5" width="3.5" height="14" rx="1.2" />
    </Svg>
  );
}

export function PlayIcon() {
  return (
    <Svg>
      <path d="M8 5.5v13l11-6.5-11-6.5Z" />
    </Svg>
  );
}

export function CheckIcon() {
  return (
    <Svg>
      <path d="M4.5 12.5 9.5 17.5 19.5 6.5" />
    </Svg>
  );
}

export function ArrowLeftIcon() {
  return (
    <Svg>
      <path d="M15 5 8 12l7 7" />
    </Svg>
  );
}

export function LibraryIcon() {
  return (
    <Svg>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M3 9h18" />
      <path d="M10.5 12.5v4l3.5-2-3.5-2Z" />
    </Svg>
  );
}

export function TrashIcon() {
  return (
    <Svg>
      <path d="M4 7h16" />
      <path d="M10 11v6M14 11v6" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M9 7V4h6v3" />
    </Svg>
  );
}
