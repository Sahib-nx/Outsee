"use client";

import * as React from "react";
import { Loader2, Mic, RotateCcw, Send, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AudioPlayer } from "@/features/chat/components/audio-player";
import { MAX_VOICE_DURATION_SECONDS } from "@/features/chat/schemas";

const PREFERRED_AUDIO_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

export function selectSupportedAudioMimeType(
  isSupported: (mime: string) => boolean = (m) =>
    typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m),
): string {
  for (const mime of PREFERRED_AUDIO_MIME_TYPES) {
    if (isSupported(mime)) return mime;
  }
  return "";
}

interface VoiceRecorderProps {
  onSend: (file: File, durationSeconds: number) => Promise<boolean>;
  onCancel: () => void;
}

const BAR_COUNT = 16;

export function VoiceRecorder({ onSend, onCancel }: VoiceRecorderProps) {
  const [status, setStatus] = React.useState<
    "idle" | "recording" | "preview" | "sending" | "error"
  >("idle");
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [elapsed, setElapsed] = React.useState(0);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [recordedFile, setRecordedFile] = React.useState<File | null>(null);
  const [levels, setLevels] = React.useState<number[]>(() => Array(BAR_COUNT).fill(18));

  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const chunksRef = React.useRef<BlobPart[]>([]);
  const timerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const rafRef = React.useRef<number | null>(null);
  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const previewUrlRef = React.useRef<string | null>(null);

  const stopTracksAndTimer = React.useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (recorderRef.current?.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      stopTracksAndTimer();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, [stopTracksAndTimer]);

  const startMeter = (stream: MediaStream) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      let lastUpdate = 0;
      const tick = (now: number) => {
        if (now - lastUpdate > 90) {
          lastUpdate = now;
          analyser.getByteFrequencyData(freqData);
          const next: number[] = [];
          for (let i = 0; i < BAR_COUNT; i += 1) {
            const sample = freqData[i % freqData.length] ?? 0;
            next.push(Math.max(16, Math.min(100, Math.round((sample / 255) * 100))));
          }
          setLevels(next);
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Waveform visualization is progressive enhancement; recording still proceeds
    }
  };

  const startRecording = async () => {
    if (
      typeof window === "undefined" ||
      typeof MediaRecorder === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setErrorMsg("Voice recording isn't supported in this browser. Try a modern mobile browser.");
      setStatus("error");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = selectSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      setElapsed(0);
      setErrorMsg(null);
      setUploadError(null);
      setStatus("recording");
      startMeter(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const finalType = recorder.mimeType.split(";")[0] || "audio/webm";
        const ext = finalType.includes("mp4") ? "m4a" : finalType.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(chunksRef.current, { type: finalType });
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: finalType });
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setPreviewUrl(url);
        setRecordedFile(file);
        setStatus("preview");
        stopTracksAndTimer();
      };

      recorder.start();
      timerRef.current = setInterval(() => {
        setElapsed((prev) => {
          const next = prev + 1;
          if (next >= MAX_VOICE_DURATION_SECONDS && recorderRef.current?.state === "recording") {
            recorderRef.current.stop();
          }
          return next;
        });
      }, 1000);
    } catch (err) {
      const denied = err instanceof DOMException && err.name === "NotAllowedError";
      setErrorMsg(
        denied
          ? "Microphone permission denied. Allow microphone access in browser settings to record."
          : "Microphone is unavailable right now. Check your device and retry.",
      );
      setStatus("error");
      stopTracksAndTimer();
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    }
  };

  const handleSend = () => {
    if (!recordedFile || status === "sending") return;
    setUploadError(null);
    setStatus("sending");
    // Hand off immediately so ChatRoom renders the optimistic voice bubble right away
    // with its own managed object URL, uploading in the background with retry/cancel UI.
    void onSend(recordedFile, Math.max(1, elapsed));
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    onCancel();
  };

  const handleDiscard = () => {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    stopTracksAndTimer();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    onCancel();
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-2.5 shadow-card">
      {status === "idle" ? (
        <>
          <Button type="button" size="sm" onClick={() => void startRecording()}>
            <Mic className="h-3.5 w-3.5" aria-hidden="true" />
            Start recording
          </Button>
          <span className="text-xs text-ink-muted">
            Max 3 min · private · auto-deletes after 48h
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={handleDiscard}
            className="ml-auto"
          >
            Cancel
          </Button>
        </>
      ) : null}

      {status === "recording" ? (
        <div className="flex w-full items-center gap-2.5">
          <span
            className="inline-flex h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-destructive"
            aria-hidden="true"
          />
          <span className="shrink-0 text-xs font-semibold text-ink tabular-nums">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </span>
          <div
            className="flex h-6 flex-1 items-center gap-0.5 overflow-hidden"
            aria-label="Live audio level"
          >
            {levels.map((lvl, idx) => (
              <span
                key={idx}
                className="w-1 flex-1 rounded-full bg-accent/80 transition-[height] duration-75"
                style={{ height: `${lvl}%` }}
              />
            ))}
          </div>
          <Button type="button" size="sm" variant="secondary" onClick={stopRecording}>
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            Stop
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Cancel and discard recording"
            onClick={handleDiscard}
            className="h-8 w-8 shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {(status === "preview" || status === "sending") && previewUrl ? (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <AudioPlayer src={previewUrl} durationHint={elapsed} />
            </div>
            <Button
              type="button"
              size="sm"
              disabled={status === "sending"}
              aria-busy={status === "sending" ? true : undefined}
              onClick={() => void handleSend()}
            >
              {status === "sending" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Uploading…
                </>
              ) : uploadError ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  Send
                </>
              )}
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={status === "sending"}
              aria-label="Discard recording"
              onClick={handleDiscard}
              className="h-8 w-8"
            >
              <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
            </Button>
          </div>
          {uploadError ? (
            <p role="alert" className="text-[11px] font-medium text-destructive">
              {uploadError}
            </p>
          ) : (
            <p className="text-[11px] text-ink-muted">
              Voice message will expire and be deleted automatically after 48 hours.
            </p>
          )}
        </div>
      ) : null}

      {status === "error" ? (
        <div
          role="alert"
          className="flex w-full items-center justify-between gap-2 text-xs text-destructive"
        >
          <span>{errorMsg}</span>
          <div className="flex shrink-0 gap-1">
            <Button type="button" size="sm" variant="outline" onClick={() => void startRecording()}>
              Retry
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={handleDiscard}>
              Close
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
