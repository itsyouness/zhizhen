"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Sound, Muted, Clock, Loader2, MoonStar, Search, Send, Sun, X } from "@/components/Icons";
import { prepareSound, playSound, readSound, setSound } from "@/lib/feedback";
import ZhiZhenLogo from "@/components/ZhiZhenLogo";
import { useLanguage } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import type { HealthResponse } from "@/types/api";

interface CandidateTimerControls {
  formattedTime: string; remainingSeconds: number; isSubmitting: boolean; onSubmit: () => void;
}
interface PortalHeaderProps {
  portal: "recruiter" | "candidate"; health?: HealthResponse | null; healthError?: boolean;
  candidateRoleTitle?: string; timerControls?: CandidateTimerControls | null; onSearch?: (query: string) => void;
}
export default function PortalHeader({portal, candidateRoleTitle, timerControls=null, onSearch}: PortalHeaderProps) {
  const {language,setLanguage,t}=useLanguage();
  const [soundOn, setSoundOn] = useState(true);
  useEffect(() => {
    const sync = () => setSoundOn(readSound());
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const soundLabel = t(portal === "recruiter" ? "interfaceSound" : "submissionSound");
  function toggleSound() {
    setSound(!soundOn);
    setSoundOn(!soundOn);
    if (!soundOn && portal === "recruiter") {
      prepareSound();
      playSound("click");
    }
  }
  const [searchText,setSearchText]=useState("");
  const {theme,toggleTheme}=useTheme();
  // The candidate search lives on the recruiter list page only: it is rendered
  // only when a working onSearch handler is supplied. Candidate pages pass no
  // onSearch, so they get no search bar at all (no dead, disabled input).
  const showSearch = portal==="recruiter" && typeof onSearch==="function";
  const handleSearchChange = (value: string) => { setSearchText(value); onSearch?.(value); };
  const handleClearSearch = () => { setSearchText(""); onSearch?.(""); };
  const handleLanguageChange = (next: typeof language) => {
    if (next === language) return;
    setLanguage(next);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) return;
    document.querySelectorAll(".zp-hero-copy, .zp-workbench, .zp-candidate main, .zp-candidate-receipt-main").forEach((region) => {
      region.getAnimations().find((animation) => animation.id === "language-fade")?.cancel();
      const fade = region.animate([{ opacity: .78 }, { opacity: 1 }], {
        duration: 180,
        easing: "ease-out",
      });
      fade.id = "language-fade";
    });
  };
  const brand = (
    <ZhiZhenLogo
      variant="horizontal"
      size="sm"
      tone="on-blue"
      subtitle={portal === "candidate" ? t("portalBadgeCandidate") : undefined}
    />
  );
  return <header className="zp-header no-print">
    <div className="zp-nav-bar"><div className="zp-nav-inner">
      {portal==="recruiter" ? <Link href="/recruiter" className="zp-brand-link">{brand}</Link> : brand}
      <div className="zp-nav-tools">
        <button type="button" className="zp-sound" role="switch" aria-checked={soundOn}
          aria-label={soundLabel} title={soundLabel} onClick={toggleSound}>
          {soundOn ? <Sound /> : <Muted />}
        </button>
        <div role="group" aria-label={t("langSwitchAria")} className="zp-language notranslate" data-language={language} translate="no">
          <span className="zp-language-thumb" aria-hidden="true" />
          <button type="button" lang="zh-CN" aria-pressed={language==="zh"} onClick={()=>handleLanguageChange("zh")}>中文</button>
          <button type="button" lang="en" aria-pressed={language==="en"} onClick={()=>handleLanguageChange("en")}>English</button>
        </div>
        <button
          type="button"
          className="zp-theme"
          role="switch"
          aria-checked={theme === "dark"}
          aria-label={t(theme === "light" ? "switchDark" : "switchLight")}
          title={t(theme === "light" ? "switchDark" : "switchLight")}
          onClick={toggleTheme}
        >
          <Sun aria-hidden="true" className="zp-theme-sun" />
          <MoonStar aria-hidden="true" className="zp-theme-moon" />
          <span className="zp-theme-thumb" aria-hidden="true" />
        </button>
      </div>
    </div></div>
    {showSearch && <div className="zp-hero-band"><div className="zp-hero-inner">
      <div className="zp-hero-copy">
        <h2 className="zp-hero-title">{t("heroHeading")}</h2>
        <p className="zp-hero-sub">{t("heroSubheading")}</p>
      </div>
      <div className="zp-search-region">
        <form className="zp-search" role="search" onSubmit={e=>{e.preventDefault();onSearch?.(searchText);}}>
          <div className="zp-search-field"><Search aria-hidden="true"/><input value={searchText} onChange={e=>handleSearchChange(e.target.value)} aria-label={t("searchPlaceholder")} placeholder={t("searchPlaceholder")}/>
          {searchText && <button type="button" className="zp-search-clear" onClick={handleClearSearch} aria-label={t("clearSearch")}><X aria-hidden="true"/></button>}</div>
          <button type="submit">{t("searchButton")}</button>
        </form>
      </div>
    </div></div>}
    {portal==="candidate" && (candidateRoleTitle || timerControls) && <div className="zp-header-sub">
      {candidateRoleTitle && <p className="zp-header-role">{t("roleHeaderPrefix")}<bdi>{candidateRoleTitle}</bdi></p>}
      {timerControls && <div className="zp-header-timer">
        <span><Clock/>{timerControls.formattedTime}</span><button type="button" onClick={timerControls.onSubmit} disabled={timerControls.isSubmitting}>
          {timerControls.isSubmitting?<Loader2 className="animate-spin"/>:<Send/>}{t(timerControls.isSubmitting?"submittingAssessmentBtn":"submitAssessmentBtn")}
        </button>
      </div>}
    </div>}
  </header>;
}
