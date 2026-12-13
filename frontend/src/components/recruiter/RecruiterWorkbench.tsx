"use client";

import { prepareSound, playSound } from "@/lib/feedback";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  FileSearch,
  Layers,
  Loader2,
  Plus,
  ShieldCheck,
  Users,
} from "@/components/Icons";
import PortalHeader from "@/components/PortalHeader";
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

// Display bands follow the same thresholds as the audit's authenticity meter.
// Proctoring is separate and has its own warning icon.
function authenticityBand(score: number) {
  if (score >= 75) return { color: "low", label: "riskLow" } as const;
  if (score >= 50) return { color: "medium", label: "riskMedium" } as const;
  return { color: "high", label: "riskHigh" } as const;
}

interface RecruiterWorkbenchProps {
  activeSessionId?: string;
}

const STATUS_PILL_META: Record<SessionStatus, { key: MessageKey; cls: string }> = {
  audited: { key: "statusAudited", cls: "zp-status-neutral" },
  curating_samples: { key: "statusCurating", cls: "zp-status-neutral" },
  published: { key: "statusPublished", cls: "zp-status-live" },
  reading: { key: "statusReading", cls: "zp-status-live" },
  answering: { key: "statusAnswering", cls: "zp-status-live" },
  in_progress: { key: "statusInProgress", cls: "zp-status-live" },
  completed: { key: "statusCompleted", cls: "zp-status-done" },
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

  const previousStatus = React.useRef<SessionRecord | null>(null);
  useEffect(() => {
    const previous = previousStatus.current;
    if (previous && previous.session_id === activeSession?.session_id &&
        previous.status !== "completed" && activeSession.status === "completed") {
      playSound("success");
    }
    previousStatus.current = activeSession;
  }, [activeSession]);

  const handleSessionCreated = (created: SessionRecord) => {
    playSound("success");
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

  const listCount = (value: number) => isLoadingList ? "—" : value;

  return <div className="zp-app flex min-h-screen flex-col" onClickCapture={event => {
    if (event.target instanceof Element && event.target.closest("button:enabled:not(.zp-sound)")) {
      prepareSound();
      playSound("click");
    }
  }}>
    <PortalHeader portal="recruiter" health={health} healthError={healthError} onSearch={activeSessionId ? undefined : setSessionSearch}/>
    <main className="zp-workbench print-full-width">
      {!activeSessionId && (
        <section className="zp-kpi-strip no-print" aria-label={t("sessionOverview")}>
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><Users aria-hidden="true"/><span>{t("kpiTotal")}</span></div>
            <div className="zp-kpi-value">{listCount(sessions.length)}</div>
          </div>
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><FileSearch aria-hidden="true"/><span>{t("kpiAudited")}</span></div>
            <div className="zp-kpi-value">{listCount(auditedCount)}</div>
          </div>
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><Layers aria-hidden="true"/><span>{t("kpiActive")}</span></div>
            <div className="zp-kpi-value">{listCount(activeCount)}</div>
          </div>
          <div className="zp-kpi-card">
            <div className="zp-kpi-label"><ShieldCheck aria-hidden="true"/><span>{t("kpiCompleted")}</span></div>
            <div className="zp-kpi-value">{listCount(completedCount)}</div>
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
          <h1>{t("sidebarListHeader")}{!isLoadingList && (
            <span aria-live="polite">{sessionSearch.trim()
              ? t("searchResultsCount", { count: visibleSessions.length })
              : t("sidebarCount", { count: sessions.length })}</span>
          )}</h1>
        </div>
        <div className="zp-toolbar-actions">
          {(health || healthError) && <span className="zp-service-pill" title={t(healthError?"apiOfflineHint":health?.deepseek_configured?"apiConnectedHint":"apiMissingKeyHint")}>
            <span className={`inline-block h-2 w-2 rounded-full ${healthError ? "bg-red-500" : health?.deepseek_configured ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden="true" />
            {t(healthError?"apiOffline":health?.deepseek_configured?"apiConnected":"apiMissingKey")}
          </span>}
          <button type="button" onClick={()=>setDrawerOpen(true)} className="zp-primary">
            <Plus/><span>{t("newCandidateAuditBtn")}</span>
          </button>
        </div>
      </div>
      {!activeSessionId ? <section className="zp-session-list">
        {isLoadingList ? <div className="zp-list-empty"><Loader2 className="animate-spin" aria-label={t("loadingSessions")}/></div>
        : visibleSessions.length===0 ? <p className="zp-list-empty">{t(sessionSearch.trim() ? "noSearchResults" : "emptyListText")}</p>
        : <ul>{visibleSessions.map(item=>{
          const pill=STATUS_PILL_META[item.status]||STATUS_PILL_META.audited;
          const authScore = Math.max(0, Math.min(100, Math.round(item.authenticity_score ?? 0)));
          const band = authenticityBand(authScore);
          return <li key={item.session_id}>
            <Link href={`/recruiter/${item.session_id}`} className="zp-session-row">
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <div className="zp-avatar" aria-hidden="true">
                  {getInitials(item.candidate_name)}
                </div>
                <div className="zp-session-identity">
                  <div className="zp-session-title">
                    <strong><bdi>{item.candidate_name}</bdi></strong>
                    <span><bdi>{item.target_role}</bdi></span>
                  </div>
                  <p className="zp-session-meta">
                    <span>{t("sessionIdLabel")}: <bdi>{item.session_id.slice(0,8).toUpperCase()}</bdi></span>
                    <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale,{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})}</time>
                  </p>
                </div>
              </div>
              <div className="zp-session-state">
                <div className="zp-inline-meter" data-risk={band.color}>
                  {item.integrity_risk === "high_risk" && (
                    <span title={t("integrityRiskHigh")} className="zp-integrity-flag"><AlertTriangle aria-label={t("integrityRiskHigh")} /></span>
                  )}
                  <span>{t("authenticityShort", { score: authScore })}</span>
                  <div className="zp-meter-track"><div style={{ width: `${authScore}%` }} /></div>
                  <span className="zp-row-risk">{t(band.label)}</span>
                </div>
                <span className={`zp-status ${pill.cls}`}>{t(pill.key)}</span>
                <ChevronRight />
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
                    <div className="zp-avatar" aria-hidden="true">
                      {getInitials(activeSession.candidate_name)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h1 className="text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                          <bdi>{activeSession.candidate_name}</bdi>
                        </h1>
                        <span
                          className={`zp-status ${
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
                    <div className="zp-detail-score flex items-center gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900/70">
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
                  className="zp-steps"
                  style={{ "--step": ["audit", "studio", "report"].indexOf(activeTab) } as React.CSSProperties}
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
                      >
                        <span aria-hidden="true" className="zp-step-badge">{tab.step}</span>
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
