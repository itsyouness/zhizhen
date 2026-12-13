"use client";

import { playSound } from "@/lib/feedback";

import React, { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileText,
  Loader2,
  Trash2,
  Upload,
  X,
} from "@/components/Icons";
import { localizeError, useLanguage } from "@/lib/i18n";
import { createSession, fetchDemoPreset, submitAudit } from "@/lib/api";
import type { SessionRecord } from "@/types/api";

interface NewCandidateDrawerProps {
  open: boolean;
  onClose: () => void;
  onSessionCreated: (session: SessionRecord) => void;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export default function NewCandidateDrawer({
  open,
  onClose,
  onSessionCreated,
}: NewCandidateDrawerProps) {
  const { language, t } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [candidateName, setCandidateName] = useState("");
  const [targetRole, setTargetRole] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [resumeText, setResumeText] = useState("");
  const [resumeFile, setResumeFile] = useState<File | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleSelectFile = (file: File | null) => {
    setErrorMsg(null);
    if (!file) {
      setResumeFile(null);
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".pdf") && !lower.endsWith(".txt")) {
      playSound("error");
      setErrorMsg(t("errFileType"));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      playSound("error");
      setErrorMsg(t("errFileSize"));
      return;
    }
    setResumeFile(file);
  };

  const handleFillDemo = async () => {
    setErrorMsg(null);
    setIsLoadingDemo(true);
    try {
      const preset = await fetchDemoPreset(language);
      setCandidateName(preset.candidate_name);
      setTargetRole(preset.target_role);
      setJobDescription(preset.job_description);
      setResumeText(preset.resume_text);
      setResumeFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (err) {
      playSound("error");
      setErrorMsg(err instanceof Error ? err.message : t("errDemo"));
    } finally {
      setIsLoadingDemo(false);
    }
  };

  const handleRunAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resumeFile && !resumeText.trim()) {
      playSound("error");
      setErrorMsg(t("errEmptyResume"));
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const auditResult = await submitAudit({
        resumeFile,
        resumeText,
        jobDescription,
        targetRole,
        lang: language,
      });

      const resolvedName =
        candidateName.trim() || auditResult.candidate_name.trim();
      const resolvedRole =
        targetRole.trim() || auditResult.target_role.trim();
      const resolvedResume =
        auditResult.extracted_resume_text?.trim() || resumeText.trim();

      const created = await createSession({
        candidate_name: resolvedName,
        target_role: resolvedRole,
        job_description: jobDescription.trim(),
        resume_text: resolvedResume,
        audit_result: auditResult,
        lang: language,
      });

      // Reset form state for future audits
      setCandidateName("");
      setTargetRole("");
      setJobDescription("");
      setResumeText("");
      setResumeFile(null);

      onSessionCreated(created.session);
    } catch (err) {
      playSound("error");
      setErrorMsg(err instanceof Error ? err.message : t("errAudit"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit =
    !isSubmitting && (Boolean(resumeFile) || resumeText.trim().length > 0);

  return (
    <div
      className="zp-modal-backdrop no-print fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-audit-drawer-title"
    >
      <div className="zp-candidate-dialog flex w-full flex-col rounded-lg border border-[#E5E7EB] bg-white dark:border-[#2A333E] dark:bg-[#1A2027]">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] px-6 py-4 dark:border-[#2A333E]">
          <div>
            <h2
              id="new-audit-drawer-title"
              className="text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6]"
            >
              {t("drawerTitle")}
            </h2>
            <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#9AA5B1]">
              {t("drawerSubtitle")}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleFillDemo()}
              disabled={isLoadingDemo || isSubmitting}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#CCD8FF] bg-[#EFF3FF] px-3 text-xs font-medium text-[#426EFF] transition-colors hover:bg-[#EFF3FF] disabled:opacity-50 dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#426EFF]"
            >
              {isLoadingDemo ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Database className="h-3.5 w-3.5" />
              )}
              <span>{t(isLoadingDemo ? "fillingDemo" : "fillDemoBtn")}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              aria-label={t("closeBtn")}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#E5E7EB] text-[#6B7280] hover:bg-[#F4F6F9] hover:text-[#1F2937] disabled:opacity-50 dark:border-[#2A333E] dark:text-[#9AA5B1] dark:hover:bg-[#1A2027]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form
          onSubmit={(e) => void handleRunAudit(e)}
          className="zp-modal-form flex flex-col overflow-hidden"
        >
          <div className="zp-modal-fields space-y-4 overflow-y-auto px-6 py-5">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <strong className="font-semibold">{t("noticeTitle")}: </strong>
                  <span>{localizeError(errorMsg, t)}</span>
                </div>
              </div>
            )}

            {/* Candidate Name & Target Role */}
            <div className="zp-name-role grid grid-cols-1 gap-4">
              <div>
                <label
                  htmlFor="intake-candidate-name"
                  className="mb-1.5 block text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6]"
                >
                  {t("candidateNameLabel")}
                </label>
                <input
                  id="intake-candidate-name"
                  type="text"
                  value={candidateName}
                  onChange={(e) => setCandidateName(e.target.value)}
                  placeholder={t("candidateNamePlaceholder")}
                  disabled={isSubmitting}
                  className="h-10 w-full rounded-[6px] border border-[#E5E7EB] bg-white px-3 text-sm text-[#1F2937] placeholder:text-[#9CA3AF] focus:border-[#426EFF] focus:outline-none dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
                />
              </div>
              <div>
                <label
                  htmlFor="intake-target-role"
                  className="mb-1.5 block text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6]"
                >
                  {t("roleLabel")}
                </label>
                <input
                  id="intake-target-role"
                  type="text"
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  placeholder={t("rolePlaceholder")}
                  disabled={isSubmitting}
                  className="h-10 w-full rounded-[6px] border border-[#E5E7EB] bg-white px-3 text-sm text-[#1F2937] placeholder:text-[#9CA3AF] focus:border-[#426EFF] focus:outline-none dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
                />
              </div>
            </div>

            {/* Job Description */}
            <div>
              <label
                htmlFor="intake-jd"
                className="mb-1.5 block text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6]"
              >
                {t("jdLabel")}
              </label>
              <textarea
                id="intake-jd"
                rows={5}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                placeholder={t("jdPlaceholder")}
                disabled={isSubmitting}
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-white p-3 text-sm leading-relaxed text-[#1F2937] placeholder:text-[#9CA3AF] focus:border-[#426EFF] focus:outline-none dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
              />
            </div>

            {/* File Upload Zone */}
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6]">
                {t("resumeSectionLabel")}
              </span>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) handleSelectFile(dropped);
                }}
                className={`flex items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3.5 transition-colors ${
                  dragActive
                    ? "border-[#426EFF] bg-[#EFF3FF] dark:bg-[#1A2027]"
                    : "border-[#D1D5DB] bg-[#F8F9FB] dark:border-[#2A333E] dark:bg-[#0F141A]"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt"
                  className="hidden"
                  onChange={(e) =>
                    handleSelectFile(e.target.files?.[0] || null)
                  }
                />
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <div className="shrink-0">
                    {resumeFile ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Upload className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-[#1F2937] dark:text-[#F3F4F6]">
                      {resumeFile ? resumeFile.name : t("dropTitle")}
                    </p>
                    <p className="mt-0.5 text-xs text-[#9CA3AF]">
                      {resumeFile
                        ? t("fileSelectedHint", {
                            size: (resumeFile.size / 1024).toFixed(1),
                          })
                        : t("dropHint")}
                    </p>
                  </div>
                </button>

                {resumeFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setResumeFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    disabled={isSubmitting}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#6B7280] hover:text-red-600 dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#9AA5B1]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t("removeFile")}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Pasted Resume Text */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="intake-resume-text"
                  className="flex items-center gap-1.5 text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6]"
                >
                  <FileText className="h-3.5 w-3.5 text-[#9CA3AF]" />
                  <span>{t("pasteResumeLabel")}</span>
                </label>
                {resumeText.trim().length > 0 && (
                  <span className="text-xs text-[#9CA3AF]">
                    {t("charCount", { count: resumeText.trim().length })}
                  </span>
                )}
              </div>
              <textarea
                id="intake-resume-text"
                rows={9}
                value={resumeText}
                onChange={(e) => setResumeText(e.target.value)}
                placeholder={t("resumePlaceholder")}
                disabled={isSubmitting}
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-white p-3 text-sm leading-relaxed text-[#1F2937] placeholder:text-[#9CA3AF] focus:border-[#426EFF] focus:outline-none dark:border-[#2A333E] dark:bg-[#0F141A] dark:text-[#F3F4F6]"
              />
            </div>
          </div>

          {/* Drawer Footer */}
          <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] bg-[#F8F9FB] px-6 py-3.5 dark:border-[#2A333E] dark:bg-[#1A2027]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="inline-flex h-10 items-center justify-center rounded-[6px] border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#6B7280] hover:bg-[#F4F6F9] hover:text-[#1F2937] disabled:opacity-50 dark:border-[#2A333E] dark:bg-[#1A2027] dark:text-[#9AA5B1]"
            >
              {t("cancelBtn")}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[6px] bg-[#426EFF] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#3158D9] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t(isSubmitting ? "auditingBtn" : "startAuditBtn")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
