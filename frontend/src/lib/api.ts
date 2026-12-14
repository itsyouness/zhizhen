import type {
  AuditResponse,
  CandidateActiveSessionResponse,
  CandidateRecordingUploadResponse,
  CandidateSessionResponse,
  CandidateSubmitRequest,
  CandidateSubmitResponse,
  CreateSessionRequest,
  CreateSessionResponse,
  DeleteWorkSampleResponse,
  DemoPresetResponse,
  GenerateWorkSamplesResponse,
  HealthResponse,
  IntegrityTelemetryRequest,
  PublishSessionResponse,
  SessionRecord,
  SessionSummary,
  SupportedLang,
  TaskEvaluationRequest,
  TaskEvaluationResponse,
  TaskFormat,
  UpdateWorkSampleRequest,
  UpdateWorkSampleResponse,
  WorkSampleAttachment,
  WorkSampleSlotIndex,
} from "@/types/api";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      return data.detail
        .map((item: { msg?: string }) => item.msg || "Validation failed")
        .join("; ");
    }
  } catch {
    // Ignore JSON parse error
  }
  return `Request failed (HTTP ${response.status})`;
}

// ============================================================================
// Frozen V1 API Calls
// ============================================================================

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE_URL}/api/health`, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function fetchDemoPreset(
  lang: SupportedLang = "zh"
): Promise<DemoPresetResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/demo-preset?lang=${encodeURIComponent(lang)}`,
    {
      method: "GET",
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function submitAudit(params: {
  resumeFile?: File | null;
  resumeText?: string;
  jobDescription: string;
  targetRole: string;
  lang?: SupportedLang;
}): Promise<AuditResponse> {
  const formData = new FormData();
  if (params.resumeFile) {
    formData.append("resume_file", params.resumeFile);
  }
  if (params.resumeText && params.resumeText.trim()) {
    formData.append("resume_text", params.resumeText.trim());
  }
  formData.append("job_description", params.jobDescription.trim());
  formData.append("target_role", params.targetRole.trim());
  formData.append("lang", params.lang || "zh");

  const res = await fetch(`${API_BASE_URL}/api/audit`, {
    method: "POST",
    body: formData,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function evaluateTask(
  payload: TaskEvaluationRequest
): Promise<TaskEvaluationResponse> {
  const res = await fetch(`${API_BASE_URL}/api/evaluate-task`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

// ============================================================================
// Dual-Portal Recruiter API Calls
// ============================================================================

export async function fetchSessions(): Promise<SessionSummary[]> {
  const res = await fetch(`${API_BASE_URL}/api/sessions`, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function createSession(
  payload: CreateSessionRequest
): Promise<CreateSessionResponse> {
  const res = await fetch(`${API_BASE_URL}/api/sessions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function fetchRecruiterSession(
  sessionId: string
): Promise<SessionRecord> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(sessionId)}/recruiter`,
    {
      method: "GET",
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function generateWorkSamples(
  sessionId: string,
  params?: {
    slot_index?: WorkSampleSlotIndex;
    slot_indices?: WorkSampleSlotIndex[];
    task_format?: TaskFormat;
    lang?: SupportedLang;
    count?: number;
    preserve_existing?: boolean;
    custom_prompt?: string;
  }
): Promise<GenerateWorkSamplesResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/work-samples/generate`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params || {}),
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function updateWorkSample(
  sessionId: string,
  slotIndex: WorkSampleSlotIndex,
  payload: UpdateWorkSampleRequest
): Promise<UpdateWorkSampleResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/work-samples/${slotIndex}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function deleteWorkSample(
  sessionId: string,
  slotIndex: WorkSampleSlotIndex
): Promise<DeleteWorkSampleResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/work-samples/${slotIndex}`,
    {
      method: "DELETE",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function publishSession(
  sessionId: string
): Promise<PublishSessionResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(sessionId)}/publish`,
    {
      method: "POST",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

// ============================================================================
// Sequential Two-Phase Candidate & Proctoring Telemetry API Calls
// ============================================================================

export async function fetchCandidateSession(
  sessionId: string
): Promise<CandidateSessionResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(sessionId)}/candidate`,
    {
      method: "GET",
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function beginCandidateAssessment(
  sessionId: string
): Promise<CandidateActiveSessionResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/candidate/begin`,
    {
      method: "POST",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function startCandidateAnswering(
  sessionId: string
): Promise<CandidateActiveSessionResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/candidate/start-answering`,
    {
      method: "POST",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function nextCandidateSample(
  sessionId: string
): Promise<CandidateActiveSessionResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/candidate/next-sample`,
    {
      method: "POST",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export function sendCandidateTelemetry(
  sessionId: string,
  payload: IntegrityTelemetryRequest,
  preferBeacon = false
): void {
  const url = `${API_BASE_URL}/api/sessions/${encodeURIComponent(
    sessionId
  )}/candidate/telemetry`;
  const bodyStr = JSON.stringify(payload);

  if (
    preferBeacon &&
    typeof navigator !== "undefined" &&
    typeof navigator.sendBeacon === "function"
  ) {
    try {
      const blob = new Blob([bodyStr], { type: "application/json" });
      if (navigator.sendBeacon(url, blob)) {
        return;
      }
    } catch {
      // Fall back to keepalive fetch
    }
  }

  void fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: bodyStr,
    keepalive: true,
  }).catch(() => {
    // Non-blocking telemetry
  });
}

export async function submitCandidateAssessment(
  sessionId: string,
  payload: CandidateSubmitRequest
): Promise<CandidateSubmitResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/candidate/submit`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function uploadCandidateRecording(
  sessionId: string,
  params: {
    file: Blob;
    durationSec: number;
    mimeType: string;
    lang?: SupportedLang;
  }
): Promise<CandidateRecordingUploadResponse> {
  const baseMime = (params.mimeType || "video/webm")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const ext = baseMime === "video/mp4" ? "mp4" : "webm";
  const formData = new FormData();
  formData.append("recording_file", params.file, `recording.${ext}`);
  formData.append(
    "duration_sec",
    String(Math.max(0, Math.round(params.durationSec)))
  );
  formData.append("mime_type", params.mimeType || baseMime);
  if (params.lang) {
    formData.append("lang", params.lang);
  }

  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/candidate/recording`,
    {
      method: "POST",
      body: formData,
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export function getRecruiterRecordingUrl(sessionId: string): string {
  return `${API_BASE_URL}/api/sessions/${encodeURIComponent(
    sessionId
  )}/recruiter/recording`;
}

export async function uploadWorkSampleAttachment(
  sessionId: string,
  file: File,
  lang: SupportedLang = "zh"
): Promise<WorkSampleAttachment> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("lang", lang);

  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/work-samples/attachments`,
    {
      method: "POST",
      body: formData,
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function deleteWorkSampleAttachment(
  sessionId: string,
  attachmentId: string
): Promise<{ deleted: true; attachment_id: string }> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(
      sessionId
    )}/work-samples/attachments/${encodeURIComponent(attachmentId)}`,
    {
      method: "DELETE",
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export function getRecruiterAttachmentUrl(
  sessionId: string,
  attachmentId: string,
  download = false
): string {
  const base = `${API_BASE_URL}/api/sessions/${encodeURIComponent(
    sessionId
  )}/recruiter/attachments/${encodeURIComponent(attachmentId)}`;
  return download ? `${base}?download=1` : base;
}

export function getCandidateAttachmentUrl(
  sessionId: string,
  attachmentId: string,
  download = false
): string {
  const base = `${API_BASE_URL}/api/sessions/${encodeURIComponent(
    sessionId
  )}/candidate/attachments/${encodeURIComponent(attachmentId)}`;
  return download ? `${base}?download=1` : base;
}

// ---------------------------------------------------------------------------
// Phone-as-camera signaling (QR fallback when no camera is detected).
// Only the WebRTC offer/answer/ICE handshake goes through the backend;
// the video itself flows directly between phone and computer.
// ---------------------------------------------------------------------------

export interface PhoneCameraRoom {
  room_id: string;
  token: string;
  expires_in_sec: number;
}

export interface PhoneCameraState {
  offer: RTCSessionDescriptionInit | null;
  answer: RTCSessionDescriptionInit | null;
  ice_desktop: RTCIceCandidateInit[];
  ice_phone: RTCIceCandidateInit[];
  mode: "webrtc" | "relay";
}

export async function createPhoneCameraRoom(
  sessionId: string
): Promise<PhoneCameraRoom> {
  const res = await fetch(
    `${API_BASE_URL}/api/sessions/${encodeURIComponent(sessionId)}/phone-camera/rooms`,
    { method: "POST" }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function getPhoneCameraState(
  roomId: string,
  token: string
): Promise<PhoneCameraState> {
  const res = await fetch(
    `${API_BASE_URL}/api/phone-camera/${encodeURIComponent(roomId)}/state?token=${encodeURIComponent(token)}`
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}

export async function postPhoneCameraSignal(
  roomId: string,
  token: string,
  payload:
    | { kind: "offer" | "answer"; sdp: RTCSessionDescriptionInit }
    | { kind: "ice"; role: "desktop" | "phone"; candidate: RTCIceCandidateInit }
    | { kind: "mode"; mode: "webrtc" | "relay" }
): Promise<void> {
  const res = await fetch(
    `${API_BASE_URL}/api/phone-camera/${encodeURIComponent(roomId)}/signal?token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
}

export async function postPhoneCameraFrame(
  roomId: string,
  token: string,
  frame: Blob
): Promise<void> {
  const res = await fetch(
    `${API_BASE_URL}/api/phone-camera/${encodeURIComponent(roomId)}/frame?token=${encodeURIComponent(token)}`,
    { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: frame }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
}

export async function getPhoneCameraFrame(
  roomId: string,
  token: string
): Promise<{ blob: Blob; frameAt: number } | null> {
  const res = await fetch(
    `${API_BASE_URL}/api/phone-camera/${encodeURIComponent(roomId)}/frame?token=${encodeURIComponent(token)}`,
    { cache: "no-store" }
  );
  if (res.status === 204) return null;
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return { blob: await res.blob(), frameAt: Number(res.headers.get("X-Frame-At") || 0) };
}

export async function postPhoneCameraAudio(
  roomId: string,
  token: string,
  pcm: ArrayBuffer
): Promise<void> {
  const res = await fetch(
    `${API_BASE_URL}/api/phone-camera/${encodeURIComponent(roomId)}/audio?token=${encodeURIComponent(token)}`,
    { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: pcm }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
}

export async function getPhoneCameraAudio(
  roomId: string,
  token: string,
  since: number
): Promise<{ pcm: ArrayBuffer; seq: number } | null> {
  const res = await fetch(
    `${API_BASE_URL}/api/phone-camera/${encodeURIComponent(roomId)}/audio?token=${encodeURIComponent(token)}&since=${since}`,
    { cache: "no-store" }
  );
  if (res.status === 204) return null;
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return {
    pcm: await res.arrayBuffer(),
    seq: Number(res.headers.get("X-Audio-Seq") || since),
  };
}
