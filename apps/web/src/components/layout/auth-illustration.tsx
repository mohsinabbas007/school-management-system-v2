/**
 * Education illustration for the auth (login) panel (Phase 10).
 *
 * Original inline-SVG art in the school's brand colours (navy / teal /
 * sky / amber): a graduation cap over a monitor showing a small chart,
 * an open book, a diploma scroll and two small figures — the same
 * idea as the reference screenshot's illustration, drawn from scratch
 * (no copied artwork, no external image, no other school's branding).
 * Pure SVG, so it stays crisp at any size and works in light + dark.
 */
export function AuthIllustration({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 560 400"
      role="img"
      aria-label="Graduation cap, computer and open book"
      className={className}
    >
      {/* Soft background blobs */}
      <circle cx="280" cy="200" r="165" fill="#BAE6FD" opacity="0.45" />
      <circle cx="120" cy="90" r="46" fill="#99F6E4" opacity="0.5" />
      <circle cx="460" cy="330" r="38" fill="#FDE68A" opacity="0.55" />
      <circle cx="470" cy="80" r="14" fill="#38BDF8" opacity="0.6" />
      <circle cx="90" cy="300" r="12" fill="#2DD4BF" opacity="0.6" />

      {/* Diploma scroll leaning on the left */}
      <g transform="rotate(-14 120 300)">
        <rect x="88" y="252" width="66" height="96" rx="10" fill="#FFFFFF" stroke="#0F2A44" strokeWidth="4" />
        <rect x="100" y="272" width="42" height="6" rx="3" fill="#0E7C7B" />
        <rect x="100" y="288" width="42" height="6" rx="3" fill="#94A3B8" />
        <rect x="100" y="304" width="28" height="6" rx="3" fill="#94A3B8" />
        <circle cx="121" cy="340" r="12" fill="#0E7C7B" />
        <path d="M114 350 L108 366 L121 360 L134 366 L128 350" fill="#0E7C7B" />
      </g>

      {/* Monitor */}
      <g>
        <rect x="196" y="120" width="200" height="132" rx="12" fill="#0F2A44" />
        <rect x="208" y="132" width="176" height="108" rx="8" fill="#FFFFFF" />
        {/* tiny dashboard chart on the screen */}
        <rect x="222" y="196" width="18" height="30" rx="3" fill="#0E7C7B" />
        <rect x="246" y="182" width="18" height="44" rx="3" fill="#0284C7" />
        <rect x="270" y="168" width="18" height="58" rx="3" fill="#0F2A44" />
        <rect x="294" y="154" width="18" height="72" rx="3" fill="#F59E0B" />
        <rect x="330" y="146" width="42" height="8" rx="4" fill="#E2E8F0" />
        <rect x="330" y="162" width="42" height="8" rx="4" fill="#E2E8F0" />
        <rect x="330" y="178" width="30" height="8" rx="4" fill="#E2E8F0" />
        <circle cx="368" cy="216" r="12" fill="#0E7C7B" />
        <path d="M362 216 L366 220 L375 211" stroke="#FFFFFF" strokeWidth="3" fill="none" strokeLinecap="round" />
        {/* stand + base */}
        <rect x="286" y="252" width="20" height="26" fill="#0F2A44" />
        <rect x="252" y="276" width="88" height="10" rx="5" fill="#0F2A44" />
      </g>

      {/* Graduation cap above the monitor */}
      <g transform="rotate(-6 296 96)">
        <polygon points="296,52 392,88 296,124 200,88" fill="#0F2A44" />
        <polygon points="296,66 368,90 296,114 224,90" fill="#1B3A5B" />
        <path d="M248 104 L248 140 Q296 164 344 140 L344 104 Q296 128 248 104" fill="#0F2A44" />
        <line x1="392" y1="88" x2="392" y2="140" stroke="#F59E0B" strokeWidth="4" strokeLinecap="round" />
        <circle cx="392" cy="148" r="8" fill="#F59E0B" />
      </g>

      {/* Open book at the base */}
      <g>
        <path
          d="M196 330 Q248 306 296 330 Q344 306 396 330 L396 362 Q344 338 296 362 Q248 338 196 362 Z"
          fill="#FFFFFF"
          stroke="#0F2A44"
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path d="M296 330 L296 362" stroke="#0F2A44" strokeWidth="4" />
        <path d="M212 340 Q248 328 282 340" stroke="#94A3B8" strokeWidth="4" fill="none" strokeLinecap="round" />
        <path d="M310 340 Q344 328 380 340" stroke="#94A3B8" strokeWidth="4" fill="none" strokeLinecap="round" />
      </g>

      {/* Small figure (teacher) on the right */}
      <g>
        <circle cx="448" cy="238" r="14" fill="#F59E0B" />
        <path d="M448 254 L448 292" stroke="#0F2A44" strokeWidth="14" strokeLinecap="round" />
        <path d="M434 268 L462 268" stroke="#0F2A44" strokeWidth="10" strokeLinecap="round" />
        <path d="M448 292 L438 322 M448 292 L458 322" stroke="#0F2A44" strokeWidth="10" strokeLinecap="round" />
        {/* book in hand */}
        <rect x="458" y="262" width="22" height="16" rx="3" fill="#0E7C7B" />
      </g>

      {/* Small figure (student) on the left */}
      <g>
        <circle cx="168" cy="252" r="13" fill="#38BDF8" />
        <path d="M168 267 L168 302" stroke="#0E7C7B" strokeWidth="13" strokeLinecap="round" />
        <path d="M156 280 L180 280" stroke="#0E7C7B" strokeWidth="9" strokeLinecap="round" />
        <path d="M168 302 L159 330 M168 302 L177 330" stroke="#0E7C7B" strokeWidth="9" strokeLinecap="round" />
      </g>

      {/* Floating sparkles */}
      <path d="M150 130 l5 12 12 5 -12 5 -5 12 -5 -12 -12 -5 12 -5 z" fill="#F59E0B" />
      <path d="M430 140 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4 z" fill="#0284C7" />
    </svg>
  );
}
