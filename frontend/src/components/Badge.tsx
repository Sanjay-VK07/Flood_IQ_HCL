import React from "react";

export type BadgeTone = "critical" | "high" | "moderate" | "low" | "accent" | "blue" | "neutral";

const TONE_CLASSES: Record<BadgeTone, string> = {
  critical:
    "bg-[#FEF2F2] text-[#991B1B] border-[#E7A9A4] dark:bg-[#C93B32]/20 dark:text-[#F29B95] dark:border-[#C93B32]/45",
  high:
    "bg-[#FFF7ED] text-[#9A4A0B] border-[#F6C78A] dark:bg-[#D97706]/20 dark:text-[#F5B76E] dark:border-[#D97706]/45",
  moderate:
    "bg-[#FEF9E2] text-[#7A5B00] border-[#EED46D] dark:bg-[#F5C928]/18 dark:text-[#F5D65C] dark:border-[#F5C928]/45",
  low:
    "bg-[#E8F5EE] text-[#0E683E] border-[#A5D9BE] dark:bg-[#15965B]/20 dark:text-[#5FD397] dark:border-[#15965B]/45",
  accent:
    "bg-[#E8F1E7] text-[#123D2B] border-[#B6D2B2] dark:bg-[#15965B]/20 dark:text-[#7CE0AC] dark:border-[#15965B]/45",
  blue:
    "bg-[#E8F1E7] text-[#123D2B] border-[#B6D2B2] dark:bg-[#15965B]/20 dark:text-[#7CE0AC] dark:border-[#15965B]/45",
  neutral:
    "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-hairline)]",
};

export function toneFromBand(band?: string | null): BadgeTone {
  switch ((band || "").toLowerCase()) {
    case "critical":
      return "critical";
    case "high":
      return "high";
    case "moderate":
    case "medium":
      return "moderate";
    case "low":
      return "low";
    default:
      return "neutral";
  }
}

export function bandFromScore(score: number): "Critical" | "High" | "Moderate" | "Low" {
  if (score >= 75) return "Critical";
  if (score >= 50) return "High";
  if (score >= 30) return "Moderate";
  return "Low";
}

export function Badge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] border text-[10px] font-bold uppercase tracking-[0.05em] whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
