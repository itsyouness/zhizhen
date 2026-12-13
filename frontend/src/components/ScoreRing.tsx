"use client";

import React from "react";

interface ScoreRingProps {
  score: number;
  size?: number;
  strokeWidth?: number;
  /** Optional override tone; defaults to score threshold (>=75 emerald, >=50 amber, <50 red) */
  tone?: "auto" | "brand" | "emerald" | "amber" | "red";
  showDenominator?: boolean;
  className?: string;
}

export default function ScoreRing({
  score,
  size = 56,
  strokeWidth = 5,
  tone = "auto",
  showDenominator = false,
  className = "",
}: ScoreRingProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  const resolvedTone =
    tone !== "auto"
      ? tone
      : clamped >= 75
      ? "emerald"
      : clamped >= 50
      ? "amber"
      : "red";

  const strokeColor =
    resolvedTone === "brand"
      ? "#426EFF"
      : resolvedTone === "emerald"
      ? "#10B981"
      : resolvedTone === "amber"
      ? "#F59E0B"
      : "#EF4444";

  const textColorClass =
    resolvedTone === "brand"
      ? "text-[#2B54D6] dark:text-[#93B4FF]"
      : resolvedTone === "emerald"
      ? "text-emerald-700 dark:text-emerald-300"
      : resolvedTone === "amber"
      ? "text-amber-700 dark:text-amber-300"
      : "text-red-700 dark:text-red-300";

  const fontSize = size >= 68 ? "text-xl" : size >= 52 ? "text-[15px]" : "text-xs";

  return (
    <div
      className={`zp-score-ring relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      aria-label={`${clamped} / 100`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-200 dark:text-slate-800"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 300ms cubic-bezier(0.22, 1, 0.36, 1)" }}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className={`font-semibold tabular-nums ${fontSize} ${textColorClass}`}>
          {clamped}
        </span>
        {showDenominator && (
          <span className="mt-0.5 text-[10px] font-medium tabular-nums text-slate-400 dark:text-slate-500">
            /100
          </span>
        )}
      </div>
    </div>
  );
}
