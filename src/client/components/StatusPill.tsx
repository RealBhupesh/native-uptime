import { CircleAlert, CircleCheck, CircleDashed, Gauge } from "lucide-react";
import type { HealthState } from "../lib/api";

interface StatusPillProps {
  status: HealthState | "up";
}

export function StatusPill({ status }: StatusPillProps) {
  const normalized = status === "up" ? "healthy" : status;
  const Icon = normalized === "healthy" ? CircleCheck : normalized === "down" ? CircleAlert : normalized === "degraded" ? Gauge : CircleDashed;
  return (
    <span className={`status-pill status-${normalized}`}>
      <Icon size={14} />
      {normalized === "healthy" ? "Operational" : normalized === "down" ? "Incident" : normalized === "degraded" ? "Degraded" : "Awaiting check"}
    </span>
  );
}
