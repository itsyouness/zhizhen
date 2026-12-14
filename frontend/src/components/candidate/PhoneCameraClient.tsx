"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Loader2, VideoOff } from "@/components/Icons";
import PortalHeader from "@/components/PortalHeader";
import { useLanguage } from "@/lib/i18n";
import {
  getPhoneCameraState,
  postPhoneCameraAudio,
  postPhoneCameraFrame,
  postPhoneCameraSignal,
} from "@/lib/api";

// Phone side of the QR phone-as-camera fallback: the candidate scans the QR
// code shown on a computer with no detected camera, lands here, and this
// page streams the phone camera to that computer over WebRTC. Signaling
// (offer/answer/ICE) is relayed by the backend; video flows peer-to-peer,
// so phone and computer should be on the same Wi-Fi.
export default function PhoneCameraClient({
  sessionId,
}: {
  sessionId: string;
}) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<
    "idle" | "connecting" | "live" | "denied" | "error"
  >("idle");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pollRef = useRef<number | null>(null);
  const relayRef = useRef<number | null>(null);

  const cleanup = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (relayRef.current !== null) {
      window.clearInterval(relayRef.current);
      relayRef.current = null;
    }
    pcRef.current?.close();
    pcRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const start = useCallback(async () => {
    const params = new URLSearchParams(window.location.search);
    const roomId = params.get("room") || "";
    const token = params.get("token") || "";
    if (!roomId || !token || !sessionId) {
      setStatus("error");
      return;
    }
    setStatus("connecting");
    try {
      const videoConstraints = {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 360 },
        frameRate: { ideal: 15, max: 20 },
      } as const;
      let stream: MediaStream;
      try {
        // Camera + microphone, so the recruiter recording has sound.
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: { echoCancellation: true, noiseSuppression: true },
        });
      } catch {
        // Mic denied/absent must not block the camera.
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => undefined);
      }
      // Best effort: keep the phone screen awake while streaming.
      const wakeLock = (
        navigator as Navigator & {
          wakeLock?: { request: (type: string) => Promise<unknown> };
        }
      ).wakeLock;
      wakeLock?.request("screen").catch(() => undefined);

      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: "stun:stun.cloudflare.com:3478" },
          { urls: "stun:stun.l.google.com:19302" },
        ],
      });
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void postPhoneCameraSignal(roomId, token, {
            kind: "ice",
            role: "phone",
            candidate: event.candidate.toJSON(),
          }).catch(() => undefined);
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (
          pc.iceConnectionState === "connected" ||
          pc.iceConnectionState === "completed"
        ) {
          setStatus("live");
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") setStatus("live");
        if (
          pc.connectionState === "failed" ||
          pc.connectionState === "closed"
        ) {
          setStatus((prev) => (prev === "live" ? "error" : prev));
        }
      };

      // Frame-relay fallback: desktop switches the room to relay mode when
      // WebRTC cannot connect; then we post JPEG frames through the backend.
      let relayStarted = false;
      const startRelay = () => {
        if (relayStarted) return;
        relayStarted = true;
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 360;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const sendFrame = () => {
          const video = videoRef.current;
          if (!video || video.readyState < 2) return;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => {
              if (!blob) return;
              void postPhoneCameraFrame(roomId, token, blob)
                .then(() => setStatus("live"))
                .catch(() => undefined);
            },
            "image/jpeg",
            0.6
          );
        };
        sendFrame();
        relayRef.current = window.setInterval(sendFrame, 200);
        startAudioRelay();
      };

      // Relay-mode audio: capture mic PCM, downsample to 16kHz mono int16,
      // post ~0.5s batches; desktop mixes them into the recording.
      let audioStarted = false;
      const startAudioRelay = () => {
        if (audioStarted) return;
        audioStarted = true;
        const micStream = streamRef.current;
        if (!micStream || micStream.getAudioTracks().length === 0) return;
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext })
              .webkitAudioContext;
          const ctx = new AudioCtx();
          void ctx.resume().catch(() => undefined);
          const source = ctx.createMediaStreamSource(micStream);
          const processor = ctx.createScriptProcessor(4096, 1, 1);
          const targetRate = 16000;
          let pending: number[] = [];
          processor.onaudioprocess = (event) => {
            const input = event.inputBuffer.getChannelData(0);
            const ratio = ctx.sampleRate / targetRate;
            const outLen = Math.floor(input.length / ratio);
            for (let i = 0; i < outLen; i++) {
              const sample = input[Math.floor(i * ratio)] || 0;
              pending.push(
                Math.max(-32768, Math.min(32767, Math.round(sample * 32767)))
              );
            }
            if (pending.length >= targetRate / 2) {
              const batch = new Int16Array(pending);
              pending = [];
              void postPhoneCameraAudio(roomId, token, batch.buffer).catch(
                () => undefined
              );
            }
          };
          source.connect(processor);
          processor.connect(ctx.destination);
        } catch {
          // Audio relay is best-effort; video relay continues without it.
        }
      };

      let answered = false;
      let appliedIce = 0;
      const poll = async () => {
        try {
          const state = await getPhoneCameraState(roomId, token);
          if (state.mode === "relay") startRelay();
          if (!answered && state.offer) {
            await pc.setRemoteDescription(state.offer);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await postPhoneCameraSignal(roomId, token, {
              kind: "answer",
              sdp: { type: answer.type, sdp: answer.sdp },
            });
            answered = true;
          }
          if (answered) {
            for (const candidate of state.ice_desktop.slice(appliedIce)) {
              await pc.addIceCandidate(candidate).catch(() => undefined);
            }
            appliedIce = state.ice_desktop.length;
          }
        } catch {
          setStatus((prev) => (prev === "live" ? prev : "error"));
        }
      };
      await poll();
      pollRef.current = window.setInterval(() => void poll(), 1500);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      setStatus(
        name === "NotAllowedError" || name === "PermissionDeniedError"
          ? "denied"
          : "error"
      );
    }
  }, [sessionId]);

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F6F9] dark:bg-[#0F141A]">
      <PortalHeader portal="candidate" />
      <main className="flex flex-1 items-start justify-center p-5">
        <section className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-[#263145] dark:bg-[#131924]">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">
            {t("phonePageTitle")}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {t("phonePageDesc")}
          </p>

          <div className="relative mx-auto mt-5 aspect-video w-full overflow-hidden rounded-lg bg-slate-950">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{ transform: "scaleX(-1)" }}
              className="h-full w-full object-cover"
            />
            {status === "live" && (
              <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded bg-black/70 px-2 py-0.5 text-xs font-medium text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                LIVE
              </span>
            )}
          </div>

          {status === "idle" && (
            <button
              type="button"
              onClick={() => void start()}
              className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#426EFF] px-6 text-[15px] font-medium text-white hover:bg-[#3158D9]"
            >
              <Camera className="h-4 w-4" />
              <span>{t("phonePageEnableBtn")}</span>
            </button>
          )}
          {status === "connecting" && (
            <p className="mt-5 inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t("phonePageConnecting")}</span>
            </p>
          )}
          {status === "live" && (
            <p
              role="status"
              className="mt-5 text-sm font-medium text-emerald-700 dark:text-emerald-300"
            >
              {t("phonePageLive")}
            </p>
          )}
          {(status === "denied" || status === "error") && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-left text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <VideoOff className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {t(status === "denied" ? "phonePageDenied" : "phonePageError")}
              </span>
            </div>
          )}
          {(status === "denied" || status === "error") && (
            <button
              type="button"
              onClick={() => {
                cleanup();
                setStatus("idle");
              }}
              className="mt-4 inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 px-5 text-sm font-medium text-slate-700 dark:border-slate-600 dark:text-slate-200"
            >
              {t("retryCameraBtn")}
            </button>
          )}
        </section>
      </main>
    </div>
  );
}
