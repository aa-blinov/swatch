import { useId } from "react";

export function LogoMark({ size }: { size: number }) {
  const uid = useId().replace(/:/g, "");
  const topId = `f04-top-${uid}`;
  const botId = `f04-bot-${uid}`;
  const bladeLId = `f04-bl-${uid}`;
  const bladeRId = `f04-br-${uid}`;
  const handleId = `f04-hd-${uid}`;

  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      style={{ display: "block", flexShrink: 0 }}
    >
      <defs>
        <path id={topId} d="M 88 256 A 168 168 0 0 1 424 256" />
        <path id={botId} d="M 50 256 A 206 206 0 0 0 462 256" />
        <linearGradient id={bladeLId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#D4AE5C" />
          <stop offset="46%" stopColor="#F2DC96" />
          <stop offset="70%" stopColor="#B99043" />
          <stop offset="100%" stopColor="#96702C" />
        </linearGradient>
        <linearGradient id={bladeRId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#96702C" />
          <stop offset="30%" stopColor="#C89F4E" />
          <stop offset="56%" stopColor="#F2DC96" />
          <stop offset="100%" stopColor="#C79E4C" />
        </linearGradient>
        <linearGradient id={handleId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#EBD080" />
          <stop offset="48%" stopColor="#C39B4B" />
          <stop offset="100%" stopColor="#9A742E" />
        </linearGradient>
      </defs>

      <circle cx="256" cy="256" r="241" fill="#FFFFFF" />
      <circle cx="256" cy="256" r="241" fill="none" stroke="#3E5F46" strokeWidth="9.5" />
      <circle cx="256" cy="256" r="229" fill="none" stroke="#3E5F46" strokeWidth="2.6" />
      <circle cx="256" cy="256" r="149" fill="none" stroke="#B5924C" strokeWidth="4.5" />

      <path
        d="M 62.5 240.5 Q 65 253 77.5 256 Q 65 259 62.5 271.5 Q 60 259 47.5 256 Q 60 253 62.5 240.5 Z"
        fill="#B5924C"
      />
      <path
        d="M 449.5 240.5 Q 452 253 464.5 256 Q 452 259 449.5 271.5 Q 447 259 434.5 256 Q 447 253 449.5 240.5 Z"
        fill="#B5924C"
      />

      <text
        fill="#3E5F46"
        fontFamily="Georgia, 'Times New Roman', 'Liberation Serif', 'Noto Serif', serif"
        fontSize="59"
        fontWeight="700"
        letterSpacing="2.6"
      >
        <textPath href={`#${topId}`} startOffset="50%" textAnchor="middle">
          МАСТЕРСКАЯ
        </textPath>
      </text>
      <text
        fill="#3E5F46"
        fontFamily="Georgia, 'Times New Roman', 'Liberation Serif', 'Noto Serif', serif"
        fontSize="43"
        fontWeight="600"
        letterSpacing="1.8"
      >
        <textPath href={`#${botId}`} startOffset="50%" textAnchor="middle">
          АНАСТАСИИ СОМОВОЙ
        </textPath>
      </text>

      <g stroke="#3E5F46" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round">
        <g transform="translate(256 258) rotate(25)">
          <path
            d="M 0 -131 C -3 -96, -5 -46, -2 11 L 15 9 C 20 -35, 16 -87, 0 -131 Z"
            fill={`url(#${bladeRId})`}
          />
          <path d="M 2 -119 L 8 6" fill="none" stroke="#856527" strokeWidth="1.4" opacity="0.65" />
          <path
            fillRule="evenodd"
            fill={`url(#${handleId})`}
            d="M -2 6 C -8 18, -12 27, -10 36 C -17 37, -21 43, -15 50 C -19 54, -20 62, -16 67 C -29 70, -40 83, -41 100 C -42 117, -29 130, -13 130 C 3 130, 14 115, 15 97 C 16 82, 8 71, -3 66 C 0 60, 0 52, -3 47 C 3 41, 2 34, -4 32 C 2 24, 9 16, 14 7 Z M -14 77 C -4 77, 3 86, 2 98 C 1 110, -5 119, -14 119 C -23 118, -30 109, -29 97 C -28 85, -23 77, -14 77 Z"
          />
          <path d="M -11 37 C -15 41, -13 46, -8 46" fill="none" stroke="#7A5D23" strokeWidth="1.5" opacity="0.65" />
        </g>

        <g transform="translate(256 258) rotate(-25)">
          <path
            d="M 0 -131 C 3 -96, 5 -46, 2 11 L -15 9 C -20 -35, -16 -87, 0 -131 Z"
            fill={`url(#${bladeLId})`}
          />
          <path d="M -2 -119 L -8 6" fill="none" stroke="#856527" strokeWidth="1.4" opacity="0.65" />
          <path
            fillRule="evenodd"
            fill={`url(#${handleId})`}
            d="M 2 6 C 8 18, 12 27, 10 36 C 17 37, 21 43, 15 50 C 19 54, 20 62, 16 67 C 29 70, 40 83, 41 100 C 42 117, 29 130, 13 130 C -3 130, -14 115, -15 97 C -16 82, -8 71, 3 66 C 0 60, 0 52, 3 47 C -3 41, -2 34, 4 32 C -2 24, -9 16, -14 7 Z M 14 77 C 4 77, -3 86, -2 98 C -1 110, 5 119, 14 119 C 23 118, 30 109, 29 97 C 28 85, 23 77, 14 77 Z"
          />
          <path d="M -13 6 Q -4 14 4 14" fill="none" stroke="#3E5F46" strokeWidth="2" />
          <path d="M 11 37 C 15 41, 13 46, 8 46" fill="none" stroke="#7A5D23" strokeWidth="1.5" opacity="0.65" />
        </g>

        <circle cx="256" cy="258" r="9.5" fill={`url(#${handleId})`} stroke="#3E5F46" strokeWidth="2.5" />
        <line x1="251.5" y1="254" x2="260.5" y2="262" stroke="#3E5F46" strokeWidth="2.3" strokeLinecap="round" />
      </g>
    </svg>
  );
}
