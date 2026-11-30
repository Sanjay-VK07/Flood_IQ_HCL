"use client";

import React, { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, toggleTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && theme === "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
      aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
      className="inline-flex items-center gap-2 cursor-pointer group"
    >
      <span className="relative inline-flex items-center justify-between w-[58px] h-[28px] p-1 rounded-full bg-[#123D2B] border border-[#2C6147] shadow-xs transition-colors">
        <span
          className={`w-[20px] h-[20px] rounded-full flex items-center justify-center transition-all ${
            !isDark ? "bg-[#F5C928] text-[#111A17] shadow-xs" : "text-[#8FB09C]"
          }`}
        >
          <Sun className="w-3 h-3" />
        </span>
        <span
          className={`w-[20px] h-[20px] rounded-full flex items-center justify-center transition-all ${
            isDark ? "bg-[#F5C928] text-[#111A17] shadow-xs" : "text-[#C5D8CB]"
          }`}
        >
          <Moon className="w-3 h-3" />
        </span>
      </span>
      {!compact && (
        <span className="hidden sm:inline text-[11px] font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
          {isDark ? "Dark" : "Light"}
        </span>
      )}
    </button>
  );
}
