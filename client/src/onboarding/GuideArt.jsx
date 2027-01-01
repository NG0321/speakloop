/**
 * Flat line illustrations for the guide screens. Kept as inline SVG so they
 * inherit the app palette and never load a network asset.
 */

export function WelcomeArt() {
  const heights = [8, 14, 22, 12, 30, 18, 40, 26, 14, 48, 34, 20, 52, 38, 24, 44, 30, 16, 26, 14, 20, 10];
  return (
    <svg
      className="guide-art guide-art-wave"
      viewBox="0 0 260 72"
      role="img"
      aria-label="声音波形"
    >
      {heights.map((h, i) => (
        <rect
          key={i}
          x={14 + i * 11}
          y={36 - h / 2}
          width="4"
          height={h}
          rx="2"
          fill={i === 10 || i === 12 ? '#2563eb' : '#d6d3ca'}
        />
      ))}
    </svg>
  );
}

export function ScriptArt() {
  return (
    <svg className="guide-art" viewBox="0 0 260 160" role="img" aria-label="稿子与录音示意">
      <rect x="57" y="8" width="146" height="144" rx="10" fill="#faf9f6" stroke="#cfccc3" strokeWidth="1.5" />
      <rect x="75" y="34" width="86" height="6" rx="3" fill="#d9d6cd" />
      <rect x="75" y="52" width="110" height="6" rx="3" fill="#d9d6cd" />
      <rect x="75" y="70" width="96" height="6" rx="3" fill="#d9d6cd" />
      <rect x="75" y="88" width="62" height="6" rx="3" fill="#2563eb" />
      <rect x="139" y="84" width="2" height="14" rx="1" fill="#2563eb" />
      <rect x="75" y="106" width="80" height="6" rx="3" fill="#d9d6cd" />
      <circle cx="83" cy="133" r="5" fill="#2563eb" />
      <rect x="96" y="130" width="60" height="6" rx="3" fill="#e3e1da" />
      <rect x="162" y="130" width="22" height="6" rx="3" fill="#e3e1da" />
    </svg>
  );
}

const ADVICE_CARDS = [
  { color: '#c02a2a', title: 74, line: 142 },
  { color: '#b45309', title: 64, line: 120 },
  { color: '#1a7f4b', title: 84, line: 98 },
];

export function AdviceArt() {
  return (
    <svg className="guide-art" viewBox="0 0 260 160" role="img" aria-label="三条分色建议示意">
      {ADVICE_CARDS.map((card, i) => {
        const y = 8 + i * 52;
        return (
          <g key={card.color}>
            <rect x="25" y={y} width="210" height="42" rx="8" fill="#ffffff" stroke="#e3e1da" />
            <rect x="36" y={y + 10} width="4" height="22" rx="2" fill={card.color} />
            <rect x="50" y={y + 11} width={card.title} height="6" rx="3" fill="#3d424b" />
            <rect x="50" y={y + 25} width={card.line} height="5" rx="2.5" fill="#e3e1da" />
          </g>
        );
      })}
    </svg>
  );
}

const DRILL_CELLS = ['blue', '', 'soft', '', '', 'green', '', 'soft', 'soft', '', '', ''];

export function DrillArt() {
  return (
    <svg className="guide-art" viewBox="0 0 260 160" role="img" aria-label="技能面板示意">
      {DRILL_CELLS.map((kind, i) => {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const x = 27 + col * 54;
        const y = 17 + row * 46;
        const fill = kind === 'blue' ? '#2563eb' : kind === 'soft' ? '#e9effc' : kind === 'green' ? '#e7f3ec' : '#faf9f6';
        const stroke = kind === 'blue' ? '#2563eb' : '#e3e1da';
        const inner = kind === 'blue' ? '#ffffff' : kind === 'soft' ? '#b7cdf7' : kind === 'green' ? '#a9d6bd' : '#e3e1da';
        return (
          <g key={i}>
            <rect x={x} y={y} width="44" height="34" rx="8" fill={fill} stroke={stroke} />
            <rect x={x + 10} y={y + 14} width="24" height="5" rx="2.5" fill={inner} />
          </g>
        );
      })}
    </svg>
  );
}

export function LibraryArt() {
  return (
    <svg className="guide-art" viewBox="0 0 260 160" role="img" aria-label="视频库示意">
      <rect x="56" y="8" width="148" height="92" rx="10" fill="#faf9f6" stroke="#cfccc3" strokeWidth="1.5" />
      <rect x="70" y="22" width="46" height="6" rx="3" fill="#d9d6cd" />
      <rect x="70" y="36" width="78" height="5" rx="2.5" fill="#e3e1da" />
      <rect x="68" y="46" width="148" height="104" rx="10" fill="#ffffff" stroke="#cfccc3" strokeWidth="1.5" />
      <circle cx="142" cy="90" r="18" fill="#2563eb" />
      <path d="M137 81 L152 90 L137 99 Z" fill="#ffffff" />
      <rect x="84" y="124" width="116" height="4" rx="2" fill="#e3e1da" />
      <rect x="84" y="124" width="46" height="4" rx="2" fill="#2563eb" />
    </svg>
  );
}
