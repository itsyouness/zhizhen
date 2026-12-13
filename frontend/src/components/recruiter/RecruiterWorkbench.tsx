"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  ClipboardCheck,
  FileSearch,
  FileText,
  Layers,
  Loader2,
  Plus,
  ShieldCheck,
  Users,
} from "lucide-react";
import PortalHeader from "@/components/PortalHeader";
import ScoreRing from "@/components/ScoreRing";
import NewCandidateDrawer from "@/components/recruiter/NewCandidateDrawer";
import EvidenceAuditTab from "@/components/recruiter/EvidenceAuditTab";
import WorkSampleStudioTab from "@/components/recruiter/WorkSampleStudioTab";
import FinalHiringReportTab from "@/components/recruiter/FinalHiringReportTab";
import { localizeError, useLanguage } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";
import {
  fetchHealth,
  fetchRecruiterSession,
  fetchSessions,
} from "@/lib/api";
import type {
  HealthResponse,
  SessionRecord,
  SessionStatus,
  SessionSummary,
} from "@/types/api";

type RecruiterTab = "audit" | "studio" | "report";

function getInitials(name: string): string {
  const clean = (name || "").trim();
  if (!clean) return "?";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

const AVATAR_TONES = [
  "bg-blue-50 text-[#2554D6] border-blue-200/80 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/70",
  "bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/70",
  "bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800/70",
  "bg-slate-100 text-slate-700 border-slate-200/90 dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700",
];

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function scoreBarColor(score: number): string {
  if (score >= 75) return "bg-emerald-500";
  if (score >= 50) return "bg-amber-500";
  return "bg-red-500";
}

interface RecruiterWorkbenchProps {
  activeSessionId?: string;
}

const STATUS_PILL_META: Record<
  SessionStatus,
  { key: MessageKey; cls: string }
> = {
  audited: {
    key: "statusAudited",
    cls: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
  curating_samples: {
    key: "statusCurating",
    cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300",
  },
  published: {
    key: "statusPublished",
    cls: "border-[#CCD8FF] bg-[#EFF3FF] text-[#426EFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#426EFF]",
  },
  reading: {
    key: "statusReading",
    cls: "border-[#CCD8FF] bg-[#EFF3FF] text-[#426EFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#426EFF]",
  },
  answering: {
    key: "statusAnswering",
    cls: "border-[#CCD8FF] bg-[#EFF3FF] text-[#426EFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#426EFF]",
  },
  in_progress: {
    key: "statusInProgress",
    cls: "border-[#CCD8FF] bg-[#EFF3FF] text-[#426EFF] dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#426EFF]",
  },
  completed: {
    key: "statusCompleted",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300",
  },
};

function defaultTabForStatus(status: SessionStatus): RecruiterTab {
  if (status === "completed") return "report";
  if (status === "reading" || status === "answering" || status === "in_progress") {
    return "report";
  }
  if (status === "curating_samples" || status === "published") {
    return "studio";
  }
  return "audit";
}

export default function RecruiterWorkbench({
  activeSessionId,
}: RecruiterWorkbenchProps) {
  const router = useRouter();
  const { locale, t } = useLanguage();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);

  const [activeSession, setActiveSession] = useState<SessionRecord | null>(
    null
  );
  const [isLoadingSession, setIsLoadingSession] = useState(
    Boolean(activeSessionId)
  );
  const [isPollingRefresh, setIsPollingRefresh] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<RecruiterTab>("audit");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sessionSearch, setSessionSearch] = useState("");
  const visibleSessions = sessions.filter(item => `${item.candidate_name} ${item.target_role} ${item.session_id}`.toLocaleLowerCase().includes(sessionSearch.trim().toLocaleLowerCase()));

  useEffect(() => {
    let mounted = true;
    fetchHealth()
      .then((res) => {
        if (mounted) {
          setHealth(res);
          setHealthError(false);
        }
      })
      .catch(() => {
        if (mounted) setHealthError(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const loadSessionList = useCallback(async () => {
    try {
      const list = await fetchSessions();
      setSessions(list);
    } catch {
      // Keep current list on transient polling error
    } finally {
      setIsLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadSessionList();
  }, [loadSessionList]);

  const loadActiveSession = useCallback(
    async (id: string, preserveTab = false) => {
      setSessionError(null);
      try {
        const rec = await fetchRecruiterSession(id);
        setActiveSession((prev) => {
          if (
            prev &&
            prev.session_id === rec.session_id &&
            prev.status !== "completed" &&
            rec.status === "completed"
          ) {
            setActiveTab("report");
          } else if (!preserveTab) {
            setActiveTab(defaultTabForStatus(rec.status));
          }
          return rec;
        });
      } catch (err) {
        setSessionError(err instanceof Error ? err.message : "Failed to fetch");
      } finally {
        setIsLoadingSession(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!activeSessionId) {
      setActiveSession(null);
      setIsLoadingSession(false);
      return;
    }
    setIsLoadingSession(true);
    void loadActiveSession(activeSessionId, false);
  }, [activeSessionId, loadActiveSession]);

  const handleRefreshAll = useCallback(async () => {
    if (!activeSessionId) {
      await loadSessionList();
      return;
    }
    setIsPollingRefresh(true);
    try {
      await Promise.all([
        loadSessionList(),
        loadActiveSession(activeSessionId, true),
      ]);
    } finally {
      setIsPollingRefresh(false);
    }
  }, [activeSessionId, loadActiveSession, loadSessionList]);

  // Lightweight 5s polling while candidate session is published, reading, or answering
  useEffect(() => {
    if (
      !activeSession ||
      (activeSession.status !== "published" &&
        activeSession.status !== "reading" &&
        activeSession.status !== "answering" &&
        activeSession.status !== "in_progress")
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      void handleRefreshAll();
    }, 5000);

    return () => window.clearInterval(timer);
  }, [activeSession, handleRefreshAll]);

  const handleSessionCreated = (created: SessionRecord) => {
    setDrawerOpen(false);
    setActiveSession(created);
    setActiveTab("audit");
    void loadSessionList();
    router.push(`/recruiter/${created.session_id}`);
  };


  const auditedCount = sessions.filter((s) => s.status === "audited").length;
  const activeCount = sessions.filter(
    (s) =>
      s.status === "published" ||
      s.status === "reading" ||
      s.status === "answering" ||
      s.status === "in_progress"
  ).length;
  const completedCount = sessions.filter((s) => s.status === "completed").length;

  return <div className="zp-app flex min-h-screen flex-col">
    <PortalHeader portal="recruiter" health={health} healthError={healthError} onSearch={activeSessionId ? undefined : setSessionSearch}/>
    <main className="zp-workbench print-full-width">
      {!activeSessionId && (
        <section className="zp-kpi-strip no-print" aria-label="Pipeline Overview">
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><Users aria-hidden="true"/><span>{t("kpiTotal")}</span></div>
            <div className="zp-kpi-value">{sessions.length}</div>
          </div>
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><FileSearch aria-hidden="true"/><span>{t("kpiAudited")}</span></div>
            <div className="zp-kpi-value">{auditedCount}</div>
          </div>
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><Layers aria-hidden="true"/><span>{t("kpiActive")}</span></div>
            <div className="zp-kpi-value">{activeCount}</div>
          </div>
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><ShieldCheck aria-hidden="true"/><span>{t("kpiCompleted")}</span></div>
            <div className="zp-kpi-value">{completedCount}</div>
          </div>
        </section>
      )}
      <div className="zp-list-toolbar no-print">
        <div className="flex items-center gap-3">
          {activeSessionId && (
            <Link href="/recruiter" className="zp-back-link">
              <ArrowLeft className="h-4 w-4" aria-hidden="true"/>
              <span>{t("backToAllCandidates")}</span>
            </Link>
          )}
          <h1>{t("sidebarListHeader")} <span>{t("sidebarCount",{count:sessions.length})}</span></h1>
        </div>
        <div className="zp-toolbar-actions">
          <span className="zp-service-pill" title={t(healthError?"apiOfflineHint":health?.deepseek_configured?"apiConnectedHint":"apiMissingKeyHint")}>
            <span className={`inline-block h-2 w-2 rounded-full ${healthError ? "bg-red-500" : health?.deepseek_configured ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden="true" />
            {t(healthError?"apiOffline":health?.deepseek_configured?"apiConnected":"apiMissingKey")}
          </span>
          <button type="button" onClick={()=>setDrawerOpen(true)} className="zp-primary">
            <span>{t("newCandidateAuditBtn")}</span>
          </button>
        </div>
      </div>
      {!activeSessionId ? <section className="zp-session-list">
        {sessionSearch.trim() && !isLoadingList ? <p className="zp-search-count">{t("searchResultsCount", {count: visibleSessions.length})}</p> : null}
        {isLoadingList ? <div className="zp-list-empty"><Loader2 className="animate-spin" aria-label={t("loadingSessions")}/></div>
        : visibleSessions.length===0 ? <p className="zp-list-empty">{t(sessionSearch.trim() ? "noSearchResults" : "emptyListText")}</p>
        : <ul>{visibleSessions.map(item=>{
          const pill=STATUS_PILL_META[item.status]||STATUS_PILL_META.audited;
          const authScore = Math.max(0, Math.min(100, Math.round(item.authenticity_score ?? 0)));
          const riskLabel = item.integrity_risk === "high_risk" ? "highRiskLabel"
            : item.integrity_risk === "suspicious" ? "needsProbingLabel"
            : item.integrity_risk === "clean" ? "integrityRiskClean" : null;
          return <li key={item.session_id}>
            <Link href={`/recruiter/${item.session_id}`} className="zp-session-row">
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-semibold tracking-tight ${getAvatarTone(item.candidate_name)}`} aria-hidden="true">
                  {getInitials(item.candidate_name)}
                </div>
                <div className="zp-session-identity">
                  <div className="zp-session-title">
                    <strong><bdi>{item.candidate_name}</bdi></strong>
                    <span><bdi>{item.target_role}</bdi></span>
                    {item.integrity_risk==="high_risk"&&<AlertTriangle aria-label={t("integrityRiskHigh")}/>}
                  </div>
                  <p className="zp-session-meta">
                    <span className="font-mono">{t("sessionIdLabel")}: <bdi>{item.session_id.slice(0,8).toUpperCase()}</bdi></span>
                    <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale,{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})}</time>
                  </p>
                </div>
              </div>
              <div className="zp-session-state">
                <div className="flex items-center gap-3">
                  <div className="zp-inline-meter">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#64748B] dark:text-[#94A3B8]">{t("authenticityShort",{score:authScore})}</span>
                    </div>
                    <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div className={`h-full rounded-full ${scoreBarColor(authScore)}`} style={{width:`${authScore}%`}} />
                    </div>
                    {riskLabel && <span className="zp-row-risk" data-risk={item.integrity_risk}>{t(riskLabel)}</span>}
                  </div>
                  {item.combined_trust_score!=null && (
                    <div className="flex items-center gap-1.5" title={t("trustScoreShort",{score:item.combined_trust_score})}>
                      <ScoreRing score={item.combined_trust_score} size={36} strokeWidth={3.5} />
                    </div>
                  )}
                  <span className={`zp-status ${pill.cls}`}>{t(pill.key)}</span>
                  <ChevronRight className="h-4 w-4 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                </div>
              </div>
            </Link>
          </li>;
        })}</ul>}
      </section> : (isLoadingSession ? (
            <div className="flex min-h-[320px] items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-[#426EFF]" />
            </div>
          ) : sessionError || !activeSession ? (
            <div className="mx-auto mt-8 max-w-lg rounded-lg border border-red-200 bg-white p-6 dark:border-red-900/60 dark:bg-[#1A2027]">
              <div className="flex items-start gap-2.5 text-sm text-red-700 dark:text-red-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{localizeError(sessionError || "", t)}</span>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-[1380px] space-y-4">
              {/* Active Candidate Top Bar & 3-Tab Switcher (Hidden in Print) */}
              <div className="zp-session-heading no-print rounded-xl border border-[#E2E8F0] bg-white px-6 pt-5 dark:border-[#263348] dark:bg-[#111827]">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4">
                  <div className="flex min-w-0 items-center gap-4">
                    <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-sm font-semibold ${getAvatarTone(activeSession.candidate_name)}`} aria-hidden="true">
                      {getInitials(activeSession.candidate_name)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h1 className="text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                          <bdi>{activeSession.candidate_name}</bdi>
                        </h1>
                        <span
                          className={`rounded-md border px-2.5 py-0.5 text-xs font-medium ${
                            (
                              STATUS_PILL_META[activeSession.status] ||
                              STATUS_PILL_META.audited
                            ).cls
                          }`}
                        >
                          {t(
                            (
                              STATUS_PILL_META[activeSession.status] ||
                              STATUS_PILL_META.audited
                            ).key
                          )}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                        {t("targetRoleLabel")}:{" "}
                        <span className="font-medium text-[#1E293B] dark:text-[#E2E8F0]">
                          <bdi>{activeSession.target_role}</bdi>
                        </span>{" "}
                        · {t("sessionIdLabel")}:{" "}
                        <span className="font-mono">
                          {activeSession.session_id.slice(0, 8).toUpperCase()}
                        </span>
                        {" · "}
                        {new Date(activeSession.created_at).toLocaleString(locale, {
                          year: "numeric",
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900/70">
                      <ScoreRing score={activeSession.audit_result.authenticity_score} size={40} strokeWidth={4} />
                      <div className="text-xs leading-tight">
                        <div className="text-[#64748B] dark:text-[#94A3B8]">{t("authenticityScoreLabel")}</div>
                        <div className="mt-0.5 font-semibold text-[#0F172A] dark:text-[#F8FAFC] tabular-nums">
                          {activeSession.audit_result.authenticity_score} / 100
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3 Step-Guided Tabs */}
                <div
                  role="tablist" aria-label={t("sessionStepsLabel")}
                  className="flex flex-wrap gap-1 border-t border-[#E5E7EB] pt-1 dark:border-[#2A333E]"
                >
                  {(
                    [
                      { id: "audit", label: t("tab1Audit"), step: "1" },
                      { id: "studio", label: t("tab2Studio"), step: "2" },
                      { id: "report", label: t("tab3Report"), step: "3" },
                    ] as const
                  ).map((tab) => {
                    const isCurrent = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isCurrent}
                        onClick={() => setActiveTab(tab.id)}
                        className={`inline-flex h-11 items-center gap-2.5 border-b-2 px-4 text-sm font-medium transition-colors ${
                          isCurrent
                            ? "border-[#3461FF] bg-[#EEF3FF]/70 text-[#254DE0] dark:border-[#4C77FF] dark:bg-[#172544]/60 dark:text-[#93B4FF]"
                            : "border-transparent text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`zp-step-badge ${
                            isCurrent
                              ? "bg-[#3461FF] text-white dark:bg-[#4C77FF]"
                              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          }`}
                        >
                          {tab.step}
                        </span>
                        <span className="leading-none">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeTab === "audit" && (
                <EvidenceAuditTab
                  session={activeSession}
                  onGoToStudio={() => setActiveTab("studio")}
                />
              )}

              {activeTab === "studio" && (
                <WorkSampleStudioTab
                  session={activeSession}
                  onSessionUpdated={handleRefreshAll}
                />
              )}

              {activeTab === "report" && (
                <FinalHiringReportTab
                  session={activeSession}
                  isRefreshing={isPollingRefresh}
                  onRefresh={handleRefreshAll}
                  onGoToStudio={() => setActiveTab("studio")}
                />
              )}
            </div>
          ))}
    </main>
    <NewCandidateDrawer open={drawerOpen} onClose={()=>setDrawerOpen(false)} onSessionCreated={handleSessionCreated}/>
  </div>;
}

