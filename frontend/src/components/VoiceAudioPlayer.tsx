"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Volume2 } from "lucide-react";
import { api } from "@/lib/api";

export function VoiceAudioPlayer({
  incidentId,
  durationSec,
  transcript,
  transcriptStatus,
  transcriptConfidence,
}: {
  incidentId: string;
  durationSec?: number | null;
  transcript?: string | null;
  transcriptStatus?: string | null;
  transcriptConfidence?: number | null;
}) {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  async function handleLoadAudio() {
    setLoading(true);
    setError(null);
    try {
      const blob = await api.fetchIncidentVoiceBlob(incidentId);
      const url = URL.createObjectURL(blob);
      setAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load voice recording.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[var(--accent)]">
          <Volume2 className="w-3.5 h-3.5" />
          <span>
            Citizen Voice Message
            {durationSec != null && durationSec > 0 ? ` (${Math.round(durationSec)}s)` : ""}
          </span>
        </div>
        {!audioUrl && (
          <button
            type="button"
            onClick={handleLoadAudio}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-bold cursor-pointer disabled:opacity-60"
          >
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Volume2 className="w-3 h-3" />}
            {loading ? "Loading..." : "Load & Play Audio"}
          </button>
        )}
      </div>

      {error && <div className="text-[11.5px] text-[var(--critical)]">{error}</div>}

      {audioUrl && (
        <audio controls src={audioUrl} className="w-full h-9" preload="metadata">
          Your browser does not support audio playback.
        </audio>
      )}

      <div className="p-2 rounded-[6px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[11.5px]">
        {transcript ? (
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
              Automatic Transcript
              {transcriptConfidence != null
                ? ` · Confidence: ${(transcriptConfidence * 100).toFixed(0)}%`
                : " · Uncalibrated confidence"}
            </div>
            <div className="text-[var(--text-primary)]">{transcript}</div>
          </div>
        ) : (
          <div className="text-[var(--text-muted)] italic">
            Transcript unavailable — listen to audio
            {transcriptStatus && transcriptStatus !== "unavailable" ? ` (${transcriptStatus})` : ""}
          </div>
        )}
      </div>
    </div>
  );
}
