export type IncidentState = "open" | null;
export type IncidentAction = "open" | "close" | "none";

export function transitionIncident(current: IncidentState, checkIsHealthy: boolean): IncidentAction {
  if (!checkIsHealthy && current === null) return "open";
  if (checkIsHealthy && current === "open") return "close";
  return "none";
}

