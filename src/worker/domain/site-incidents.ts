export type SiteCheckState = "healthy" | "degraded" | "down" | "unknown";

export type SiteIncidentDecision =
  | { action: "open" }
  | { action: "join"; incidentId: number }
  | { action: "recover"; incidentId: number; close: boolean }
  | { action: "none" };

export function decideSiteIncident(
  current: { openIncidentId: number | null; activeCheckIds: number[] },
  result: { checkId: number; state: SiteCheckState },
): SiteIncidentDecision {
  if (result.state === "down") {
    return current.openIncidentId === null
      ? { action: "open" }
      : { action: "join", incidentId: current.openIncidentId };
  }
  if (
    result.state === "healthy" &&
    current.openIncidentId !== null &&
    current.activeCheckIds.includes(result.checkId)
  ) {
    return {
      action: "recover",
      incidentId: current.openIncidentId,
      close: current.activeCheckIds.length === 1,
    };
  }
  return { action: "none" };
}

