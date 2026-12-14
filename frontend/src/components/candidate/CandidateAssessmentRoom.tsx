"use client";


import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Code2,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileCode,
  FileText,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Moon,
  Paperclip,
  Play,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Sun,
  Video,
  VideoOff,
  X,
} from "@/components/Icons";
import qrcode from "qrcode-generator";
import CandidateCameraOverlay from "@/components/CandidateCameraOverlay";
import CandidateChoicePanel from "@/components/candidate/CandidateChoicePanel";
import PortalHeader from "@/components/PortalHeader";
import ZhiZhenLogo from "@/components/ZhiZhenLogo";
import { useProctoringMonitor } from "@/hooks/useProctoringMonitor";
import { localizeError, useLanguage, type Translator } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";
import { useTheme } from "@/lib/theme";
import {
  beginCandidateAssessment,
  createPhoneCameraRoom,
  fetchCandidateSession,
  getPhoneCameraFrame,
  getPhoneCameraState,
  postPhoneCameraSignal,
  getCandidateAttachmentUrl,
  nextCandidateSample,
  startCandidateAnswering,
  submitCandidateAssessment,
  uploadCandidateRecording,
  getPhoneCameraAudio,
} from "@/lib/api";
import type {
  AttachmentKind,
  CandidateActiveSessionResponse,
  CandidateAlert,
  CandidateSessionResponse,
  TaskFormat,
  TelemetryEventType,
  WorkSampleAttachment,
} from "@/types/api";

interface CandidateAssessmentRoomProps {
  sessionId: string;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const FORMAT_BADGE_KEY: Record<TaskFormat, MessageKey> = {
  job_simulation: "formatJobSimulation",
  multi_select: "formatMultiSelect",
  structured_qa: "formatStructuredQa",
  code_edit: "formatCodeEdit",
};

function formatAttachmentBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function CandidateAttachmentIcon({ kind }: { kind: AttachmentKind }) {
  if (kind === "image") return <ImageIcon className="h-4 w-4 shrink-0" />;
  if (kind === "pdf" || kind === "document")
    return <FileText className="h-4 w-4 shrink-0" />;
  if (kind === "data") return <FileCode className="h-4 w-4 shrink-0" />;
  if (kind === "archive") return <FileArchive className="h-4 w-4 shrink-0" />;
  return <Paperclip className="h-4 w-4 shrink-0" />;
}

function CandidateAttachmentsPanel({
  sessionId,
  attachments,
  t,
  compact = false,
}: {
  sessionId: string;
  attachments?: WorkSampleAttachment[];
  t: Translator;
  compact?: boolean;
}) {
  const [expandedPdfs, setExpandedPdfs] = useState<Record<string, boolean>>({});
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    filename: string;
  } | null>(null);

  if (!attachments || attachments.length === 0) return null;

  const images = attachments.filter((a) => a.kind === "image");
  const pdfs = attachments.filter((a) => a.kind === "pdf");
  const others = attachments.filter(
    (a) => a.kind !== "image" && a.kind !== "pdf"
  );

  return (
    <section
      className={
        compact
          ? "mt-4 border-t border-[#E5E7EB] pt-4 dark:border-[#2A333E]"
          : "rounded-lg border border-[#CCD8FF] bg-[#F8FAFF] p-5 dark:border-[#2A333E] dark:bg-[#121C2E]"
      }
    >
      <div className="flex items-center gap-2 text-xs font-semibold text-[#426EFF]">
        <Paperclip className="h-4 w-4 shrink-0" />
        <span>
          {t("candidateAttachmentsTitle", { count: attachments.length })}
        </span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-[#9AA5B1]">
        {t("candidateAttachmentsHint")}
      </p>

      {images.length > 0 && (
        <div
          className={`mt-3 grid gap-2.5 ${
            compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"
          }`}
        >
          {images.map((att) => {
            const url = getCandidateAttachmentUrl(sessionId, att.attachment_id);
            return (
              <button
                key={att.attachment_id}
                type="button"
                onClick={() =>
                  setLightboxImage({ url, filename: att.filename })
                }
                className="group overflow-hidden rounded-[6px] border border-[#E5E7EB] bg-white text-left transition-colors hover:border-[#426EFF] dark:border-[#2A333E] dark:bg-[#0F141A]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={att.filename}
                  className="h-28 w-full object-cover transition-transform group-hover:scale-[1.03]"
                />
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                  <span className="truncate font-medium text-[#1F2937] dark:text-[#F3F4F6]">
                    {att.filename}
                  </span>
                  <span className="shrink-0 font-mono text-[#9CA3AF]">
                    {formatAttachmentBytes(att.size_bytes)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {pdfs.length > 0 && (
        <div className="mt-3 space-y-2.5">
          {pdfs.map((att) => {
            const inlineUrl = getCandidateAttachmentUrl(
              sessionId,
              att.attachment_id,
              false
            );
            const downloadUrl = getCandidateAttachmentUrl(
              sessionId,
              att.attachment_id,
              true
            );
            const isOpen = expandedPdfs[att.attachment_id] ?? true;
            return (
              <div
                key={att.attachment_id}
                className="overflow-hidden rounded-[6px] border border-[#E5E7EB] bg-white dark:border-[#2A333E] dark:bg-[#0F141A]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-[#1F2937] dark:text-[#F3F4F6]">
                    <FileText className="h-4 w-4 shrink-0 text-[#426EFF]" />
                    <span className="truncate font-medium">{att.filename}</span>
                    <span className="shrink-0 font-mono text-[11px] text-[#9CA3AF]">
                      {formatAttachmentBytes(att.size_bytes)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPdfs((prev) => ({
                          ...prev,
                          [att.attachment_id]: !isOpen,
                        }))
                      }
                      className="inline-flex h-7 items-center rounded border border-[#CCD8FF] bg-[#EFF3FF] px-2.5 text-xs font-medium text-[#426EFF] hover:bg-[#E1EAFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#7FA2FF]"
                    >
                      {t(
                        isOpen
                          ? "candidatePdfCollapseBtn"
                          : "candidatePdfExpandBtn"
                      )}
                    </button>
                    <a
                      href={downloadUrl}
                      download={att.filename}
                      className="inline-flex h-7 items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#6B7280] hover:border-[#426EFF] hover:text-[#426EFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#9AA5B1]"
                    >
                      <Download className="h-3 w-3" />
                      <span>{t("attachmentsDownloadBtn")}</span>
                    </a>
                  </div>
                </div>
                {isOpen && (
                  <iframe
                    title={att.filename}
                    src={inlineUrl}
                    className="h-[380px] w-full border-t border-[#E5E7EB] bg-white dark:border-[#2A333E]"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {others.length > 0 && (
        <div className="mt-3 space-y-1.5">
          {others.map((att) => {
            const downloadUrl = getCandidateAttachmentUrl(
              sessionId,
              att.attachment_id,
              true
            );
            return (
              <div
                key={att.attachment_id}
                className="flex items-center justify-between gap-2 rounded-[6px] border border-[#E5E7EB] bg-white px-3 py-2 text-xs dark:border-[#2A333E] dark:bg-[#0F141A]"
              >
                <div className="flex min-w-0 items-center gap-2 text-[#1F2937] dark:text-[#F3F4F6]">
                  <span className="text-[#426EFF]">
                    <CandidateAttachmentIcon kind={att.kind} />
                  </span>
                  <span className="truncate font-medium">{att.filename}</span>
                  <span className="shrink-0 font-mono text-[11px] text-[#9CA3AF]">
                    {formatAttachmentBytes(att.size_bytes)}
                  </span>
                </div>
                <a
                  href={downloadUrl}
                  download={att.filename}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[#CCD8FF] bg-[#EFF3FF] px-2.5 text-xs font-medium text-[#426EFF] hover:bg-[#E1EAFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#7FA2FF]"
                >
                  <Download className="h-3 w-3" />
                  <span>{t("attachmentsDownloadBtn")}</span>
                </a>
              </div>
            );
          })}
        </div>
      )}

      {lightboxImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-lg border border-[#2A333E] bg-white p-3 shadow-2xl dark:bg-[#1A2027]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-4">
              <span className="truncate text-xs font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                {lightboxImage.filename}
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="inline-flex h-7 items-center gap-1 rounded border border-[#E5E7EB] px-2.5 text-xs text-[#6B7280] hover:bg-[#F4F6F9] dark:border-[#2A333E] dark:text-[#9AA5B1]"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t("candidateCloseLightboxBtn")}</span>
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxImage.url}
              alt={lightboxImage.filename}
              className="max-h-[78vh] max-w-full rounded object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
}

function isHighSeverityCandidateEvent(evType: TelemetryEventType): boolean {
  return (
    evType === "screenshot_attempt" ||
    evType === "screen_share_attempt" ||
    evType === "paste_attempt" ||
    evType === "abnormal_text_burst" ||
    evType === "devtools_shortcut" ||
    evType === "window_shrunk_splitscreen" ||
    evType === "fullscreen_exited" ||
    evType === "camera_disconnected"
  );
}

const PREFERRED_RECORDING_MIME_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
] as const;

function pickSupportedVideoMimeType(): string {
  if (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    typeof MediaRecorder.isTypeSupported === "function"
  ) {
    for (const mime of PREFERRED_RECORDING_MIME_TYPES) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
  }
  return "video/webm";
}

function requestBrowserFullscreenSync(): void {
  if (typeof document === "undefined") return;
  try {
    if (document.fullscreenElement) return;
    const req = document.documentElement?.requestFullscreen;
    if (typeof req === "function") {
      const result = req.call(document.documentElement);
      if (result && typeof result.catch === "function") {
        result.catch(() => {
          // Ignore browser rejection; non-dismissible fullscreen bar allows retry
        });
      }
    }
  } catch {
    // Ignore unsupported fullscreen API
  }
}

function exitBrowserFullscreenSafe(): void {
  if (typeof document === "undefined") return;
  try {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      const result = document.exitFullscreen();
      if (result && typeof result.catch === "function") {
        result.catch(() => {
          // Ignore exit error
        });
      }
    }
  } catch {
    // Ignore exit error
  }
}

function formatCandidateBannerText(
  alert: CandidateAlert,
  t: Translator
): string {
  const phaseLabel = t(
    alert.phase === "reading"
      ? "alertPhaseReadingShort"
      : "alertPhaseAnsweringShort"
  );
  switch (alert.event_type) {
    case "tab_hidden":
    case "tab_returned":
    case "window_blur":
      return t("alertBannerTabSwitch", { phase: phaseLabel });
    case "screenshot_attempt":
      return t("alertBannerScreenshot", { phase: phaseLabel });
    case "copy_attempt":
    case "cut_attempt":
    case "paste_attempt":
    case "context_menu":
      return t("alertBannerCopyPaste", { phase: phaseLabel });
    case "window_shrunk_splitscreen":
      return t("alertBannerSplitScreen", { phase: phaseLabel });
    case "screen_share_attempt":
      return t("alertBannerScreenShare", { phase: phaseLabel });
    case "devtools_shortcut":
      return t("alertBannerDevtools", { phase: phaseLabel });
    case "abnormal_text_burst":
      return t("alertBannerBurst", { phase: phaseLabel });
    case "fullscreen_exited":
      return t("alertBannerFullscreenExit", { phase: phaseLabel });
    case "camera_disconnected":
      return t("alertBannerCameraDisconnected", { phase: phaseLabel });
    default:
      return t("warnShortcutDetected");
  }
}

function formatCandidateAlertEntry(
  alert: CandidateAlert,
  t: Translator
): string {
  const away =
    alert.duration_away_sec != null && alert.duration_away_sec > 0
      ? alert.duration_away_sec.toFixed(1).replace(/\.0$/, "")
      : null;

  switch (alert.event_type) {
    case "tab_hidden":
      return away
        ? t("candEvTabSwitchedAway", { sec: away })
        : t("candEvTabSwitched");
    case "window_blur":
      return away
        ? t("candEvWindowBlurAway", { sec: away })
        : t("candEvWindowBlur");
    case "screenshot_attempt":
      return t("candEvScreenshot");
    case "copy_attempt":
      return t("candEvCopyBlocked");
    case "cut_attempt":
      return t("candEvCutBlocked");
    case "paste_attempt":
      return t("candEvPasteBlocked");
    case "context_menu":
      return t("candEvContextMenu");
    case "window_shrunk_splitscreen":
      return t("candEvSplitScreen");
    case "screen_share_attempt":
      return t("candEvScreenShare");
    case "devtools_shortcut":
      return t("candEvDevtools");
    case "abnormal_text_burst":
      return t("candEvTextBurst");
    case "fullscreen_exited":
      return t("candEvFullscreenExited");
    case "camera_disconnected":
      return t("candEvCameraDisconnected");
    default:
      return t("warnShortcutDetected");
  }
}

function PrintBlockedAssessmentNotice() {
  return (
    <div
      className="candidate-print-disabled-notice hidden"
      aria-hidden="true"
      data-testid="candidate-print-blocker"
    >
      <div className="max-w-lg rounded-lg border-2 border-[#111827] bg-white px-8 py-10 text-center">
        <p className="text-lg font-bold text-[#111827]">
          测评期间已禁用页面打印功能
        </p>
        <p className="mt-1.5 text-base font-semibold text-[#111827]">
          Printing disabled during assessment
        </p>
        <p className="mt-4 text-xs leading-relaxed text-[#4B5563]">
          智联招聘 · 岗位实战微测评内容受保护，请返回浏览器窗口继续作答。
          <br />
          Assessment content is protected. Please return to your browser window to continue.
        </p>
      </div>
    </div>
  );
}

function TaskPromptWatermark({
  candidateName,
  sessionId,
}: {
  candidateName: string;
  sessionId: string;
}) {
  const reactId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const patternId = `zp-wm-${reactId}`;
  const label = `${candidateName} · ${sessionId}`;

  return (
    <div
      aria-hidden="true"
      data-testid="assessment-watermark"
      className="pointer-events-none select-none absolute inset-0 z-10 overflow-hidden"
    >
      <svg className="pointer-events-none h-full w-full text-[#1F2937]/[0.022] dark:text-[#F3F4F6]/[0.022]">
        <defs>
          <pattern
            id={patternId}
            width="640"
            height="360"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-24)"
          >
            <text
              x="16"
              y="66"
              fill="currentColor"
              fontSize="12"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'PingFang SC', 'Microsoft YaHei', sans-serif"
              fontWeight="600"
            >
              {label}
            </text>
            <text
              x="340"
              y="300"
              fill="currentColor"
              fontSize="12"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'PingFang SC', 'Microsoft YaHei', sans-serif"
              fontWeight="600"
            >
              {label}
            </text>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
    </div>
  );
}

export default function CandidateAssessmentRoom({
  sessionId,
}: CandidateAssessmentRoomProps) {
  const { language, locale, setLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  const [session, setSession] = useState<CandidateSessionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [phaseBannerKey, setPhaseBannerKey] = useState<MessageKey | null>(null);
  const [showAlertDrawer, setShowAlertDrawer] = useState(false);
  const alertDrawerRef = useRef<HTMLDivElement | null>(null);

  // Sequential lifecycle transition states
  const guide = useRef<HTMLVideoElement>(null);
  const [guidePlaying, setGuidePlaying] = useState(false);
  const [isBeginning, setIsBeginning] = useState(false);
  const [isStartingAnswer, setIsStartingAnswer] = useState(false);
  const [showSwitchConfirm, setShowSwitchConfirm] = useState(false);
  const [isSwitchingSample, setIsSwitchingSample] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [autoSubmitted, setAutoSubmitted] = useState(false);

  // Camera readiness, MediaRecorder & disconnect states
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraStatus, setCameraStatus] = useState<
    "idle" | "checking" | "ready" | "error"
  >("idle");
  const [cameraErrorKey, setCameraErrorKey] = useState<MessageKey | null>(null);
  const [cameraDisconnected, setCameraDisconnected] = useState(false);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  // Phone-as-camera QR fallback: only offered when no camera is detected.
  const [noCameraDetected, setNoCameraDetected] = useState(false);
  const [phoneQrSvg, setPhoneQrSvg] = useState<string | null>(null);
  const [phoneCameraStatus, setPhoneCameraStatus] = useState<
    "idle" | "waiting" | "connected" | "failed"
  >("idle");
  const phonePcRef = useRef<RTCPeerConnection | null>(null);
  const phonePollRef = useRef<number | null>(null);
  const phoneRelayRef = useRef<number | null>(null);

  const cameraStreamRef = useRef<MediaStream | null>(null);
  const lobbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingMimeTypeRef = useRef<string>("video/webm");
  const recordingStartedAtRef = useRef<number | null>(null);

  // Adaptive format answer states
  const [codeAnswer, setCodeAnswer] = useState("");
  const [simAnswer, setSimAnswer] = useState("");
  const [qaAnswers, setQaAnswers] = useState<Record<string, string>>({});
  const [multiSelections, setMultiSelections] = useState<
    Record<string, string[]>
  >({});
  const [multiRationales, setMultiRationales] = useState<
    Record<string, string>
  >({});

  // Two-phase drift-free countdown state
  const [remainingSeconds, setRemainingSeconds] = useState(120);

  const activeSession: CandidateActiveSessionResponse | null =
    session && (session.status === "reading" || session.status === "answering")
      ? session
      : null;

  const proctoring = useProctoringMonitor({
    sessionId,
    enabled: Boolean(activeSession) && !isSubmitting,
    phase: activeSession?.phase || "reading",
    sampleSlot: activeSession?.active_slot_index || 0,
    initialAlerts: activeSession?.candidate_alerts,
  });

  // Camera stream lifecycle & MediaRecorder helpers
  const stopCameraTracks = useCallback(() => {
    if (phonePollRef.current !== null) {
      window.clearInterval(phonePollRef.current);
      phonePollRef.current = null;
    }
    phonePcRef.current?.close();
    phonePcRef.current = null;
    if (phoneRelayRef.current !== null) {
      window.clearInterval(phoneRelayRef.current);
      phoneRelayRef.current = null;
    }
    const stream = cameraStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      cameraStreamRef.current = null;
    }
    setCameraStream(null);
  }, []);

  const stopCameraAndFullscreen = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors during teardown
      }
    }
    mediaRecorderRef.current = null;
    setIsRecordingVideo(false);
    stopCameraTracks();
    exitBrowserFullscreenSafe();
  }, [stopCameraTracks]);

  const startVideoRecording = useCallback((stream: MediaStream) => {
    if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
      return;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "recording"
    ) {
      return;
    }
    const liveTrack = stream
      .getVideoTracks()
      .find((tr) => tr.readyState === "live");
    if (!liveTrack) return;

    const chosenMime = pickSupportedVideoMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: chosenMime,
        videoBitsPerSecond: 300_000,
        audioBitsPerSecond: 64_000,
      });
    } catch {
      try {
        recorder = new MediaRecorder(stream, {
          videoBitsPerSecond: 300_000,
        });
      } catch {
        return;
      }
    }

    recordingChunksRef.current = [];
    recordingMimeTypeRef.current = recorder.mimeType || chosenMime || "video/webm";
    recordingStartedAtRef.current = Date.now();

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        recordingChunksRef.current.push(ev.data);
      }
    };
    recorder.onstop = () => {
      setIsRecordingVideo(false);
    };

    try {
      recorder.start(2000);
      mediaRecorderRef.current = recorder;
      setIsRecordingVideo(true);
    } catch {
      setIsRecordingVideo(false);
    }
  }, []);

  const stopAndCollectRecording = useCallback(async (): Promise<{
    blob: Blob | null;
    durationSec: number;
    mimeType: string;
  }> => {
    const recorder = mediaRecorderRef.current;
    const mimeType = recordingMimeTypeRef.current || "video/webm";
    const startedAt = recordingStartedAtRef.current;
    const durationSec = startedAt
      ? Math.max(1, Math.round((Date.now() - startedAt) / 1000))
      : 0;

    if (recorder && recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          resolve();
        };
        const timeoutId = window.setTimeout(finish, 3000);
        const prevOnStop = recorder.onstop;
        recorder.onstop = (ev) => {
          if (typeof prevOnStop === "function") {
            try {
              prevOnStop.call(recorder, ev);
            } catch {
              // Ignore
            }
          }
          finish();
        };
        try {
          if (recorder.state === "recording") {
            try {
              recorder.requestData();
            } catch {
              // Ignore if unsupported
            }
          }
          recorder.stop();
        } catch {
          finish();
        }
      });
    }

    mediaRecorderRef.current = null;
    setIsRecordingVideo(false);

    const chunks = recordingChunksRef.current;
    if (!chunks || chunks.length === 0) {
      return { blob: null, durationSec, mimeType };
    }
    const blob = new Blob(chunks, { type: mimeType });
    return {
      blob: blob.size > 0 ? blob : null,
      durationSec,
      mimeType,
    };
  }, []);

  const handleEnableCamera = useCallback(async () => {
    setCameraErrorKey(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setCameraStatus("error");
      setCameraErrorKey("cameraErrUnsupported");
      return;
    }

    setCameraStatus("checking");
    try {
      const videoConstraints = {
        width: { ideal: 640 },
        height: { ideal: 360 },
        frameRate: { ideal: 15, max: 20 },
      };
      let stream: MediaStream;
      try {
        // Camera + microphone, so the recruiter recording has sound.
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: { echoCancellation: true, noiseSuppression: true },
        });
      } catch (micErr) {
        const micErrName =
          micErr instanceof DOMException || micErr instanceof Error
            ? micErr.name
            : "";
        if (micErrName === "NotFoundError" || micErrName === "OverconstrainedError") {
          // No microphone: fall back to camera only. A denied camera
          // permission is rethrown so the existing error + QR logic runs.
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });
        } else {
          // Permission denied could be mic-only; try camera alone, and if
          // that also fails the outer catch reports the camera error.
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });
        }
      }

      // Replace any previous stream cleanly
      if (cameraStreamRef.current && cameraStreamRef.current !== stream) {
        cameraStreamRef.current.getTracks().forEach((tr) => tr.stop());
      }
      cameraStreamRef.current = stream;
      setCameraStream(stream);
      setNoCameraDetected(false);
      setCameraStatus("ready");
      setCameraDisconnected(false);
    } catch (err) {
      setCameraStatus("error");
      const errName =
        err instanceof DOMException || err instanceof Error ? err.name : "";
      if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
        setCameraErrorKey("cameraErrDenied");
      } else if (
        errName === "NotFoundError" ||
        errName === "DevicesNotFoundError"
      ) {
        setCameraErrorKey("cameraErrNotFound");
        setNoCameraDetected(true);
      } else if (
        errName === "NotReadableError" ||
        errName === "TrackStartError"
      ) {
        setCameraErrorKey("cameraErrInUse");
      } else {
        setCameraErrorKey("cameraErrGeneric");
      }
    }
  }, []);

  // Detect whether this computer has any camera at all. The phone QR
  // fallback is offered only when none is detected (not on permission
  // denial or a camera busy in another app).
  useEffect(() => {
    if (session?.status !== "published") return;
    if (!navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        if (cancelled) return;
        const hasCamera = devices.some((d) => d.kind === "videoinput");
        setNoCameraDetected(!hasCamera);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [session?.status]);

  const startPhoneCameraRoom = useCallback(async () => {
    setPhoneCameraStatus("waiting");
    setPhoneQrSvg(null);
    try {
      const room = await createPhoneCameraRoom(sessionId);
      const joinUrl = `${window.location.origin}/phone-camera/${encodeURIComponent(
        sessionId
      )}?room=${encodeURIComponent(room.room_id)}&token=${encodeURIComponent(room.token)}`;
      const qr = qrcode(0, "M");
      qr.addData(joinUrl);
      qr.make();
      setPhoneQrSvg(qr.createSvgTag({ cellSize: 5, margin: 8, scalable: true }));

      phonePcRef.current?.close();
      if (phonePollRef.current !== null) {
        window.clearInterval(phonePollRef.current);
        phonePollRef.current = null;
      }
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: "stun:stun.cloudflare.com:3478" },
          { urls: "stun:stun.l.google.com:19302" },
        ],
      });
      phonePcRef.current = pc;
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });
      pc.ontrack = (event) => {
        const stream = event.streams[0] ?? new MediaStream([event.track]);
        const markReady = () => {
          cameraStreamRef.current = stream;
          setCameraStream(stream);
          setCameraStatus("ready");
          setCameraDisconnected(false);
          setPhoneCameraStatus("connected");
        };
        // ontrack fires before media actually flows; only mark the camera
        // ready once frames arrive (track unmutes).
        if (event.track.kind !== "video") {
          // Audio track: make sure it is part of the recorded stream.
          if (cameraStreamRef.current && !cameraStreamRef.current.getAudioTracks().includes(event.track)) {
            cameraStreamRef.current.addTrack(event.track);
          }
          return;
        }
        if (!event.track.muted) {
          markReady();
        } else {
          event.track.onunmute = markReady;
        }
      };
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void postPhoneCameraSignal(room.room_id, room.token, {
            kind: "ice",
            role: "desktop",
            candidate: event.candidate.toJSON(),
          }).catch(() => undefined);
        }
      };
      // Frame-relay fallback: if WebRTC cannot connect (Wi-Fi client
      // isolation, VPN, blocked UDP), the phone posts JPEG frames through
      // the backend and we turn them into a canvas stream here.
      let relayStarted = false;
      const startRelay = () => {
        if (relayStarted || cameraStreamRef.current) return;
        relayStarted = true;
        void postPhoneCameraSignal(room.room_id, room.token, {
          kind: "mode",
          mode: "relay",
        }).catch(() => undefined);
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 360;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          setPhoneCameraStatus("failed");
          return;
        }
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const canvasStream = canvas.captureStream(10);
        // Mix relayed phone-mic PCM into the recording stream (not speakers).
        let stream: MediaStream = canvasStream;
        let audioCtx: AudioContext | null = null;
        let audioDest: MediaStreamAudioDestinationNode | null = null;
        let nextAudioAt = 0;
        let audioSeq = 0;
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext })
              .webkitAudioContext;
          audioCtx = new AudioCtx();
          void audioCtx.resume().catch(() => undefined);
          audioDest = audioCtx.createMediaStreamDestination();
          stream = new MediaStream([
            ...canvasStream.getVideoTracks(),
            ...audioDest.stream.getAudioTracks(),
          ]);
        } catch {
          audioCtx = null;
        }
        const pullAudio = async () => {
          if (!audioCtx || !audioDest) return;
          try {
            const chunk = await getPhoneCameraAudio(
              room.room_id,
              room.token,
              audioSeq
            );
            if (!chunk) return;
            audioSeq = chunk.seq;
            const pcm = new Int16Array(chunk.pcm);
            if (pcm.length === 0) return;
            const buffer = audioCtx.createBuffer(1, pcm.length, 16000);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
            const source = audioCtx.createBufferSource();
            source.buffer = buffer;
            source.connect(audioDest);
            const startAt = Math.max(audioCtx.currentTime + 0.05, nextAudioAt);
            source.start(startAt);
            nextAudioAt = startAt + buffer.duration;
          } catch {
            // Keep polling; audio is best-effort.
          }
        };
        window.setInterval(() => void pullAudio(), 500);
        let ready = false;
        let lastFrameAt = -1;
        let lastFreshAt = Date.now();
        let staleReported = false;
        const pullFrame = async () => {
          try {
            const frame = await getPhoneCameraFrame(room.room_id, room.token);
            if (frame && (frame.frameAt === 0 || frame.frameAt !== lastFrameAt)) {
              lastFrameAt = frame.frameAt;
              lastFreshAt = Date.now();
              const bitmap = await createImageBitmap(frame.blob);
              ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
              bitmap.close();
              if (!ready) {
                ready = true;
                cameraStreamRef.current = stream;
                setCameraStream(stream);
                setCameraStatus("ready");
                setPhoneCameraStatus("connected");
              }
              if (staleReported) {
                staleReported = false;
                setCameraDisconnected(false);
              }
            }
            // Watchdog: phone closed/locked/tab switched stops the frames.
            // Surface it like a camera disconnect so it reaches the
            // recruiter's integrity report, instead of a frozen preview.
            if (
              ready &&
              !staleReported &&
              Date.now() - lastFreshAt > 5000
            ) {
              staleReported = true;
              setCameraDisconnected(true);
              proctoring.reportCameraDisconnected(
                "Phone camera stopped sending frames (phone closed, locked, or tab switched)"
              );
            }
          } catch {
            // Keep polling for the next frame.
          }
        };
        phoneRelayRef.current = window.setInterval(
          () => void pullFrame(),
          200
        );
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") {
          startRelay();
        }
      };
      // WebRTC gets 12 seconds after the phone answers; then relay.
      window.setTimeout(() => {
        if (!cameraStreamRef.current) startRelay();
      }, 30000);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await postPhoneCameraSignal(room.room_id, room.token, {
        kind: "offer",
        sdp: { type: offer.type, sdp: offer.sdp },
      });

      let answered = false;
      let appliedIce = 0;
      const poll = async () => {
        try {
          const state = await getPhoneCameraState(room.room_id, room.token);
          if (!answered && state.answer) {
            await pc.setRemoteDescription(state.answer);
            answered = true;
            window.setTimeout(() => {
              if (!cameraStreamRef.current) startRelay();
            }, 12000);
          }
          if (answered) {
            for (const candidate of state.ice_phone.slice(appliedIce)) {
              await pc.addIceCandidate(candidate).catch(() => undefined);
            }
            appliedIce = state.ice_phone.length;
          }
        } catch {
          // Keep polling; the room token stays valid for an hour.
        }
      };
      phonePollRef.current = window.setInterval(() => void poll(), 1500);
    } catch {
      setPhoneCameraStatus("failed");
    }
  }, [sessionId, proctoring]);

  // Auto-open the QR room as soon as we know there is no local camera.
  useEffect(() => {
    if (
      session?.status === "published" &&
      noCameraDetected &&
      cameraStatus !== "ready" &&
      phoneCameraStatus === "idle"
    ) {
      void startPhoneCameraRoom();
    }
  }, [
    session?.status,
    noCameraDetected,
    cameraStatus,
    phoneCameraStatus,
    startPhoneCameraRoom,
  ]);

  const handleCameraTrackDisconnected = useCallback(
    (reason: string) => {
      if (hasSubmittedRef.current) return;
      setCameraDisconnected(true);
      proctoring.reportCameraDisconnected(reason);
    },
    [proctoring]
  );

  const handleCameraTrackRestored = useCallback(() => {
    setCameraDisconnected(false);
  }, []);

  // Attach lobby camera stream to mirrored preview <video> element
  useEffect(() => {
    if (session?.status !== "published") return;
    const el = lobbyVideoRef.current;
    if (!el) return;
    el.srcObject = cameraStream;
    if (cameraStream) {
      el.play().catch(() => {
        // Ignore autoplay promise rejection
      });
    }
    return () => {
      if (el.srcObject === cameraStream) {
        el.srcObject = null;
      }
    };
  }, [cameraStream, session?.status]);

  // Start continuous MediaRecorder as soon as candidate enters active assessment
  useEffect(() => {
    if (!activeSession || isSubmitting || hasSubmittedRef.current) return;
    const stream = cameraStreamRef.current;
    if (stream && !mediaRecorderRef.current) {
      startVideoRecording(stream);
    }
  }, [activeSession, cameraStream, isSubmitting, startVideoRecording]);

  // Auto-release camera tracks and exit fullscreen when receipt screen renders
  useEffect(() => {
    if (session?.status === "completed") {
      stopCameraAndFullscreen();
    }
  }, [session?.status, stopCameraAndFullscreen]);

  // Cleanup camera tracks, recorder, and fullscreen on unmount
  useEffect(() => {
    return () => {
      stopCameraAndFullscreen();
    };
  }, [stopCameraAndFullscreen]);

  // Close candidate alert popover on outside click
  useEffect(() => {
    if (!showAlertDrawer) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        alertDrawerRef.current &&
        !alertDrawerRef.current.contains(e.target as Node)
      ) {
        setShowAlertDrawer(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [showAlertDrawer]);

  // Drift-free Date.now() timer refs & single-flight locks
  const deadlineMsRef = useRef<number | null>(null);
  const answeringStartMsRef = useRef<number>(Date.now());
  const transitioningToAnswerRef = useRef<boolean>(false);
  const hasSubmittedRef = useRef<boolean>(false);

  // Latest answer refs for single-flight auto-submit at 00:00
  const codeAnswerRef = useRef(codeAnswer);
  const simAnswerRef = useRef(simAnswer);
  const qaAnswersRef = useRef(qaAnswers);
  const multiSelectionsRef = useRef(multiSelections);
  const multiRationalesRef = useRef(multiRationales);
  const languageRef = useRef(language);

  useEffect(() => {
    codeAnswerRef.current = codeAnswer;
  }, [codeAnswer]);
  useEffect(() => {
    simAnswerRef.current = simAnswer;
  }, [simAnswer]);
  useEffect(() => {
    qaAnswersRef.current = qaAnswers;
  }, [qaAnswers]);
  useEffect(() => {
    multiSelectionsRef.current = multiSelections;
  }, [multiSelections]);
  useEffect(() => {
    multiRationalesRef.current = multiRationales;
  }, [multiRationales]);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  // Initial load of sanitized candidate session
  useEffect(() => {
    let mounted = true;
    setIsLoading(true);
    setLoadError(null);
    fetchCandidateSession(sessionId)
      .then((data) => {
        if (!mounted) return;
        setSession(data);
      })
      .catch((err) => {
        if (!mounted) return;
        setLoadError(err instanceof Error ? err.message : t("errNetwork"));
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [sessionId, t]);

  // Sync starter code & clear draft state when sample changes or language toggles
  const activeSampleId = activeSession?.work_sample.sample_id || null;
  const prevSampleIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeSession) return;
    const sample = activeSession.work_sample;
    const zhStarter = sample.zh.starter_code || "";
    const enStarter = sample.en.starter_code || "";
    const targetStarter = language === "en" ? enStarter : zhStarter;

    if (prevSampleIdRef.current !== sample.sample_id) {
      prevSampleIdRef.current = sample.sample_id;
      setCodeAnswer(targetStarter);
      setSimAnswer("");
      setQaAnswers({});
      setMultiSelections({});
      setMultiRationales({});
      proctoring.resetInputBaseline();
      proctoring.resetInputBaseline("code_editor", targetStarter);
      return;
    }

    // Same sample, language toggled: switch starter_code only if untouched
    if (sample.task_format === "code_edit") {
      setCodeAnswer((prev) => {
        const trimmed = prev.trim();
        if (
          trimmed === "" ||
          trimmed === zhStarter.trim() ||
          trimmed === enStarter.trim()
        ) {
          proctoring.resetInputBaseline("code_editor", targetStarter);
          return targetStarter;
        }
        return prev;
      });
    }
  }, [activeSampleId, activeSession, language, proctoring]);

  // Sync Date.now() deadline from server phase_remaining_sec whenever phase or sample updates
  useEffect(() => {
    if (!activeSession) {
      deadlineMsRef.current = null;
      return;
    }

    const now = Date.now();
    deadlineMsRef.current = now + activeSession.phase_remaining_sec * 1000;
    setRemainingSeconds(activeSession.phase_remaining_sec);

    if (activeSession.phase === "answering") {
      transitioningToAnswerRef.current = false;
      const limitSec = activeSession.answer_limit_sec || 300;
      const alreadySpent = Math.max(
        0,
        limitSec - activeSession.phase_remaining_sec
      );
      answeringStartMsRef.current = now - alreadySpent * 1000;
    }
  }, [
    activeSession?.status,
    activeSession?.phase,
    activeSession?.active_slot_index,
    activeSession?.phase_started_at,
    activeSession?.phase_remaining_sec,
    activeSession?.answer_limit_sec,
  ]);

  const handleStartAnsweringPhase = useCallback(
    async (triggeredByReadingExpiry = false) => {
      if (
        !activeSession ||
        activeSession.phase !== "reading" ||
        transitioningToAnswerRef.current
      ) {
        return;
      }
      transitioningToAnswerRef.current = true;
      setActionError(null);
      setIsStartingAnswer(true);

      try {
        const updated = await startCandidateAnswering(sessionId);
        setSession(updated);
        if (triggeredByReadingExpiry) {
          setPhaseBannerKey("autoTransitionNotice");
          window.setTimeout(() => setPhaseBannerKey(null), 5000);
        }
      } catch (err) {
        transitioningToAnswerRef.current = false;
        setActionError(err instanceof Error ? err.message : t("errNetwork"));
      } finally {
        setIsStartingAnswer(false);
      }
    },
    [activeSession, sessionId, t]
  );

  const executeFinalSubmit = useCallback(
    async (triggeredByTimer: boolean) => {
      if (!activeSession || hasSubmittedRef.current) return;
      hasSubmittedRef.current = true;
      setActionError(null);
      setIsSubmitting(true);
      if (triggeredByTimer) {
        setAutoSubmitted(true);
      }

      const fmt = activeSession.work_sample.task_format;
      const limitSec = activeSession.answer_limit_sec || 300;
      const elapsedSec = Math.min(
        limitSec,
        Math.max(1, Math.round((Date.now() - answeringStartMsRef.current) / 1000))
      );

      let structuredPayload: Record<string, unknown> | undefined;
      let rawAnswer = "";

      if (fmt === "multi_select") {
        structuredPayload = {
          selections: multiSelectionsRef.current,
          rationales: multiRationalesRef.current,
        };
      } else if (fmt === "structured_qa") {
        structuredPayload = {
          answers: qaAnswersRef.current,
        };
      } else if (fmt === "job_simulation") {
        rawAnswer = simAnswerRef.current;
        structuredPayload = { response: rawAnswer };
      } else {
        rawAnswer = codeAnswerRef.current;
        structuredPayload = { code: rawAnswer };
      }

      try {
        // 1. Stop MediaRecorder cleanly (with 3-second safety timeout) & upload video
        const { blob, durationSec, mimeType } = await stopAndCollectRecording();
        if (blob && blob.size > 0) {
          try {
            await uploadCandidateRecording(sessionId, {
              file: blob,
              durationSec,
              mimeType,
              lang: languageRef.current,
            });
          } catch (uploadErr) {
            // Gracefully log upload failure so candidate's written answers are never lost
            console.warn(
              "[ZhiZhen] Candidate camera recording upload failed; continuing answer submission:",
              uploadErr
            );
          }
        }

        // 2. Submit candidate answers reliably
        await submitCandidateAssessment(sessionId, {
          task_format: fmt,
          candidate_answer: rawAnswer,
          structured_answer: structuredPayload,
          elapsed_sec: elapsedSec,
          lang: languageRef.current,
          telemetry: {
            tab_switch_count: proctoring.localTabSwitchCount,
            paste_count: proctoring.localPasteAttemptCount,
            pasted_char_total: 0,
          },
        });

        // 3. Transition to locked receipt, stop webcam tracks & exit fullscreen
        stopCameraAndFullscreen();
        setSession({
          session_id: sessionId,
          status: "completed",
          target_role: activeSession.target_role,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : t("errNetwork");
        if (
          msg.includes("409") ||
          msg.includes("已提交") ||
          msg.toLowerCase().includes("already been submitted")
        ) {
          stopCameraAndFullscreen();
          setSession({
            session_id: sessionId,
            status: "completed",
            target_role: activeSession.target_role,
          });
          return;
        }
        hasSubmittedRef.current = false;
        setAutoSubmitted(false);
        setActionError(msg);
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      activeSession,
      proctoring.localPasteAttemptCount,
      proctoring.localTabSwitchCount,
      sessionId,
      stopAndCollectRecording,
      stopCameraAndFullscreen,
      t,
    ]
  );

  // Drift-free Date.now() tick across BOTH reading (120s) and answering (300s) phases
  useEffect(() => {
    if (!activeSession) return;

    const tick = () => {
      if (deadlineMsRef.current === null || hasSubmittedRef.current) return;
      const msLeft = deadlineMsRef.current - Date.now();
      const secsLeft = Math.max(0, Math.ceil(msLeft / 1000));
      setRemainingSeconds(secsLeft);

      if (msLeft <= 0) {
        if (
          activeSession.phase === "reading" &&
          !transitioningToAnswerRef.current
        ) {
          void handleStartAnsweringPhase(true);
        } else if (
          activeSession.phase === "answering" &&
          !hasSubmittedRef.current
        ) {
          void executeFinalSubmit(true);
        }
      }
    };

    tick();
    const timerId = window.setInterval(tick, 200);
    return () => window.clearInterval(timerId);
  }, [
    activeSession,
    activeSession?.phase,
    executeFinalSubmit,
    handleStartAnsweringPhase,
  ]);

  // Reload protection throughout BOTH reading and answering phases
  useEffect(() => {
    if (!activeSession) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasSubmittedRef.current) {
        e.preventDefault();
        e.returnValue = t("candidateLeaveWarning");
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [activeSession, t]);

  const handleBeginFromLobby = async () => {
    if (cameraStatus !== "ready" || !cameraStreamRef.current) return;
    // Invoke fullscreen synchronously as a direct user gesture before awaiting /begin
    requestBrowserFullscreenSync();
    setActionError(null);
    setIsBeginning(true);
    try {
      const started = await beginCandidateAssessment(sessionId);
      setSession(started);
      if (cameraStreamRef.current) {
        startVideoRecording(cameraStreamRef.current);
      }
    } catch (err) {
      exitBrowserFullscreenSafe();
      setActionError(err instanceof Error ? err.message : t("errNetwork"));
    } finally {
      setIsBeginning(false);
    }
  };

  const handleConfirmNextSample = async () => {
    if (!activeSession) return;
    setActionError(null);
    setIsSwitchingSample(true);
    try {
      transitioningToAnswerRef.current = false;
      const next = await nextCandidateSample(sessionId);
      setSession(next);
      setShowSwitchConfirm(false);
      setPhaseBannerKey(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("errNetwork"));
      setShowSwitchConfirm(false);
    } finally {
      setIsSwitchingSample(false);
    }
  };

  const handleToggleOption = (
    questionId: string,
    optionId: string,
    mode: "single" | "multiple"
  ) => {
    if (!activeSession || activeSession.phase !== "answering") return;
    setMultiSelections((prev) => {
      const current = prev[questionId] || [];
      if (mode === "single") {
        return { ...prev, [questionId]: [optionId] };
      }
      const exists = current.includes(optionId);
      const next = exists
        ? current.filter((id) => id !== optionId)
        : [...current, optionId];
      return { ...prev, [questionId]: next };
    });
  };

  const handleCodeKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next =
        codeAnswer.substring(0, start) + "  " + codeAnswer.substring(end);
      setCodeAnswer(next);
      proctoring.resetInputBaseline("code_editor", next);
      window.requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  const promptContent = useMemo(() => {
    if (!activeSession) return null;
    return language === "en"
      ? activeSession.work_sample.en
      : activeSession.work_sample.zh;
  }, [activeSession, language]);

  // ==========================================================================
  // Loading & Error States
  // ==========================================================================
  if (isLoading) {
    return (
      <div className="zp-candidate candidate-assessment-shell">
        <PrintBlockedAssessmentNotice />
        <div className="candidate-screen-content flex min-h-screen flex-col bg-[#F4F6F9] dark:bg-[#0F141A]">
          <PortalHeader portal="candidate" />
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-[#6B7280] dark:text-[#9AA5B1]">
            <Loader2 className="h-6 w-6 animate-spin text-[#426EFF]" />
            <span>{t("candidateLoading")}</span>
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !session) {
    return (
      <div className="zp-candidate candidate-assessment-shell">
        <PrintBlockedAssessmentNotice />
        <div className="candidate-screen-content flex min-h-screen flex-col bg-[#F4F6F9] dark:bg-[#0F141A]">
          <PortalHeader portal="candidate" />
          <div className="zp-candidate-receipt-main p-4">
            <div className="w-full max-w-md rounded-lg border border-[#E5E7EB] bg-white p-6 text-center dark:border-[#2A333E] dark:bg-[#1A2027]">
              <AlertCircle className="mx-auto h-8 w-8 text-amber-500" />
              <h1 className="mt-3 text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                {t("candidateNotAvailableTitle")}
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-[#6B7280] dark:text-[#9AA5B1]">
                {localizeError(loadError || "", t)}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // Locked Receipt (status === "completed")
  // ==========================================================================
  if (session.status === "completed") {
    return (
      <div className="zp-candidate candidate-assessment-shell">
        <PrintBlockedAssessmentNotice />
        <div className="candidate-screen-content flex min-h-screen flex-col bg-[#F6F8FB] dark:bg-[#0B0F17]">
          <PortalHeader portal="candidate" />
          <main className="flex flex-1 items-center justify-center p-5">
            <div className="zp-candidate-receipt w-full max-w-lg rounded-xl border border-slate-200/90 bg-white p-9 text-center shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-[#263145] dark:bg-[#131924]">
              <div className="mb-4 flex justify-center">
                <CheckCircle2
                  style={{ width: 36, height: 36 }}
                  strokeWidth={1.75}
                />
              </div>

              <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                {t("receiptTitle")}
              </h1>

              <p className="mt-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
                {t("receiptBody")}
              </p>
            </div>
          </main>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // Pre-Start Lobby (status === "published" — ZERO task content exposed)
  // ==========================================================================
  if (session.status === "published") {
    const lobbyTotalSamples = Math.max(1, Math.min(3, session.total_samples || 3));
    const lobbySwitches = Math.max(0, lobbyTotalSamples - 1);
    return (
      <div className="zp-candidate candidate-assessment-shell">
        <PrintBlockedAssessmentNotice />
        <div className="candidate-screen-content zp-welcome-screen flex min-h-screen flex-col bg-[#F4F6F9] dark:bg-[#0F141A]">
          <PortalHeader portal="candidate" />
          <main className="zp-welcome-layout">
            <div className="zp-welcome-introduction">
              <section className="zp-welcome-card zp-welcome-greeting">
                <h1>{t("welcomePersonalGreeting", { name: session.candidate_name })}</h1>
                <p>{t("welcomeApplicationThanks", { role: session.target_role })}</p>
                <p>{t("welcomeShowSkills")}</p>
              </section>

              <section className="zp-welcome-card zp-welcome-video-card" data-testid="lobby-guide-video">
                <div className="zp-welcome-video-header">
                  <div className="flex items-center gap-2">
                    <Video className="h-4 w-4 shrink-0 text-[#426EFF] dark:text-[#60A5FA]" />
                    <h2>{t("welcomeVideoTitle")}</h2>
                  </div>
                  <span className="zp-welcome-video-badge">{t("welcomeVideoBadge")}</span>
                </div>
                <div className="zp-welcome-video-frame">
                  <video
                    ref={guide}
                    onPlay={() => setGuidePlaying(true)}
                    onPause={() => setGuidePlaying(false)}
                    onLoadStart={() => setGuidePlaying(false)}
                    key={language}
                    src={
                      language === "zh"
                        ? "/videos/assessment-guide-zh.mp4"
                        : "/videos/assessment-guide-en.mp4"
                    }
                    controls
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-contain"
                  />
                {!guidePlaying && (
                  <button type="button" className="zp-play" aria-label={t("playGuide")}
                    onClick={() => void guide.current?.play().catch(() => setGuidePlaying(false))}>
                    <Play />
                  </button>
                )}
                </div>
              </section>

              <section className="zp-welcome-card zp-welcome-static">
                <div className="zp-welcome-identity flex w-full items-center justify-between gap-4">
                  <ZhiZhenLogo variant="mark" size="md" />
                <div className="min-w-0 flex-1">
                    <p className="zp-welcome-name"><bdi>{session.candidate_name}</bdi></p>
                    <p className="zp-welcome-role"><bdi>{session.target_role}</bdi></p>
                  </div>
                  <p className="zp-welcome-luck shrink-0">{t("welcomeGoodLuck")}</p>
                </div>
              </section>
            </div>
            <div className="zp-welcome-preparation">
              <h2 className="zp-welcome-rules-heading">{t("welcomeBeforeStart")}</h2>
              <ol className="zp-welcome-rules">
                <li className="zp-welcome-card">
                  <span className="zp-welcome-rule-number" aria-hidden="true">1</span>
                  <div>
                    <h3>{t(lobbyTotalSamples === 1 ? "welcomeSingle" : "welcomeTimedTitle", { total: lobbyTotalSamples })}</h3>
                  <p>{t("welcomeTiming")}</p>
                  <details>
                    <summary>{t("welcomeDetails")}</summary>
                    {lobbyTotalSamples > 1 && <p>{t("lobbyRule1Desc", { total: lobbyTotalSamples, switches: lobbySwitches })}</p>}
                    <p>{t("lobbyRule3Desc")}</p>
                  </details>
                  </div>
                </li>
                <li className="zp-welcome-card">
                  <span className="zp-welcome-rule-number" aria-hidden="true">2</span>
                  <div>
                    <h3>{t("welcomeCameraTitle")}</h3>
                    <p>{t("welcomeRecording")}</p>
                  <details>
                    <summary>{t("monitoringDetails")}</summary>
                    <p>{t("lobbyRule5Desc")}</p>
                    <p>{t("welcomeFairness")}</p>
                    <p>{t("lobbyRule4Desc")}</p>
                  </details>
                  </div>
                </li>
                <li className="zp-welcome-card">
                  <span className="zp-welcome-rule-number" aria-hidden="true">3</span>
                  <div><h3>{t("welcomeOneGoTitle")}</h3><p>{t("welcomeOneGoDesc")}</p></div>
                </li>
              </ol>

              {/* Required Pre-Start Camera Readiness Check Card */}
              <div
                data-testid="lobby-camera-check"
                className="zp-welcome-card zp-welcome-camera"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Camera className="h-4 w-4 shrink-0 text-[#426EFF] dark:text-[#60A5FA]" />
                      <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                        {t("lobbyCameraTitle")}
                      </h2>
                      {cameraStatus === "ready" && (
                        <span
                          data-testid="camera-ready-badge"
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{t("cameraReadyBadge")}</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                      {t("lobbyCameraDesc")}
                    </p>

                    {cameraStatus === "error" && cameraErrorKey && (
                      <div
                        role="alert"
                        data-testid="camera-error-alert"
                        className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13.5px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                      >
                        <VideoOff className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{t(cameraErrorKey)}</span>
                      </div>
                    )}

                    {cameraStatus !== "ready" && (
                      <div className="mt-3.5">
                        <button
                          type="button"
                          onClick={() => void handleEnableCamera()}
                          disabled={cameraStatus === "checking"}
                          data-testid="enable-camera-btn"
                          className="zp-secondary"
                        >
                          {cameraStatus === "checking" ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Camera className="h-4 w-4 text-[#426EFF] dark:text-[#60A5FA]" />
                          )}
                          <span>
                            {t(
                              cameraStatus === "checking"
                                ? "enablingCameraBtn"
                                : cameraStatus === "error"
                                ? "retryCameraBtn"
                                : "enableCameraBtn"
                            )}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Phone-as-camera QR fallback: only when no camera detected */}
                  {noCameraDetected && cameraStatus !== "ready" && (
                    <div
                      data-testid="phone-camera-qr"
                      className="mt-4 flex flex-col items-start gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#263145] dark:bg-[#0F141A] sm:flex-row"
                    >
                      {phoneQrSvg ? (
                        <div
                          aria-label={t("phoneCameraTitle")}
                          className="h-44 w-44 shrink-0 rounded-md bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
                          dangerouslySetInnerHTML={{ __html: phoneQrSvg }}
                        />
                      ) : (
                        <div className="flex h-44 w-44 shrink-0 items-center justify-center rounded-md bg-white">
                          <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                          {t("phoneCameraTitle")}
                        </h3>
                        <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                          {t("phoneCameraDesc")}
                        </p>
                        {phoneCameraStatus === "waiting" && (
                          <p className="mt-3 inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>{t("phoneCameraWaiting")}</span>
                          </p>
                        )}
                        {phoneCameraStatus === "failed" && (
                          <div className="mt-3">
                            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                              {t("phoneCameraFailed")}
                            </p>
                            <button
                              type="button"
                              onClick={() => void startPhoneCameraRoom()}
                              className="zp-secondary mt-2"
                            >
                              <span>{t("phoneCameraRetryBtn")}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Compact Live Mirrored Lobby Preview */}
                  {cameraStatus === "ready" && cameraStream && (
                    <div className="relative h-24 w-40 shrink-0 overflow-hidden rounded-lg border border-emerald-400/70 bg-slate-950 shadow-sm">
                      <video
                        ref={lobbyVideoRef}
                        autoPlay
                        playsInline
                        muted
                        style={{ transform: "scaleX(-1)" }}
                        className="h-full w-full object-cover"
                      />
                      <span className="pointer-events-none absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        <span>{t("cameraReadyBadge")}</span>
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {actionError && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{localizeError(actionError, t)}</span>
                </div>
              )}
              <div className="zp-welcome-footer">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {cameraStatus === "ready"
                    ? t("cameraReadyBadge")
                    : t("cameraNotReadyHint")}
                </p>
                <button
                  type="button"
                  onClick={() => void handleBeginFromLobby()}
                  disabled={isBeginning || cameraStatus !== "ready" || cameraDisconnected}
                  data-testid="begin-assessment-btn"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#426EFF] px-7 text-[15px] font-medium text-white shadow-sm transition-colors hover:bg-[#3158D9] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
                >
                  {isBeginning ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowRight className="h-4 w-4" />
                  )}
                  <span>
                    {t(
                      isBeginning
                        ? "beginningAssessmentBtn"
                        : "beginAssessmentBtn"
                    )}
                  </span>
                </button>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // Active Assessment (status === "reading" | "answering")
  // ==========================================================================
  if (!activeSession || !promptContent) return null;

  const isReading = activeSession.phase === "reading";
  const currentSampleNum = activeSession.active_slot_index + 1;
  const totalSamples = Math.max(
    1,
    Math.min(3, activeSession.total_samples || 3)
  );
  const taskFormat = activeSession.work_sample.task_format;
  const alertCount = proctoring.alerts.length;
  const latestBannerAlert = proctoring.latestAlert;
  const bannerIsSevere = latestBannerAlert
    ? isHighSeverityCandidateEvent(latestBannerAlert.event_type)
    : proctoring.activeWarningKey === "warnScreenshotAttempt" ||
      proctoring.activeWarningKey === "warnPasteBlocked";
  const totalPhaseLimit = isReading
    ? activeSession.reading_limit_sec || 120
    : activeSession.answer_limit_sec || 300;
  const progressPct = Math.max(
    0,
    Math.min(100, (remainingSeconds / totalPhaseLimit) * 100)
  );

  // Urgency styling per Section 6.2:
  // Amber under 00:30 (reading) or 01:00 (answering); Red under 00:30 (answering)
  const isRedUrgency = !isReading && remainingSeconds <= 30;
  const isAmberUrgency = isReading
    ? remainingSeconds <= 30
    : remainingSeconds <= 60 && remainingSeconds > 30;

  const timerBoxClass = isRedUrgency
    ? "border-red-400 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-950/70 dark:text-red-200"
    : isAmberUrgency
    ? "border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
    : "zp-timer-default";

  const progressBarClass = isRedUrgency
    ? "bg-red-600"
    : isAmberUrgency
    ? "bg-amber-500"
    : "bg-[#426EFF]";

  const questions = promptContent.questions || [];
  const isShielded = proctoring.isPrivacyShieldActive;
  const shieldedWorkspaceStyle: React.CSSProperties | undefined = isShielded
    ? {
        filter: "blur(18px)",
        opacity: 0.08,
        pointerEvents: "none",
        userSelect: "none",
      }
    : undefined;

  // The choice page keeps the same actions in its help panel; no timer or proctoring behavior changes.
  const assessmentControls = (
      <header className="zp-active-assessment-header sticky top-0 z-30 w-full border-b border-[#E5E7EB] bg-white dark:border-[#2A333E] dark:bg-[#1A2027]">
        <div className="zp-active-toolbar w-full px-3 sm:px-5">
          {/* Left: Integrity Alerts Pill & Drawer ONLY */}
          <div className="flex min-w-0 items-center justify-self-start">
            <div ref={alertDrawerRef} className="relative">
              <button
                type="button"
                onClick={() => setShowAlertDrawer((prev) => !prev)}
                aria-expanded={showAlertDrawer}
                data-testid="candidate-integrity-pill"
                className={`inline-flex h-9 items-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold transition-colors ${
                  alertCount === 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/80 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : alertCount >= 2 || bannerIsSevere
                    ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
                    : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                }`}
              >
                {alertCount === 0 ? (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {alertCount === 0
                    ? t("monitorCleanPill")
                    : t("monitorAlertPill", { count: alertCount })}
                </span>
                <span className="sm:hidden font-mono">{alertCount}</span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
              </button>

              {showAlertDrawer && (
                <div
                  role="dialog"
                  aria-label={t("alertDrawerTitle")}
                  data-testid="candidate-alert-drawer"
                  className="absolute left-0 top-11 z-50 w-80 max-w-[90vw] rounded-lg border border-[#E5E7EB] bg-white shadow-xl dark:border-[#2A333E] dark:bg-[#1A2027]"
                >
                  <div className="flex items-center justify-between border-b border-[#E5E7EB] px-3.5 py-2.5 dark:border-[#2A333E]">
                    <span className="text-xs font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                      {t("alertDrawerTitle")} ({alertCount})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAlertDrawer(false)}
                      aria-label={t("closeBtn")}
                      className="rounded p-0.5 text-[#9CA3AF] hover:bg-[#F4F6F9] dark:hover:bg-[#1A2027]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {alertCount === 0 ? (
                    <div className="px-3.5 py-4 text-center text-xs text-[#6B7280] dark:text-[#9AA5B1]">
                      {t("alertDrawerEmpty")}
                    </div>
                  ) : (
                    <ul className="max-h-64 divide-y divide-[#E5E7EB] overflow-y-auto text-xs dark:divide-[#2A333E]">
                      {[...proctoring.alerts].reverse().map((al, idx) => {
                        const isReadEv = al.phase === "reading";
                        const timeLabel = new Date(
                          al.timestamp_ms
                        ).toLocaleTimeString(locale, {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        });
                        return (
                          <li
                            key={`${al.timestamp_ms}-${idx}`}
                            className="space-y-1 px-3.5 py-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${
                                  isReadEv
                                    ? "bg-[#EFF3FF] text-[#426EFF] dark:bg-[#1A2027] dark:text-[#426EFF]"
                                    : "bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200"
                                }`}
                              >
                                {t(
                                  isReadEv
                                    ? "alertPhaseReadingShort"
                                    : "alertPhaseAnsweringShort"
                                )}
                              </span>
                              <span className="font-mono text-xs text-[#9CA3AF]">
                                {timeLabel}
                              </span>
                            </div>
                            <p
                              className={`font-medium ${
                                isHighSeverityCandidateEvent(al.event_type)
                                  ? "text-red-700 dark:text-red-300"
                                  : "text-[#1F2937] dark:text-[#F3F4F6]"
                              }`}
                            >
                              {formatCandidateAlertEntry(al, t)}
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  <div className="border-t border-[#E5E7EB] bg-[#F8F9FB] px-3.5 py-2 text-xs text-[#9CA3AF] dark:border-[#2A333E] dark:bg-[#0F141A]">
                    {t("alertDrawerFooter")}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Center: High-Visibility Two-Phase Timer Block */}
          <div
            className={`zp-phase-timer flex shrink-0 items-center justify-self-center gap-2.5 rounded-[6px] border px-3.5 py-1.5 transition-colors ${timerBoxClass}`}
            role="timer"
            aria-live="off"
          >
            <span className="text-xs font-bold ">
              {t(isReading ? "phaseBadgeReading" : "phaseBadgeAnswering")}
            </span>
            <span className="font-mono text-xl font-bold leading-none tabular-nums sm:text-2xl">
              {formatCountdown(remainingSeconds)}
            </span>
          </div>

          {/* Right: Switch/Start/Submit Action Buttons + Bilingual Switcher + Theme Toggle */}
          <div className="flex shrink-0 items-center justify-self-end gap-1.5 sm:gap-2">

            {totalSamples > 1 && activeSession.switches_remaining > 0 && (
              <button
                type="button"
                disabled={isStartingAnswer || isSubmitting || isSwitchingSample}
                onClick={() => setShowSwitchConfirm(true)}
                className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#475569] transition-colors hover:bg-[#F6F8FC] hover:text-[#0F172A] disabled:opacity-50 dark:border-[#263348] dark:bg-[#111827] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
              >
                <SkipForward className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  {t(
                    isReading
                      ? "nextSampleReadingBtn"
                      : "skipSampleAnsweringBtn",
                    { left: activeSession.switches_remaining }
                  )}
                </span>
              </button>
            )}

            {isReading ? (
              <button
                type="button"
                disabled={isStartingAnswer || isSwitchingSample}
                onClick={() => void handleStartAnsweringPhase(false)}
                className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#426EFF] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#254DE0] disabled:opacity-60"
              >
                {isStartingAnswer ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>
                  {t(isStartingAnswer ? "starting5MinBtn" : "start5MinBtn")}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isSubmitting || isSwitchingSample}
                onClick={() => void executeFinalSubmit(false)}
                className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#426EFF] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#254DE0] disabled:opacity-60"
              >
                {isSubmitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>
                  {t(
                    isSubmitting
                      ? "submittingAssessmentBtn"
                      : "submitAssessmentBtn"
                  )}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Full-Width Header Bottom Countdown Progress Bar */}
        <div className="h-[3px] w-full bg-[#E5E7EB] dark:bg-[#2A333E]">
          <div
            className={`h-full transition-colors duration-200 ${progressBarClass}`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </header>
  );

  return (
    <div className={`zp-candidate candidate-assessment-shell ${taskFormat === "multi_select" ? "zp-choice-assessment" : ""}`}>
      <PrintBlockedAssessmentNotice />
      <div className="candidate-screen-content flex min-h-screen flex-col bg-[#F4F6F9] dark:bg-[#0F141A]">
        {/* 64px Sticky Active Assessment Header with Prominent Center Timer */}
      {taskFormat !== "multi_select" && <PortalHeader portal="candidate" />}
      {taskFormat === "multi_select" ? (
        <header className="zp-choice-topbar">
          <div className="zp-choice-topbar-inner">
            <ZhiZhenLogo variant="horizontal" size="md" />
            <div className={`zp-choice-timer ${timerBoxClass}`} role="timer" aria-live="off">
              <span>{t(isReading ? "phaseBadgeReading" : "phaseBadgeAnswering")}</span>
              <strong>{formatCountdown(remainingSeconds)}</strong>
            </div>
            <button type="button" className="zp-primary zp-choice-next"
              disabled={isStartingAnswer || isSubmitting || isSwitchingSample}
              title={t(isReading ? "start5MinBtn" : "submitAssessmentBtn")}
              onClick={() => void (isReading ? handleStartAnsweringPhase(false) : executeFinalSubmit(false))}>
              {isStartingAnswer || isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>{t(isSubmitting ? "submittingAssessmentBtn" : isStartingAnswer ? "starting5MinBtn" : "choiceNext")}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {/* Full-Width Header Bottom Countdown Progress Bar (2m Reading & 5m Answering) */}
          <div className="h-1 w-full bg-[#E5E7EB] dark:bg-[#283240]">
            <div
              className={`h-full transition-[width] duration-300 ease-out ${progressBarClass}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </header>
      ) : assessmentControls}

      {/* Non-Dismissible Fullscreen Enforcement Prompt Bar */}
      {!proctoring.isFullscreen && !isSubmitting && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="fullscreen-exit-prompt-bar"
          className="sticky top-16 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-red-500 bg-red-600 px-4 py-2.5 text-xs font-semibold text-white shadow-md dark:border-red-700 dark:bg-red-900"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Maximize2 className="h-4 w-4 shrink-0" />
            <span className="leading-snug">{t("fullscreenExitBarText")}</span>
          </div>
          <button
            type="button"
            onClick={() => requestBrowserFullscreenSync()}
            data-testid="return-fullscreen-btn"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[5px] bg-white px-3 text-xs font-bold text-red-700 shadow-sm transition-colors hover:bg-red-50"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>{t("returnFullscreenBtn")}</span>
          </button>
        </div>
      )}

      {/* Prominent Camera Disconnected Warning Banner */}
      {cameraDisconnected && !isSubmitting && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="camera-disconnected-banner"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-red-400 bg-red-700 px-4 py-2.5 text-xs font-semibold text-white shadow-sm dark:border-red-800 dark:bg-red-950"
        >
          <div className="flex min-w-0 items-center gap-2">
            <VideoOff className="h-4 w-4 shrink-0" />
            <span className="leading-snug">{t("cameraDisconnectedBanner")}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleEnableCamera()}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[5px] bg-white/95 px-2.5 text-xs font-bold text-red-700 hover:bg-white"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>{t("cameraReconnectBtn")}</span>
          </button>
        </div>
      )}

      {/* High-Contrast Persistent Live Proctoring Alert Banner (Pinned Below Sticky Header) */}
      {(latestBannerAlert || proctoring.activeWarningKey) && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="candidate-live-alert-banner"
          className={`zp-inline-integrity-alert flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            bannerIsSevere
              ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
              : "border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-950/90 dark:text-amber-100"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            {bannerIsSevere ? (
              <ShieldAlert className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
            )}
            <span className="leading-snug">
              {latestBannerAlert
                ? formatCandidateBannerText(latestBannerAlert, t)
                : proctoring.activeWarningKey
                ? t(proctoring.activeWarningKey)
                : ""}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {alertCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAlertDrawer(true)}
                className={`rounded px-2 py-0.5 text-xs font-bold underline-offset-2 hover:underline ${
                  bannerIsSevere
                    ? "bg-transparent text-red-700 dark:text-red-300"
                    : "bg-amber-200/80 text-amber-950 dark:bg-amber-900 dark:text-amber-100"
                }`}
              >
                {t("monitorAlertPill", { count: alertCount })}
              </button>
            )}
            <button
              type="button"
              onClick={proctoring.dismissWarning}
              aria-label={t("dismissWarningAria")}
              className={`rounded p-0.5 ${
                bannerIsSevere
                  ? "hover:bg-white/20"
                  : "hover:bg-amber-200/70 dark:hover:bg-amber-900"
              }`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Auto-Transition / Auto-Submit / Error Notices */}
      {phaseBannerKey && (
        <div className="border-b border-[#CCD8FF] bg-[#EFF3FF] px-4 py-2 text-center text-xs font-medium text-[#426EFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#426EFF]">
          {t(phaseBannerKey)}
        </div>
      )}

      {isSubmitting && (
        <div
          role="status"
          aria-live="polite"
          data-testid="uploading-assessment-banner"
          className="flex items-center justify-center gap-2 border-b border-[#BBD2FF] bg-[#F0F5FF] px-4 py-2.5 text-center text-xs font-semibold text-[#0052FF] dark:border-[#2B436E] dark:bg-[#17253B] dark:text-[#8AB8FF]"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span>
            {autoSubmitted
              ? `${t("autoSubmittingBanner")} — ${t("uploadingAssessmentAndVideo")}`
              : t("uploadingAssessmentAndVideo")}
          </span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="border-b border-red-200 bg-red-50 px-4 py-2 text-center text-xs text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          {localizeError(actionError, t)}
        </div>
      )}

      {/* ==================================================================== */}
      {/* Instant Privacy Curtain (window.blur & document.visibilitychange)    */}
      {/* ==================================================================== */}
      {isShielded && (
        /* unslop-anything-ignore clickable-div -- existing privacy alertdialog has keyboard dismissal; proctoring handlers stay unchanged. */
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label={t("privacyShieldTitle")}
          data-testid="privacy-curtain-overlay"
          onMouseDown={proctoring.dismissPrivacyShieldIfFocused}
          onClick={proctoring.dismissPrivacyShieldIfFocused}
          style={{
            backdropFilter: "blur(18px)",
            WebkitBackdropFilter: "blur(18px)",
          }}
          tabIndex={0}
          onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();proctoring.dismissPrivacyShieldIfFocused();}}}
          className="fixed inset-x-0 bottom-0 top-16 z-40 flex select-none items-center justify-center bg-[#F4F6F9]/92 p-6 dark:bg-[#0F141A]/94"
        >
          <div className="w-full max-w-lg rounded-lg border border-[#CCD8FF] bg-white p-6 text-center shadow-xl dark:border-[#2A333E] dark:bg-[#1A2027]">
            <div className="mx-auto flex h-11 w-11 items-center justify-center">
              <EyeOff className="h-5 w-5" />
            </div>
            <p className="mt-3 text-xs font-semibold  text-[#426EFF] dark:text-[#426EFF]">
              {t("privacyShieldBadge")}
            </p>
            <h2 className="mt-1.5 text-base font-bold text-[#1F2937] dark:text-[#F3F4F6]">
              {t("privacyShieldTitle")}
            </h2>
            <p className="mt-2.5 text-xs leading-relaxed text-[#6B7280] dark:text-[#9AA5B1]">
              {t("privacyShieldDesc")}
            </p>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* Format 3: Targeted Code Edit (Split Workspace)                       */}
      {/* ==================================================================== */}
      {taskFormat === "multi_select" ? (
        <>
          <main className="zp-choice-main" style={shieldedWorkspaceStyle} aria-hidden={isShielded}>
            <TaskPromptWatermark candidateName={activeSession.candidate_name} sessionId={activeSession.session_id} />
            {isReading && <p className="zp-choice-reading-notice"><Eye aria-hidden="true" />{t("readingModeBannerTitle")}</p>}
            <CandidateChoicePanel
              content={promptContent}
              selections={multiSelections}
              rationales={multiRationales}
              isReading={isReading}
              isSubmitting={isSubmitting}
              t={t}
              onToggleOption={handleToggleOption}
              onRationaleChange={(questionId, value) => {
                proctoring.trackInputChange("rat_" + questionId, value);
                setMultiRationales((prev) => ({ ...prev, [questionId]: value }));
              }}
              onProtectedContextMenu={proctoring.handleProtectedContextMenu}
              attachments={<CandidateAttachmentsPanel sessionId={activeSession.session_id} attachments={activeSession.work_sample.attachments} t={t} compact />}
            />
          </main>
          <footer className="zp-choice-footer">{t("choicePoweredBy")}</footer>
          <details className="zp-choice-help">
            <summary aria-label={t("choiceHelp")} title={t("choiceHelp")}><HelpCircle aria-hidden="true" /><span className="sr-only">{t("choiceHelp")}</span></summary>
            <div className="zp-choice-help-panel">
              <h2>{t("choiceHelp")}</h2>
              {assessmentControls}
            </div>
          </details>
        </>
      ) : taskFormat === "code_edit" ? (
        <main
          style={shieldedWorkspaceStyle}
          aria-hidden={isShielded}
          className="grid flex-1 grid-cols-1 lg:h-[calc(100vh-64px)] lg:grid-cols-12 lg:overflow-hidden"
        >
          {/* Protected Left Prompt Pane (user-select: none + Traceable Faint Watermark) */}
          <aside
            onContextMenu={proctoring.handleProtectedContextMenu}
            className="select-none overflow-y-auto border-b border-[#E5E7EB] bg-white lg:col-span-5 lg:h-full lg:border-b-0 lg:border-r dark:border-[#2A333E] dark:bg-[#1A2027]"
          >
            <div className="relative min-h-full p-5 lg:p-6">
              <TaskPromptWatermark
                candidateName={activeSession.candidate_name}
                sessionId={activeSession.session_id}
              />
            {isReading && (
              <div className="mb-4 rounded-lg border border-[#CCD8FF] bg-[#EFF3FF] p-3.5 dark:border-[#2A333E] dark:bg-[#1A2027]">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#426EFF] dark:text-[#426EFF]">
                  <BookOpen className="h-4 w-4 shrink-0" />
                  <span>{t("readingModeBannerTitle")}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-[#9AA5B1]">
                  {t("readingModeBannerDesc")}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-[#EFF3FF] px-2 py-0.5 text-xs font-semibold text-[#426EFF] dark:bg-[#1A2027] dark:text-[#426EFF]">
                {t(FORMAT_BADGE_KEY[taskFormat])}
              </span>
              {(promptContent.topic_tag || promptContent.summary) && (
                <span className="rounded border border-[#E5E7EB] bg-[#F8F9FB] px-2 py-0.5 text-xs text-[#6B7280] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#9AA5B1]">
                  <bdi>{promptContent.topic_tag || promptContent.summary}</bdi>
                </span>
              )}
            </div>

            <h1
              dir="auto"
              className="mt-3 text-lg font-bold leading-snug text-[#1F2937] dark:text-[#F3F4F6]"
            >
              {promptContent.title}
            </h1>

            <section className="mt-4 border-t border-[#E5E7EB] pt-4 dark:border-[#2A333E]">
              <h2 className="text-xs font-semibold  text-[#426EFF] dark:text-[#426EFF]">
                {t("candidateScenarioSection")}
              </h2>
              <p
                dir="auto"
                className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#1F2937] dark:text-[#F3F4F6]"
              >
                {promptContent.scenario}
              </p>
            </section>

            {promptContent.instructions.length > 0 && (
              <section className="mt-4 border-t border-[#E5E7EB] pt-4 dark:border-[#2A333E]">
                <h2 className="text-xs font-semibold  text-[#426EFF] dark:text-[#426EFF]">
                  {t("candidateInstructionsSection")}
                </h2>
                <ol className="mt-2.5 space-y-2">
                  {promptContent.instructions.map((ins, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 rounded-[6px] border border-[#E5E7EB] bg-[#F8F9FB] p-3 text-sm text-[#1F2937] dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#426EFF] font-mono text-xs font-semibold text-white">
                        {idx + 1}
                      </span>
                      <span dir="auto" className="leading-relaxed">
                        {ins}
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <CandidateAttachmentsPanel
              sessionId={activeSession.session_id}
              attachments={activeSession.work_sample.attachments}
              t={t}
              compact
            />
            </div>
          </aside>

          {/* Right Targeted Code Editor */}
          <section className="flex min-h-[420px] flex-col bg-white lg:col-span-7 lg:h-full dark:bg-[#0F141A]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F8F9FB] px-4 py-2.5 dark:border-[#2A333E] dark:bg-[#1A2027]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                <Code2 className="h-4 w-4 text-[#426EFF] dark:text-[#426EFF]" />
                <span>{t("codeWorkspaceTitle")}</span>
                {isReading && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    <Lock className="h-3 w-3" />
                    <span>{t("codeLockedNotice")}</span>
                  </span>
                )}
              </div>

              {!isReading && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    const starter = promptContent.starter_code || "";
                    proctoring.resetInputBaseline("code_editor", starter);
                    setCodeAnswer(starter);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#6B7280] hover:bg-[#F4F6F9] hover:text-[#1F2937] disabled:opacity-50 dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#9AA5B1]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{t("resetStarterBtn")}</span>
                </button>
              )}
            </div>

            <textarea
              aria-label={t("codeWorkspaceTitle")}
              value={codeAnswer}
              readOnly={isReading}
              disabled={isSubmitting}
              onContextMenu={
                isReading ? proctoring.handleProtectedContextMenu : undefined
              }
              onChange={(e) => {
                if (isReading) return;
                const val = e.target.value;
                proctoring.trackInputChange("code_editor", val);
                setCodeAnswer(val);
              }}
              onKeyDown={isReading ? undefined : handleCodeKeyDown}
              spellCheck={false}
              placeholder={t("candidateEditorPlaceholder")}
              className={`w-full flex-1 resize-none border-0 p-5 font-mono text-[13.5px] leading-6 focus:outline-none ${
                isReading
                  ? "select-none bg-[#F8F9FB] text-[#6B7280] dark:bg-[#121720] dark:text-[#9AA5B1]"
                  : "bg-white text-[#1F2937] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
              }`}
            />

            <div className="flex items-center justify-between border-t border-[#E5E7EB] bg-[#F8F9FB] px-4 py-2 text-xs text-[#9CA3AF] dark:border-[#2A333E] dark:bg-[#1A2027]">
              <span className="font-mono">
                {t("editorLineCharStats", {
                  lines: codeAnswer.split("\n").length,
                  chars: codeAnswer.length,
                })}
              </span>
              <span>{t("editorTabHint")}</span>
            </div>
          </section>
        </main>
      ) : (
        /* ================================================================== */
        /* Format 1 & 2: Multi-Select & Structured Short Q&A (Scannable Flow) */
        /* ================================================================== */
        <main
          style={shieldedWorkspaceStyle}
          aria-hidden={isShielded}
          className="relative mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 py-6 lg:px-6"
        >
          <TaskPromptWatermark
            candidateName={activeSession.candidate_name}
            sessionId={activeSession.session_id}
          />
          {/* Calm Read-Only Mode Banner during 2-Min Reading */}
          {isReading && (
            <div className="flex flex-col justify-between gap-3 rounded-lg border border-[#CCD8FF] bg-[#EFF3FF] p-4 sm:flex-row sm:items-center dark:border-[#2A333E] dark:bg-[#1A2027]">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#426EFF] dark:text-[#426EFF]">
                  <Eye className="h-4 w-4 shrink-0" />
                  <span>{t("readingModeBannerTitle")}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-[#9AA5B1]">
                  {t("readingModeBannerDesc")}
                </p>
              </div>
              <button
                type="button"
                disabled={isStartingAnswer}
                onClick={() => void handleStartAnsweringPhase(false)}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[6px] bg-[#426EFF] px-4 text-xs font-semibold text-white hover:bg-[#3158D9] disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{t("start5MinBtn")}</span>
              </button>
            </div>
          )}

          {/* Compact Scenario Header Card (Protected: user-select: none) */}
          <section
            onContextMenu={proctoring.handleProtectedContextMenu}
            className="select-none rounded-lg border border-[#E5E7EB] bg-white p-5 sm:p-6 dark:border-[#2A333E] dark:bg-[#1A2027]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-[#EFF3FF] px-2 py-0.5 text-xs font-semibold text-[#426EFF] dark:bg-[#1A2027] dark:text-[#426EFF]">
                {t(FORMAT_BADGE_KEY[taskFormat])}
              </span>
              {(promptContent.topic_tag || promptContent.summary) && (
                <span className="rounded border border-[#E5E7EB] bg-[#F8F9FB] px-2 py-0.5 text-xs text-[#6B7280] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#9AA5B1]">
                  <bdi>{promptContent.topic_tag || promptContent.summary}</bdi>
                </span>
              )}
            </div>

            <h1
              dir="auto"
              className="mt-2.5 text-lg font-bold text-[#1F2937] dark:text-[#F3F4F6]"
            >
              {promptContent.title}
            </h1>

            <div className="mt-3 rounded-[6px] border-l-[3px] border-[#426EFF] bg-[#F8F9FB] px-4 py-3 dark:bg-[#0F141A]">
              <span className="text-xs font-semibold  text-[#426EFF] dark:text-[#426EFF]">
                {t("candidateScenarioSection")}
              </span>
              <p
                dir="auto"
                className="mt-1 text-sm leading-relaxed text-[#1F2937] dark:text-[#F3F4F6]"
              >
                {promptContent.scenario}
              </p>
            </div>
          </section>

          <CandidateAttachmentsPanel
            sessionId={activeSession.session_id}
            attachments={activeSession.work_sample.attachments}
            t={t}
          />

          {/* Format 0: Real-World Day-1 Job Simulation */}
          {taskFormat === "job_simulation" && (
            <div className="space-y-4">
              {promptContent.artifact_context?.trim() && (
                <section
                  onContextMenu={proctoring.handleProtectedContextMenu}
                  className="select-none rounded-lg border border-[#CCD8FF] bg-[#F8FAFF] p-5 dark:border-[#2A333E] dark:bg-[#121C2E]"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold  text-[#426EFF] dark:text-[#426EFF]">
                    <FileText className="h-4 w-4 shrink-0" />
                    <span>{t("candidateArtifactSection")}</span>
                  </div>
                  <pre
                    dir="auto"
                    className="mt-2.5 whitespace-pre-wrap break-words rounded-[6px] border border-[#CCD8FF] bg-white p-4 font-sans text-sm leading-relaxed text-[#1F2937] dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
                  >
                    {promptContent.artifact_context}
                  </pre>
                </section>
              )}

              {promptContent.instructions.length > 0 && (
                <section
                  onContextMenu={proctoring.handleProtectedContextMenu}
                  className="select-none rounded-lg border border-[#E5E7EB] bg-white p-5 dark:border-[#2A333E] dark:bg-[#1A2027]"
                >
                  <h2 className="text-xs font-semibold  text-[#426EFF] dark:text-[#426EFF]">
                    {t("candidateInstructionsSection")}
                  </h2>
                  <ol className="mt-2.5 space-y-2">
                    {promptContent.instructions.map((ins, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 rounded-[6px] border border-[#E5E7EB] bg-[#F8F9FB] p-3 text-sm text-[#1F2937] dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#426EFF] font-mono text-xs font-semibold text-white">
                          {idx + 1}
                        </span>
                        <span dir="auto" className="leading-relaxed">
                          {ins}
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              <section className="rounded-lg border border-[#E5E7EB] bg-white p-5 dark:border-[#2A333E] dark:bg-[#1A2027]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="job-simulation-response"
                    className="select-none text-sm font-semibold text-[#1F2937] dark:text-[#F3F4F6]"
                  >
                    {t("candidateSimulationResponseLabel")}
                  </label>
                  {isReading && (
                    <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      <Lock className="h-3 w-3" />
                      <span>{t("candidateSimulationLockedNotice")}</span>
                    </span>
                  )}
                </div>

                <textarea
                  id="job-simulation-response"
                  rows={8}
                  value={simAnswer}
                  readOnly={isReading}
                  disabled={isReading || isSubmitting}
                  placeholder={
                    isReading
                      ? t("qaLockedPlaceholder")
                      : promptContent.response_placeholder ||
                        t("candidateSimulationPlaceholder")
                  }
                  onChange={(e) => {
                    if (isReading) return;
                    const val = e.target.value;
                    proctoring.trackInputChange("sim_response", val);
                    setSimAnswer(val);
                  }}
                  className="mt-3 w-full rounded-[6px] border border-[#E5E7EB] bg-white p-3.5 text-sm leading-relaxed text-[#1F2937] placeholder:text-[#9CA3AF] focus:border-[#426EFF] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F8F9FB] dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6] dark:disabled:bg-[#121720]"
                />
              </section>
            </div>
          )}

          {/* Format 2: Structured Short Q&A Cards */}
          {taskFormat === "structured_qa" && (
            <div className="space-y-4">
              {questions.map((q, qIdx) => (
                <section
                  key={q.id}
                  onContextMenu={proctoring.handleProtectedContextMenu}
                  className="rounded-lg border border-[#E5E7EB] bg-white p-5 dark:border-[#2A333E] dark:bg-[#1A2027]"
                >
                  <div className="select-none flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#426EFF] font-mono text-xs font-semibold text-white">
                      {qIdx + 1}
                    </span>
                    <label
                      htmlFor={`qa-input-${q.id}`}
                      dir="auto"
                      className="text-sm font-semibold leading-relaxed text-[#1F2937] dark:text-[#F3F4F6]"
                    >
                      {q.prompt}
                    </label>
                  </div>

                  <textarea
                    id={`qa-input-${q.id}`}
                    rows={3}
                    value={qaAnswers[q.id] || ""}
                    readOnly={isReading}
                    disabled={isReading || isSubmitting}
                    placeholder={
                      isReading
                        ? t("qaLockedPlaceholder")
                        : q.placeholder || ""
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      proctoring.trackInputChange(`qa_${q.id}`, val);
                      setQaAnswers((prev) => ({ ...prev, [q.id]: val }));
                    }}
                    className="mt-3 w-full rounded-[6px] border border-[#E5E7EB] bg-white p-3 text-sm leading-relaxed text-[#1F2937] placeholder:text-[#9CA3AF] focus:border-[#426EFF] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F8F9FB] dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6] dark:disabled:bg-[#121720]"
                  />
                </section>
              ))}
            </div>
          )}
        </main>
      )}

      {/* Next Sample Confirmation Modal (Warns that current sample will be permanently burned) */}
      {showSwitchConfirm && activeSession.switches_remaining > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-[#E5E7EB] bg-white p-6 shadow-xl dark:border-[#2A333E] dark:bg-[#1A2027]">
            <div className="flex items-start gap-3">
              <div className="text-amber-600">
                <SkipForward className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                  {t("switchConfirmTitle", {
                    curr: currentSampleNum,
                    next: currentSampleNum + 1,
                  })}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-[#6B7280] dark:text-[#9AA5B1]">
                  {t("switchConfirmDesc", {
                    curr: currentSampleNum,
                    next: currentSampleNum + 1,
                    afterLeft: Math.max(
                      0,
                      activeSession.switches_remaining - 1
                    ),
                  })}
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isSwitchingSample}
                onClick={() => setShowSwitchConfirm(false)}
                className="inline-flex h-10 items-center rounded-[6px] border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#6B7280] hover:bg-[#F4F6F9] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#9AA5B1]"
              >
                {t("cancelBtn")}
              </button>
              <button
                type="button"
                disabled={isSwitchingSample}
                onClick={() => void handleConfirmNextSample()}
                className="inline-flex h-10 items-center gap-1.5 rounded-[6px] bg-[#426EFF] px-4 text-xs font-semibold text-white hover:bg-[#3158D9] disabled:opacity-60"
              >
                {isSwitchingSample && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {t(
                    isSwitchingSample
                      ? "switchingSampleBtn"
                      : "confirmSwitchBtn",
                    { next: currentSampleNum + 1 }
                  )}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Floating Corner Live Camera Preview (Active in BOTH Reading & Answering) */}
      <CandidateCameraOverlay
        stream={cameraStream}
        isRecording={isRecordingVideo}
        isDisconnected={cameraDisconnected}
        isActive={Boolean(activeSession) && !isSubmitting && !hasSubmittedRef.current}
        onTrackDisconnected={handleCameraTrackDisconnected}
        onTrackRestored={handleCameraTrackRestored}
      />
      </div>
    </div>
  );
}
