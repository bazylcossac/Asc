export default function Wordmark({ width = 70 }: { width?: number }) {
  return (
    <svg
      role="img"
      aria-label="Asc"
      width={width}
      height={Math.round((width * 108) / 224)}
      viewBox="0 0 224 108"
    >
      <path
        fill="currentColor"
        d="M1 100 37 5Q39 0 44 0H60Q65 0 67 5L102 100Q104 106 99 106H83Q80 106 78 101L70 79H32L24 101Q23 106 18 106H5Q-1 106 1 100ZM39 60H64L52 22Z"
        fillRule="evenodd"
      />
      <path
        fill="var(--accent)"
        d="M105 102 98 83Q99 75 104 79C128 98 144 87 138 78C134 72 115 73 102 64C87 54 90 23 119 22C140 20 151 38 169 29C194 13 232 26 220 46Q217 52 214 48C197 33 175 42 175 65C175 89 199 95 215 80Q219 76 222 85C233 107 179 122 159 88Q148 66 160 45C148 49 132 34 119 41C111 46 115 52 131 55C154 60 158 70 157 84Q153 117 105 102Z"
      />
    </svg>
  );
}
