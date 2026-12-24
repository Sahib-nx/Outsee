"use client";

import * as React from "react";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatExpiryHint(expiresAt: string | null | undefined): string | null {
  if (!expiresAt) return null;
  const msLeft = new Date(expiresAt).getTime() - Date.now();
  if (Number.isNaN(msLeft)) return null;
  if (msLeft <= 0) return "Expired";
  const hours = Math.ceil(msLeft / (60 * 60 * 1000));
  return hours <= 1 ? "Expires in <1h" : `Expires in ${hours}h`;
}

export function AudioPlayer({
  src,
  durationHint,
  expiresAt,
}: {
  src: string;
  durationHint?: number | null;
  expiresAt?: string | null;
}) {
  const audioRef = React.useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(durationHint ?? 0);
  const [loadError, setLoadError] = React.useState(false);

  const expiryHint = formatExpiryHint(expiresAt);

  if (expiryHint === "Expired" || loadError) {
    return (
      <div className="rounded-lg border border-border bg-surface-muted/60 px-3 py-2 text-xs italic text-ink-muted">
        {expiryHint === "Expired"
          ? "Voice message expired (48h retention)."
          : "Voice message could not be played or has expired."}
      </div>
    );
  }

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = audioRef.current;
    const nextTime = Number(e.target.value);
    if (el && Number.isFinite(nextTime)) {
      el.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  };

  return (
    <div className="flex min-w-[205px] items-center gap-2.5 rounded-lg border border-border bg-surface-muted/60 px-2.5 py-2">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onError={() => setLoadError(true)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
      />
      <Button
        type="button"
        size="icon"
        variant="secondary"
        className="h-9 w-9 shrink-0 rounded-full"
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        onClick={toggle}
      >
        {playing ? (
          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </Button>
      <div className="min-w-0 flex-1 space-y-1">
        <input
          type="range"
          min={0}
          max={duration > 0 ? duration : 1}
          step={0.1}
          value={Math.min(currentTime, duration > 0 ? duration : 1)}
          onChange={handleSeek}
          aria-label="Seek voice message"
          className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
        />
        <div className="flex justify-between gap-2 text-[10px] text-ink-muted tabular-nums">
          <span>
            {formatDuration(currentTime)} / {formatDuration(duration)}
          </span>
          {expiryHint ? <span>{expiryHint}</span> : null}
        </div>
      </div>
    </div>
  );
}
