"use client";

import React from "react";
import type { Translator } from "@/lib/i18n";
import type { WorkSampleLocaleContent } from "@/types/api";

interface CandidateChoicePanelProps {
  content: WorkSampleLocaleContent;
  selections: Record<string, string[]>;
  rationales: Record<string, string>;
  isReading: boolean;
  isSubmitting: boolean;
  t: Translator;
  onToggleOption: (questionId: string, optionId: string, mode: "single" | "multiple") => void;
  onRationaleChange: (questionId: string, value: string) => void;
  onProtectedContextMenu: React.MouseEventHandler;
  attachments: React.ReactNode;
}

/** Presentation only: selection, timing, submission and telemetry remain in the assessment room. */
export default function CandidateChoicePanel({
  content, selections, rationales, isReading, isSubmitting, t,
  onToggleOption, onRationaleChange, onProtectedContextMenu, attachments,
}: CandidateChoicePanelProps) {
  const questions = content.questions || [];
  const scenario = (
    <>
      <h1 dir="auto">{content.title}</h1>
      <p className="zp-choice-scenario" dir="auto">{content.scenario}</p>
    </>
  );

  return (
    <section className="zp-choice-card" onContextMenu={onProtectedContextMenu}>
      {questions.length === 0 && <div className="zp-choice-context">{scenario}{attachments}</div>}
      {questions.map((question, index) => {
        const mode = question.selection_mode === "multiple" ? "multiple" : "single";
        const headingId = "choice-question-" + question.id;
        return (
          <div className="zp-choice-question" key={question.id}>
            <div className="zp-choice-context select-none">
              {index === 0 && scenario}
              <h2 id={headingId} dir="auto"><span className="zp-choice-question-number">{t("choiceNumber", { number: index + 1 })}</span> {question.prompt}</h2>
              {index === 0 && content.instructions.length > 0 && (
                <ol className="zp-choice-instructions">
                  {content.instructions.map((instruction, itemIndex) => <li key={itemIndex} dir="auto">{instruction}</li>)}
                </ol>
              )}
              {index === 0 && content.artifact_context?.trim() && (
                <pre className="zp-choice-evidence" dir="auto">{content.artifact_context}</pre>
              )}
              {index === 0 && attachments}
            </div>
            <div className="zp-choice-answers" role="group" aria-labelledby={headingId}>
              {/* unslop-anything-ignore tracked-caps-label -- explicitly requested selection-mode label, no extra tracking. */}
              <p className="zp-choice-selection-label">{t(mode === "multiple" ? "choiceSelectMultiple" : "choiceSelectOne")}</p>
              <div className="zp-choice-options">
                {(question.options || []).map((option) => {
                  const checked = (selections[question.id] || []).includes(option.id);
                  return (
                    <label key={option.id} className={"zp-choice-option" + (checked ? " is-selected" : "") + (isReading || isSubmitting ? " is-locked" : "")}>
                      <input
                        type={mode === "multiple" ? "checkbox" : "radio"}
                        name={"choice-" + question.id}
                        value={option.id}
                        checked={checked}
                        disabled={isReading || isSubmitting}
                        onChange={() => onToggleOption(question.id, option.id, mode)}
                      />
                      <span className="zp-choice-option-content select-none" dir="auto">
                        <span className="zp-choice-option-letter">{option.id}.</span>
                        <span>{option.label}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {question.include_rationale && (
                <div className="zp-choice-rationale">
                  <label htmlFor={"choice-rationale-" + question.id}>{t("optionalRationaleLabel")}</label>
                  <input
                    id={"choice-rationale-" + question.id}
                    type="text"
                    value={rationales[question.id] || ""}
                    readOnly={isReading}
                    disabled={isReading || isSubmitting}
                    placeholder={t(isReading ? "qaLockedPlaceholder" : "optionalRationalePlaceholder")}
                    onChange={(event) => onRationaleChange(question.id, event.target.value)}
                  />
                </div>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
