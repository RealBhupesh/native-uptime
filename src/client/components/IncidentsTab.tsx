import { format, formatDistanceStrict } from "date-fns";

interface IncidentsTabProps {
  incidents: Array<Record<string, unknown>>;
}

export function IncidentsTab({ incidents }: IncidentsTabProps) {
  return (
    <section className="history-panel incidents-full">
      <div className="panel-heading"><div><p className="eyebrow">Grouped timeline</p><h2>Site incidents</h2></div><span>{incidents.length} retained</span></div>
      {incidents.length === 0 && <div className="compact-empty"><strong>No downtime incidents</strong><p>Degraded checks and monitor-platform warnings stay outside the outage ledger.</p></div>}
      <div className="incident-list">
        {incidents.map((incident) => {
          const openedAt = String(incident.opened_at ?? incident.openedAt);
          const closedAt = incident.closed_at ?? incident.closedAt;
          const isClosed = Boolean(closedAt);
          const affected = typeof incident.affected_checks === "string"
            ? JSON.parse(incident.affected_checks) as Array<{ name?: string; recoveredAt?: string | null }>
            : [];
          return (
            <article className="incident-card" key={String(incident.id)}>
              <div className={`incident-rail ${isClosed ? "closed" : ""}`} />
              <div>
                <div className="incident-card-head"><span>{isClosed ? "Recovered" : "Ongoing"}</span><time>{format(new Date(openedAt), "PPP p")}</time></div>
                <h3>{String(incident.cause ?? "Endpoint failure")}</h3>
                <p>{String(incident.opening_message ?? incident.openingMessage ?? "")}</p>
                {affected.length > 0 && <div className="affected-list">{affected.filter((item) => item.name).map((item, index) => <span key={`${item.name}-${index}`}>{item.name}{item.recoveredAt ? " · recovered" : " · affected"}</span>)}</div>}
                {isClosed && <small>Duration {formatDistanceStrict(new Date(openedAt), new Date(String(closedAt)))}</small>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
