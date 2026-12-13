"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Move, VideoOff } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

type Point = { x: number; y: number };
const CORNERS = [
  { name: "bottom-right", x: 1, y: 1 },
  { name: "bottom-left", x: 0, y: 1 },
  { name: "top-right", x: 1, y: 0 },
  { name: "top-left", x: 0, y: 0 },
] as const;
type Placement = Point & { name?: (typeof CORNERS)[number]["name"] };
type Drag = {
  id: number;
  timer: number;
  pointer: Point;
  grab: Point;
  active: boolean;
};

const HOLD_MS = 260;
const MAGNET_RADIUS = 112;
const SNAP_RADIUS = 72;
const clamp = (value: number, max: number) => Math.min(Math.max(0, value), max);

export interface CandidateCameraOverlayProps {
  stream: MediaStream | null;
  isRecording: boolean;
  isDisconnected: boolean;
  isActive: boolean;
  onTrackDisconnected: (reason: string) => void;
  onTrackRestored?: () => void;
}

export default function CandidateCameraOverlay({
  stream,
  isRecording,
  isDisconnected,
  isActive,
  onTrackDisconnected,
  onTrackRestored,
}: CandidateCameraOverlayProps) {
  const { t } = useLanguage();
  const [placement, setPlacement] = useState<Placement>(CORNERS[0]);
  const [dragging, setDragging] = useState(false);
  const boundsRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const settleRef = useRef<Animation | null>(null);
  const releaseRef = useRef<DOMRect | null>(null);
  const ignoreClickRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => () => {
    if (dragRef.current) window.clearTimeout(dragRef.current.timer);
    settleRef.current?.cancel();
  }, []);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const from = releaseRef.current;
    if (!overlay || !from) return;
    releaseRef.current = null;
    overlay.style.transform = "";
    const to = overlay.getBoundingClientRect();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    settleRef.current = overlay.animate(
      [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }],
      { duration: 300, easing: "cubic-bezier(.2, .85, .25, 1)" },
    );
  }, [placement]);

  function updateDrag(drag: Drag) {
    const overlay = overlayRef.current;
    const bounds = boundsRef.current;
    if (!overlay || !bounds) return;
    const rect = bounds.getBoundingClientRect();
    const width = Math.max(0, rect.width - overlay.offsetWidth);
    const height = Math.max(0, rect.height - overlay.offsetHeight);
    const raw = {
      x: clamp(drag.pointer.x - rect.left - drag.grab.x, width),
      y: clamp(drag.pointer.y - rect.top - drag.grab.y, height),
    };
    const nearest = CORNERS.reduce((best, corner) => {
      const distance = Math.hypot(raw.x - corner.x * width, raw.y - corner.y * height);
      return distance < best.distance ? { corner, distance } : best;
    }, { corner: CORNERS[0] as (typeof CORNERS)[number], distance: Infinity });
    const strength = .78 * Math.max(0, 1 - nearest.distance / MAGNET_RADIUS) ** 2;
    const x = raw.x + (nearest.corner.x * width - raw.x) * strength;
    const y = raw.y + (nearest.corner.y * height - raw.y) * strength;
    overlay.style.transform = `translate(${x - placement.x * width}px, ${y - placement.y * height}px)`;
    return nearest.distance <= SNAP_RADIUS
      ? nearest.corner
      : { x: width ? raw.x / width : placement.x, y: height ? raw.y / height : placement.y };
  }

  function handlePointerDown(event: React.PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || dragRef.current) return;
    const overlay = overlayRef.current;
    if (!overlay) return;
    ignoreClickRef.current = false;
    const rect = overlay.getBoundingClientRect();
    const drag: Drag = {
      id: event.pointerId,
      timer: 0,
      pointer: { x: event.clientX, y: event.clientY },
      grab: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      active: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = drag;
    drag.timer = window.setTimeout(() => {
      settleRef.current?.cancel();
      drag.active = true;
      ignoreClickRef.current = true;
      setDragging(true);
      updateDrag(drag);
    }, HOLD_MS);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.id) return;
    drag.pointer = { x: event.clientX, y: event.clientY };
    if (drag.active) updateDrag(drag);
  }

  function endDrag(event: React.PointerEvent<HTMLButtonElement>, cancelled = false) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.id) return;
    dragRef.current = null;
    window.clearTimeout(drag.timer);
    if (!drag.active) return;
    const overlay = overlayRef.current;
    if (!overlay) return;
    if (!cancelled) drag.pointer = { x: event.clientX, y: event.clientY };
    const target = cancelled ? placement : updateDrag(drag) ?? placement;
    releaseRef.current = overlay.getBoundingClientRect();
    setDragging(false);
    setPlacement({ ...target });
  }

  const activeRef = useRef(isActive);
  const onDisconnectRef = useRef(onTrackDisconnected);
  const onRestoreRef = useRef(onTrackRestored);

  useEffect(() => {
    activeRef.current = isActive;
  }, [isActive]);

  useEffect(() => {
    onDisconnectRef.current = onTrackDisconnected;
  }, [onTrackDisconnected]);

  useEffect(() => {
    onRestoreRef.current = onTrackRestored;
  }, [onTrackRestored]);

  // Attach MediaStream to the mirrored corner <video> element
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) {
      el.play().catch(() => {
        // Ignore autoplay promise rejection; muted+playsInline handles browser policies
      });
    }
    return () => {
      if (el.srcObject === stream) {
        el.srcObject = null;
      }
    };
  }, [stream]);

  // Monitor videoTrack ended & mute events mid-assessment
  useEffect(() => {
    if (!isActive || !stream) return;

    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length === 0) {
      onDisconnectRef.current("No active video track in stream");
      return;
    }

    const track = videoTracks[0];
    if (track.readyState === "ended") {
      onDisconnectRef.current("Video track already ended");
      return;
    }

    const handleEnded = () => {
      if (!activeRef.current) return;
      onDisconnectRef.current("Camera video track ended");
    };

    const handleMute = () => {
      if (!activeRef.current) return;
      onDisconnectRef.current("Camera video track muted");
    };

    const handleUnmute = () => {
      if (!activeRef.current) return;
      onRestoreRef.current?.();
    };

    track.addEventListener("ended", handleEnded);
    track.addEventListener("mute", handleMute);
    track.addEventListener("unmute", handleUnmute);

    return () => {
      track.removeEventListener("ended", handleEnded);
      track.removeEventListener("mute", handleMute);
      track.removeEventListener("unmute", handleUnmute);
    };
  }, [stream, isActive]);

  const handleCycleCorner = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 0 && ignoreClickRef.current) return;
    settleRef.current?.cancel();
    const index = CORNERS.findIndex((corner) => corner.name === placement.name);
    setPlacement(CORNERS[(index + 1) % CORNERS.length]);
  };

  const hasLiveVideo =
    !isDisconnected &&
    Boolean(
      stream &&
        stream
          .getVideoTracks()
          .some((tr) => tr.readyState === "live" && tr.enabled)
    );

  return (
    <div ref={boundsRef} className="pointer-events-none fixed inset-x-4 bottom-4 z-40"
      style={{ top: "min(5rem, max(1rem, calc(100dvh - 9rem)))" }}>
    <div
      ref={overlayRef}
      data-testid="candidate-camera-overlay"
      data-corner={placement.name ?? "free"}
      className="pointer-events-auto absolute h-32 max-h-full w-52 max-w-full select-none overflow-hidden rounded-xl border border-slate-700/85 bg-slate-950 shadow-xl"
      style={{
        left: `${placement.x * 100}%`,
        top: `${placement.y * 100}%`,
        translate: `${-placement.x * 100}% ${-placement.y * 100}%`,
      }}
    >
      {/* Mirrored Live Webcam Preview */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{ transform: "scaleX(-1)" }}
        className={`h-full w-full object-cover ${
          hasLiveVideo ? "opacity-100" : "opacity-20"
        }`}
      />

      {/* Offline Fallback Notice (never hides the overlay card) */}
      {!hasLiveVideo && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-slate-950/85 px-2 text-center text-red-300">
          <VideoOff className="h-5 w-5" />
          <span className="text-[11px] font-semibold">
            {t("cameraDisconnectedPill")}
          </span>
        </div>
      )}

      {/* Top-Left Compact REC / Status Pill */}
      <div className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white backdrop-blur-sm">
        {isDisconnected || !hasLiveVideo ? (
          <>
            <span className="h-2 w-2 rounded-full bg-red-500" />
            <span className="text-red-300">{t("cameraDisconnectedPill")}</span>
          </>
        ) : isRecording ? (
          <>
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
            <span>{t("cameraRecPill")}</span>
          </>
        ) : (
          <>
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>{t("cameraLivePill")}</span>
          </>
        )}
      </div>

      {/* Move handle: tap to cycle corners or hold to drag. */}
      <button
        type="button"
        onClick={handleCycleCorner}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => endDrag(event)}
        onPointerCancel={(event) => endDrag(event, true)}
        onLostPointerCapture={(event) => endDrag(event, true)}
        title={t("cameraSnapCornerAria")}
        aria-label={t("cameraSnapCornerAria")}
        data-testid="camera-snap-corner-btn"
        className={`absolute right-1.5 top-1.5 inline-flex h-6 w-6 touch-none items-center justify-center rounded-md bg-black/55 text-white/90 backdrop-blur-sm transition-colors hover:bg-black/80 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${dragging ? "cursor-grabbing ring-1 ring-white/60" : "cursor-grab"}`}
      >
        <Move className="h-3.5 w-3.5" />
      </button>
    </div>
    </div>
  );
}
