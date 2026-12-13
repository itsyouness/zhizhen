import type { ClaimItem } from "@/types/api";
import type { MessageKey } from "./messages";

// These are evidence labels. A risk signal alone cannot establish a failed requirement.
export function claimVerdict(claim: ClaimItem): MessageKey {
  if (!claim.reasoning?.trim()) return "evidenceBriefUnknown";
  if (claim.status === "verified") return "evidenceBriefSupported";
  if (claim.status === "high_risk") return "highRiskLabel";
  return "evidenceBriefUnknown";
}
