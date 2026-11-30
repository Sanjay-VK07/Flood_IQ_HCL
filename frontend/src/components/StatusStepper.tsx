"use client";

import React from "react";

const STAGES = [
  { key: "Received", match: ["New", "Triaged"] },
  { key: "Under Review", match: ["In Review"] },
  { key: "Team Assigned", match: ["Team Assigned"] },
  { key: "Acknowledged", match: ["Acknowledged"] },
  { key: "En Route", match: ["En Route"] },
  { key: "On-Scene", match: ["In Progress"] },
  { key: "Resolved", match: ["Resolved"] },
];

function currentIndex(status: string): number {
  const i = STAGES.findIndex((s) => s.match.includes(status));
  return i < 0 ? 0 : i;
}

export default function StatusStepper({ status }: { status: string }) {
  const cur = currentIndex(status);
  return (
    <div className="flex items-center w-full" aria-label={`Response stage: ${STAGES[cur].key}`}>
      {STAGES.map((s, i) => {
        const done = i < cur;
        const active = i === cur;
        const dotColor = done ? "#15965B" : active ? "#F5C928" : "var(--border-active)";
        const fillColor = done ? "#15965B" : active ? "#F5C928" : "transparent";
        return (
          <React.Fragment key={s.key}>
            <div className="flex flex-col items-center shrink-0" style={{ minWidth: 0 }}>
              <div
                className="rounded-full flex items-center justify-center"
                style={{
                  width: active ? 14 : 10,
                  height: active ? 14 : 10,
                  background: fillColor,
                  border: `2px solid ${dotColor}`,
                  boxShadow: active ? "0 0 0 3px rgba(245, 201, 40, 0.28)" : "none",
                }}
              />
              <span
                className="mt-1 text-[8.5px] font-semibold text-center leading-tight"
                style={{ color: done || active ? "var(--text-primary)" : "var(--text-muted)", maxWidth: 52 }}
              >
                {s.key}
              </span>
            </div>
            {i < STAGES.length - 1 && (
              <div
                className="flex-1 h-[2px] mb-4"
                style={{ background: i < cur ? "#15965B" : "var(--border-hairline)" }}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
