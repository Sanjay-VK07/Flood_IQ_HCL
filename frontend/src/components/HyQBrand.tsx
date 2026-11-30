"use client";

import React from "react";

export function HyQLogo({
  variant = "light",
  className = "w-11 h-8 shrink-0",
}: {
  variant?: "light" | "dark";
  className?: string;
}) {
  const monumentColor = variant === "dark" ? "#F7F8F4" : "#123D2B";
  const archCutout = variant === "dark" ? "#123D2B" : "#FFFFFF";
  const domeAccent = variant === "dark" ? "#F5C928" : "#15965B";

  return (
    <svg
      viewBox="0 0 88 58"
      className={className}
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fill={monumentColor}>
        <rect x="20" y="13" width="6.5" height="31" rx="1" />
        <path d="M19.5 13.5 C21 8.5 25.5 8.5 27 13.5 Z" />
        <line x1="23.25" y1="6.5" x2="23.25" y2="10" stroke={monumentColor} strokeWidth="1.5" strokeLinecap="round" />
        <rect x="19" y="21" width="8.5" height="2" rx="0.5" />
        <rect x="19" y="30" width="8.5" height="2" rx="0.5" />

        <rect x="61.5" y="13" width="6.5" height="31" rx="1" />
        <path d="M61 13.5 C62.5 8.5 67 8.5 68.5 13.5 Z" />
        <line x1="64.75" y1="6.5" x2="64.75" y2="10" stroke={monumentColor} strokeWidth="1.5" strokeLinecap="round" />
        <rect x="60.5" y="21" width="8.5" height="2" rx="0.5" />
        <rect x="60.5" y="30" width="8.5" height="2" rx="0.5" />

        <rect x="30" y="16" width="5" height="28" rx="0.8" />
        <path d="M29.5 16.5 C30.8 12.2 34.2 12.2 35.5 16.5 Z" />
        <rect x="53" y="16" width="5" height="28" rx="0.8" />
        <path d="M52.5 16.5 C53.8 12.2 57.2 12.2 58.5 16.5 Z" />

        <rect x="26" y="27" width="36" height="17" />
        <rect x="33" y="22" width="22" height="6" rx="1" />
        <path d="M36 22 C39 16 49 16 52 22 Z" fill={domeAccent} />

        <path d="M39 44 V34.5 C39 30.8 49 30.8 49 34.5 V44 Z" fill={archCutout} />
        <path d="M29 44 V37 C29 34.8 34 34.8 34 37 V44 Z" fill={archCutout} />
        <path d="M54 44 V37 C54 34.8 59 34.8 59 37 V44 Z" fill={archCutout} />
      </g>

      <path
        d="M4 46 C18 39 32 45 48 48 C62 50 74 44 84 41 C72 49 58 53 42 51 C26 49 14 48 4 46 Z"
        fill="#15965B"
      />
      <path
        d="M8 51 C24 45 40 50 56 52 C68 53 78 49 85 46 C73 53 57 57 40 55 C25 53 15 53 8 51 Z"
        fill="#F5C928"
      />
    </svg>
  );
}
