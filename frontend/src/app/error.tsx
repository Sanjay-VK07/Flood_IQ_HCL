"use client";

import React, { useEffect } from "react";
import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("FloodIQ UI error boundary:", error);
  }, [error]);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-6 space-y-4 shadow-sm">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
          HyQ Hyderabad · Recovery Mode
        </div>
        <h1 className="text-[18px] font-bold text-[var(--text-primary)]">
          Something went wrong loading this view
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)]">
          {error?.message || "An unexpected client error occurred."} You can retry or go directly to Emergency Reporting.
        </p>
        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-fg)] text-[12.5px] font-bold cursor-pointer"
          >
            Try Again
          </button>
          <Link
            href="/citizen"
            className="px-4 py-2 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-active)] text-[var(--text-primary)] text-[12.5px] font-semibold"
          >
            Citizen Emergency Portal
          </Link>
        </div>
      </div>
    </div>
  );
}
