import React, { type SVGProps } from "react";

// Original 20-unit line drawings. Keep a small optical margin around each mark.
function icon(name: string, d: string) {
  function Glyph({ className = "", ...props }: SVGProps<SVGSVGElement>) {
    return (
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"
        strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.65}
        aria-hidden={props["aria-label"] ? undefined : true} focusable="false"
        className={`zp-icon zp-icon-${name} ${className}`} {...props}>
        <path d={d} />
      </svg>
    );
  }
  Glyph.displayName = name;
  return Glyph;
}

const circle = "M10 2a8 8 0 1 0 0 16 8 8 0 1 0 0-16Z";
const shield = "M10 1.7 17 4v5q0 5.7-7 9.3Q3 14.7 3 9V4Z";
const sheet = "M12 2H5Q3.5 2 3.5 3.5v13Q3.5 18 5 18h10q1.5 0 1.5-1.5v-10ZM12 2v4.5h4.5";
const check = "M6.5 10.2 9 12.6l4.7-5.2";
const bang = "M10 6.7V10.4M10 13.4v.1";

export const Check = icon("check", "M3 10l4.5 4.6L17 5");
export const CheckCircle2 = icon("verified", circle + check);
export const AlertCircle = icon("notice", circle + bang);
export const AlertTriangle = icon("warning", "M8.6 3.6q1.4-2.5 2.8 0l6.7 11.7Q19 17 17 17H3q-2 0-1.1-1.7ZM10 8v3M10 14v.1");
export const XCircle = icon("decline", circle + "M7.5 7.5l5 5m0-5-5 5");
export const HelpCircle = icon("help", circle + "M7.6 7.6c.4-3 5-2.7 4.9.1-.1 2-2.5 1.8-2.5 3.5M10 14v.1");
export const ShieldCheck = icon("shield", shield + check);
export const ShieldAlert = icon("review", shield + bang);
export const Clock = icon("clock", circle + "M10 5v5l3.2 2");
export const Search = icon("search", "M8.6 2.5a6.1 6.1 0 1 0 0 12.2 6.1 6.1 0 0 0 0-12.2ZM13 13l4.6 4.6");
export const Users = icon("people", "M7 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM1.6 16.9v-1.3C1.6 10.5 12.4 10.5 12.4 15.6v1.3M13 3.3c3.9.3 3.9 5.2 0 5.6M15 12.3q3.4.6 3.4 3.5v1.1");
export const Layers = icon("layers", "M1.7 6 10 2l8.3 4-8.3 4ZM2 10l8 4 8-4M2 14l8 4 8-4");
export const FileText = icon("document", sheet + "M7 10h6M7 13.5h4");
export const FileSearch = icon("audit", "M9 18H5q-1.5 0-1.5-1.5v-13Q3.5 2 5 2h7l4.5 4.5V9M12 2v4.5h4.5M7 6.5h1.5M13 10a3 3 0 1 0 0 6 3 3 0 1 0 0-6Zm2.1 5.1 3 3");
export const FileCode = icon("code-file", sheet + "M9 10l-2 2.3 2 2.3M11.5 10l2 2.3-2 2.3");
export const FilePlus2 = icon("add-file", sheet + "M7 12h6m-3-3v6");
export const FileArchive = icon("archive", sheet + "M8 2v2m0 2v1m0 2v1m-1 2h2v2H7Z");
export const ClipboardList = icon("list", "M7 4H3.5v14h13V4H13M7 2h6v4H7ZM7 10h6m-6 4h4");
export const ListChecks = icon("tasks", "M2 5.5 4 7.4l3-3.8M10 6h8M2 13.5 4 15.4l3-3.8M10 14h8");
export const Briefcase = icon("work", "M2 6h16v11H2ZM7 6V3h6v3M2 10q8 2 16 0M10 10v3");
export const BookOpen = icon("read", "M10 5q-3-2-8-1.5v12Q7 15 10 17q3-2 8-1.5v-12Q13 3 10 5v12");
export const MessageSquare = icon("message", "M4 3h12q2 0 2 2v8q0 2-2 2H9l-5 3v-3q-2 0-2-2V5q0-2 2-2ZM6 7.5h8M6 11h5");
export const Database = icon("data", "M3 5a7 2.8 0 1 0 14 0A7 2.8 0 1 0 3 5Zm0 0v10a7 2.8 0 1 0 14 0V5M3 10a7 2.8 0 1 0 14 0");
export const ArrowRight = icon("next", "M2.5 10h15M11 3.5l6.5 6.5-6.5 6.5");
export const ArrowLeft = icon("back", "M17.5 10h-15M9 3.5 2.5 10 9 16.5");
export const ChevronRight = icon("right", "M7 4l6 6-6 6");
export const ChevronDown = icon("down", "M4 7l6 6 6-6");
export const ChevronUp = icon("up", "M4 13l6-6 6 6");
export const Plus = icon("add", "M3 10h14M10 3v14");
export const X = icon("close", "M4 4l12 12M4 16 16 4");
export const Loader2 = icon("busy", "M17.6 10a7.6 7.6 0 1 1-7.6-7.6");
export const Upload = icon("upload", "M10 13V2M5 7l5-5 5 5M2.5 12v5.5h15V12");
export const Download = icon("download", "M10 2v11M5 8l5 5 5-5M2.5 14v3.5h15V14");
export const ExternalLink = icon("open", "M8 3H3v14h14v-5M11 2.5h6.5V9M17 3 9 11");
export const Copy = icon("copy", "M7 7h10.5v11H7ZM3.5 13H2V2h10.5v1.5");
export const Edit3 = icon("edit", "M3 13 13.8 2.2l3.9 3.9L7 17l-5 1ZM11 5l4 4M11 17h7");
export const Printer = icon("print", "M5 6V2h10v4M5 14H2V6h16v8h-3M5 11h10v7H5ZM14.5 8.5h.5");
export const Trash2 = icon("trash", "M2 5h16M7 5V2.5h6V5M4 5l1 13h10l1-13M8 9v5m4-5v5");
export const Paperclip = icon("attach", "M9 6 4 11a4.3 4.3 0 0 0 6 6l7-7a3 3 0 0 0-4.2-4.2L6 12.6a1.55 1.55 0 0 0 2.2 2.2l6-6");
export const Image = icon("image", "M2 3h16v14H2ZM2 14l4-4 3 3 4-5 5 6M7 6.6a.8.8 0 1 0 0 1.6.8.8 0 1 0 0-1.6Z");
export const Send = icon("send", "M1.5 8 18 2l-6 16-3-7ZM9 11l5-5");
export const RefreshCw = icon("refresh", "M17 4v5h-5M3 16v-5h5M17 9A7.2 7.2 0 0 0 3.5 6.5M3 11a7.2 7.2 0 0 0 13.5 2.5");
export const RotateCcw = icon("reset", "M2 3v5h5M2 8a8 8 0 1 1 1 6");
export const Code2 = icon("code", "M6 5l-4.5 5L6 15m8-10 4.5 5-4.5 5M11.5 3l-3 14");
export const Camera = icon("camera", "M2 6h4l1.5-3h5L14 6h4v11H2ZM10 8a3.2 3.2 0 1 0 0 6.4A3.2 3.2 0 1 0 10 8Z");
export const Video = icon("video", "M2 5h11v10H2ZM13 9l5-3v8l-5-3");
export const VideoOff = icon("video-off", "M2 2l16 16M3 5H2v10h10M8 5h5v4l5-3v7");
export const Eye = icon("view", "M1 10Q10-3 19 10 10 23 1 10ZM10 7a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z");
export const EyeOff = icon("hidden", "M2 2l16 16M5 5.5Q3 7 1 10q5 7 12 5.5M9 4q6-.4 10 6l-2 2.5M8 8a3 3 0 0 0 4 4");
export const Maximize2 = icon("expand", "M11 3h6v6m0-6-5 5M9 17H3v-6m0 6 5-5");
export const Move = icon("move", "M10 1.5v17M1.5 10h17M7 4.5l3-3 3 3M7 15.5l3 3 3-3M4.5 7l-3 3 3 3M15.5 7l3 3-3 3");
export const Lock = icon("lock", "M4 8h12v10H4ZM6 8V6a4 4 0 1 1 8 0v2M10 12v2");
export const Play = icon("play", "M5 3 17 10 5 17Z");
export const SkipForward = icon("skip", "M3 4l10 6-10 6ZM17 4v12");
export const Sun = icon("sun", "M10 6a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM10 1v2m0 14v2M1 10h2m14 0h2M3.6 3.6 5 5m10 10 1.4 1.4m0-12.8L15 5M5 15l-1.4 1.4");
export const Moon = icon("moon", "M9 2a8 8 0 1 0 9 9A7.5 7.5 0 0 1 9 2Z");
export const MoonStar = icon("night", "M8 2.5A8 8 0 1 0 17.5 12Q7 13 8 2.5ZM14.5 2v5M12 4.5h5");
export const Sound = icon("audio", "M2 7h3l5-4v14l-5-4H2ZM13.3 7a5 5 0 0 1 0 6m2.5-9a9 9 0 0 1 0 12");
export const Muted = icon("mute", "M2 7h3l5-4v14l-5-4H2ZM13.5 8l5 5m0-5-5 5");
