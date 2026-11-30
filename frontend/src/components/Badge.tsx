import React from "react";

export type BadgeTone = "critical" | "high" | "moderate" | "low" | "accent" | "blue" | "neutral";

const TONE_CLASSES: Record<BadgeTone, string> = {
  critical:
    "bg-[#FEF2F2] text-[#991B1B] border-[#DCA8A3] dark:bg-[#D9635C]/15 dark:text-[#E5A099] dark:border-[#D9635C]/40",
  high:
    "bg-[#FFF7ED] text-[#9A3412] border-[#FDBA74] dark:bg-[#D08A4A]/15 dark:text-[#D08A4A] dark:border-[#D08A4A]/40",
  moderate:
    "bg-[#FFFBEB] text-[#92400E] border-[#D8BB6A] dark:bg-[#C3A855]/15 dark:text-[#D8BB6A] dark:border-[#C3A855]/40",
  low:
    "bg-[#EFF4F9] text-[#2C4E6B] border-[#BFD3E3] dark:bg-[#5B84A8]/15 dark:text-[#9CC0E0] dark:border-[#5B84A8]/40",
  accent:
    "bg-[#EFF4F9] text-[#1F4E79] border-[#C6D8E6] dark:bg-[#3F6E9E]/15 dark:text-[#9CC0E0] dark:border-[#3F6E9E]/40",
  blue:
    "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] dark:bg-[#6B97BF]/15 dark:text-[#8AB4D8] dark:border-[#6B97BF]/40",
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
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[10px] font-bold uppercase tracking-[0.05em] whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
