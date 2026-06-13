import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Compass, Pause, Play, Radar, Trash2 } from "lucide-react";
import { api, type SiteDetailData } from "../lib/api";
import { StatusPill } from "./StatusPill";

interface EndpointTabProps {
  siteId: number;
  checks: SiteDetailData["checks"];
  candidates: SiteDetailData["discoveryCandidates"];
}

export function EndpointTab({ siteId, checks, candidates }: EndpointTabProps) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["site", String(siteId)] });
  const discover = useMutation({
    mutationFn: () => api(`/api/sites/${siteId}/discovery`, { method: "POST" }),
    onSuccess: refresh,
  });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api(`/api/sites/${siteId}/checks/${id}/enabled`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api(`/api/sites/${siteId}/checks/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });

  return (
    <div className="tab-stack">
      <section className="tab-intro">
        <div>
          <p className="eyebrow">Public surface</p>
          <h2>{checks.length} active signals</h2>
          <p>Beacon reads same-origin links, sitemaps, robots rules, and OpenAPI documents. It never submits discovered forms.</p>
        </div>
        <button className="button button-primary" onClick={() => discover.mutate()} disabled={discover.isPending}>
          <Radar size={16} /> {discover.isPending ? "Scanning…" : "Rerun discovery"}
        </button>
      </section>

      <section className="surface-list">
        {checks.map((check) => (
          <article className="surface-row" key={check.id}>
            <div className="surface-icon"><Compass size={17} /></div>
            <div className="surface-copy">
              <div className="surface-title">
                <strong>{check.name}</strong>
                <span className={`kind-chip kind-${check.kind}`}>{check.kind}</span>
              </div>
              <code>{check.method} {check.url}</code>
              <small>
                {check.discoverySource ? `${check.discoverySource} · ${check.confidence ?? 0}% confidence · ` : ""}
                {check.lastCheckedAt ? `${check.lastLatencyMs ?? "—"} ms last response` : "Awaiting first scheduled check"}
              </small>
            </div>
            <StatusPill status={check.currentStatus} />
            <div className="row-actions">
              <button className="icon-button" onClick={() => toggle.mutate({ id: check.id, enabled: !check.enabled })} aria-label={`${check.enabled ? "Pause" : "Resume"} ${check.name}`}>
                {check.enabled ? <Pause size={15} /> : <Play size={15} />}
              </button>
              {check.kind !== "primary" && (
                <button className="icon-button icon-danger" onClick={() => remove.mutate(check.id)} aria-label={`Delete ${check.name}`}>
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </article>
        ))}
      </section>

      {candidates.some((candidate) => candidate.decision === "suggested") && (
        <section className="soft-panel">
          <p className="eyebrow">Manual suggestions</p>
          <h3>Mutating operations found in OpenAPI</h3>
          <p>These are never activated automatically. Recreate them in API Tests only when they point to a sandbox.</p>
          <div className="candidate-cloud">
            {candidates.filter((candidate) => candidate.decision === "suggested").map((candidate) => (
              <code key={candidate.id}>{candidate.method} {new URL(candidate.normalizedUrl).pathname}</code>
            ))}
          </div>
        </section>
      )}
      {discover.error && <p className="form-error">{discover.error.message}</p>}
    </div>
  );
}

