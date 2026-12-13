"use client";

import React from "react";

interface ZhiZhenLogoProps {
  /**
   * "horizontal": Shield mark + clean horizontal wordmark
   * "stacked": Official full vertical lockup (Shield + 职真 + ZhiZhen) with transparent background
   * "mark": Shield emblem alone
   */
  variant?: "horizontal" | "stacked" | "mark";
  size?: "sm" | "md" | "lg";
  tone?: "default" | "on-blue";
  label?: string;
  subtitle?: string;
  className?: string;
}

export default function ZhiZhenLogo({
  variant = "horizontal",
  size = "md",
  tone = "default",
  label,
  subtitle,
  className = "",
}: ZhiZhenLogoProps) {
  if (variant === "mark") {
    const dim = size === "sm" ? 28 : size === "lg" ? 44 : 34;
    return (
      <img
        src="/zhizhen-mark.png"
        alt={label || "职真 ZhiZhen"}
        width={dim}
        height={dim}
        className={`shrink-0 select-none object-contain ${className}`}
      />
    );
  }

  if (variant === "stacked") {
    const widthPx = size === "sm" ? 64 : size === "lg" ? 96 : 80;
    return (
      <div className={`inline-flex flex-col items-center select-none ${className}`}>
        <img
          src="/zhizhen-logo.png"
          alt={label || "职真 ZhiZhen"}
          width={widthPx}
          style={{ height: "auto" }}
          className="block object-contain dark:hidden"
        />
        <img
          src="/zhizhen-logo-dark.png"
          alt={label || "职真 ZhiZhen"}
          width={widthPx}
          style={{ height: "auto" }}
          className="hidden object-contain dark:block"
        />
      </div>
    );
  }

  const markPx = size === "sm" ? 28 : size === "lg" ? 40 : 34;
  const isOnBlue = tone === "on-blue";

  return (
    <div translate="no" className={`zp-wordmark notranslate inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap select-none ${className}`}>
      <img
        src="/zhizhen-mark.png"
        alt=""
        width={markPx}
        height={markPx}
        className="shrink-0 object-contain"
      />
      <div className="flex shrink-0 items-center gap-2.5">
        <div className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap leading-none">
          <span
            className={
              isOnBlue
                ? "whitespace-nowrap text-[18px] font-semibold tracking-tight text-white"
                : "whitespace-nowrap text-[18px] font-semibold tracking-tight text-[#20293C] dark:text-[#F4F7FC]"
            }
          >
            职真
          </span>
          <span
            className={
              isOnBlue
                ? "whitespace-nowrap text-[13.5px] font-semibold tracking-tight text-white/85"
                : "whitespace-nowrap text-[13.5px] font-semibold tracking-tight text-[#475569] dark:text-[#94A3B8]"
            }
          >
            ZhiZhen
          </span>
        </div>

        {subtitle && (
          <>
            <span
              className={`hidden h-4 w-px sm:inline-block ${
                isOnBlue ? "bg-white/30" : "bg-slate-200 dark:bg-slate-700"
              }`}
              aria-hidden="true"
            />
            <span
              className={`hidden text-[13.5px] font-medium sm:inline-block ${
                isOnBlue ? "text-white/90" : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {subtitle}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
