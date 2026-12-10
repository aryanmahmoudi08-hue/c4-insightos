import { useId } from "react";
import { PlatformId } from "@/lib/content-dash/types";

/** Simplified platform marks, drawn inline so they stay sharp at any size and need no network. */
export default function ChannelLogo({
  id,
  size = 16,
  className = "",
}: {
  id: PlatformId;
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    className: `shrink-0 ${className}`,
    "aria-hidden": true,
  } as const;

  switch (id) {
    case "instagram":
      return (
        <svg {...common}>
          <defs>
            <radialGradient id={`ig${uid}`} cx="0.25" cy="1.05" r="1.25">
              <stop offset="0" stopColor="#ffd600" />
              <stop offset="0.25" stopColor="#ff7a00" />
              <stop offset="0.5" stopColor="#ff0069" />
              <stop offset="0.75" stopColor="#d300c5" />
              <stop offset="1" stopColor="#7638fa" />
            </radialGradient>
          </defs>
          <rect x="1" y="1" width="22" height="22" rx="6.2" fill={`url(#ig${uid})`} />
          <rect
            x="5.4"
            y="5.4"
            width="13.2"
            height="13.2"
            rx="4"
            fill="none"
            stroke="#fff"
            strokeWidth="1.7"
          />
          <circle cx="12" cy="12" r="3.3" fill="none" stroke="#fff" strokeWidth="1.7" />
          <circle cx="16.3" cy="7.7" r="1" fill="#fff" />
        </svg>
      );
    case "tiktok": {
      const note =
        "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z";
      return (
        <svg {...common}>
          <circle
            cx="12"
            cy="12"
            r="11.5"
            fill="#000"
            stroke="rgb(255 255 255 / 0.14)"
            strokeWidth="0.6"
          />
          <g transform="translate(5.4 5.6) scale(0.53)">
            <path d={note} fill="#25f4ee" transform="translate(-0.9 -0.9)" />
            <path d={note} fill="#fe2c55" transform="translate(0.9 0.9)" />
            <path d={note} fill="#fff" />
          </g>
        </svg>
      );
    }
    case "youtube":
      return (
        <svg {...common}>
          <rect x="1" y="4.6" width="22" height="14.8" rx="4.4" fill="#ff0000" />
          <path d="M9.8 8.6v6.8l5.9-3.4z" fill="#fff" />
        </svg>
      );
    case "linkedin":
      return (
        <svg {...common}>
          <rect x="1" y="1" width="22" height="22" rx="3.2" fill="#0a66c2" />
          <circle cx="7.2" cy="6.9" r="1.75" fill="#fff" />
          <rect x="5.7" y="9.6" width="3" height="8.9" fill="#fff" />
          <path
            d="M10.9 9.6h2.85v1.25c.45-.8 1.55-1.5 3-1.5 2.75 0 3.4 1.75 3.4 4.15v5h-3v-4.4c0-1.15-.3-2.1-1.55-2.1-1.3 0-1.75.95-1.75 2.15v4.35h-2.95z"
            fill="#fff"
          />
        </svg>
      );
    case "meta":
      return (
        <svg {...common}>
          <path
            d="M12 11.2C10.2 8.3 8.7 7 6.8 7 4.4 7 2.8 9.7 2.8 12.9c0 2.3 1.1 3.9 3 3.9 2.1 0 3.6-2.4 6.2-6.5 2.6 4.1 4.1 6.5 6.2 6.5 1.9 0 3-1.6 3-3.9 0-3.2-1.6-5.9-4-5.9-1.9 0-3.4 1.3-5.2 4.2z"
            fill="none"
            stroke="#0082fb"
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}
