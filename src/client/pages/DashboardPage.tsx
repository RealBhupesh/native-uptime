import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Bell, Clock3, Gauge, LogOut, Plus, Radio, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { api, type DashboardData, type SiteInput } from "../lib/api";
import { SiteDialog } from "../components/SiteDialog";
import { Sparkline } from "../components/Sparkline";
import { StatusPill } from "../components/StatusPill";

interface DashboardPageProps {
  onLogout(): Promise<void>;
}

export function DashboardPage({ onLogout }: DashboardPageProps) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const dashboard = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api<DashboardData>("/api/dashboard"),
    refetchInterval: 30_000,
  });
  const createSite = useMutation({
    mutationFn: (input: SiteInput) => api("/api/sites", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: async () => {
      setDialogOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      window.setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      }, 1_500);
    },
  });
  const toggleSite = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api(`/api/sites/${id}/enabled`, { method: "PATCH", body: JSON.stringify({ enabled }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
  });

  const data = dashboard.data;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup"><span className="brand-mark"><Activity size={20} /></span><span>Beacon</span></div>
        <nav className="topbar-nav" aria-label="Workspace">
          <span className="nav-active">Overview</span>
          <span>Incidents</span>
        </nav>
        <div className="topbar-actions">
          <span className="live-indicator"><i /> Checking every minute</span>
          <button className="icon-button" aria-label="Notifications"><Bell size={17} /></button>
          <button className="icon-button" onClick={onLogout} aria-label="Log out"><LogOut size={18} /></button>
        </div>
      </header>

      <main className="dashboard">
        <section className="dashboard-heading">
          <div>
            <p className="eyebrow">Workspace overview</p>
            <h1>Infrastructure,<br />clearly monitored.</h1>
            <p>Live availability, response time, and incidents across every endpoint in your watchlist.</p>
          </div>
          <button className="button button-primary" onClick={() => setDialogOpen(true)}><Plus size={17} /> Add site</button>
        </section>

        <section className="metric-grid" aria-label="Monitoring summary">
          <article className="metric-card metric-card-primary"><Radio /><span>Total sites</span><strong>{data?.summary.total ?? "—"}</strong><small>of 10 available</small></article>
          <article className="metric-card"><ShieldCheck /><span>Operational</span><strong>{data?.summary.healthy ?? "—"}</strong><small>all enabled checks healthy</small></article>
          <article className="metric-card"><Gauge /><span>Avg. latency</span><strong>{data ? `${data.summary.averageLatency}` : "—"}<em>ms</em></strong><small>latest observations</small></article>
          <article className={`metric-card ${data?.summary.activeIncidents ? "metric-card-alert" : ""}`}><Clock3 /><span>Active incidents</span><strong>{data?.summary.activeIncidents ?? "—"}</strong><small>{data?.summary.activeIncidents ? "needs attention" : "all clear"}</small></article>
        </section>

        <section className="monitor-section">
          <div className="section-heading">
            <div><p className="eyebrow">Watchlist</p><h2>Your sites</h2></div>
            <span>{data?.sites.length ?? 0} / 10 configured</span>
          </div>

          {dashboard.isLoading && <div className="empty-state">Listening for signals...</div>}
          {dashboard.error && <div className="empty-state error-state">{dashboard.error.message}</div>}
          {data?.sites.length === 0 && (
            <div className="empty-state">
              <Radio size={30} />
              <h3>No signals yet</h3>
              <p>Add a site and Beacon will check it immediately, discover its public surface, then watch every enabled endpoint.</p>
              <button className="button button-primary" onClick={() => setDialogOpen(true)}>Add first site</button>
            </div>
          )}

          <div className="monitor-grid">
            {data?.sites.map((site) => (
              <article className={`monitor-card monitor-${site.current_status}`} key={site.id}>
                <div className="monitor-card-head">
                  <StatusPill status={site.current_status} />
                  <button
                    className={`toggle ${site.enabled ? "toggle-on" : ""}`}
                    onClick={() => toggleSite.mutate({ id: site.id, enabled: !site.enabled })}
                    aria-label={`${site.enabled ? "Pause" : "Resume"} ${site.name}`}
                  ><span /></button>
                </div>
                <Link to={`/monitors/${site.id}`} className="monitor-main">
                  <p className="monitor-host">{new URL(site.primary_url).hostname} · {site.check_count} checks</p>
                  <h3>{site.name}</h3>
                  <Sparkline seed={site.average_latency_ms || 120} status={site.current_status === "healthy" ? "up" : site.current_status === "down" ? "down" : "unknown"} />
                  <div className="monitor-stats">
                    <span><small>30-day uptime</small><strong>{Number(site.uptime30d).toFixed(2)}%</strong></span>
                    <span><small>Avg. response</small><strong>{site.average_latency_ms ?? "—"} ms</strong></span>
                  </div>
                  <footer>
                    <span>{site.last_checked_at ? `Checked ${formatDistanceToNow(new Date(site.last_checked_at), { addSuffix: true })}` : "Waiting for first check"}</span>
                    <span>Open surface →</span>
                  </footer>
                </Link>
              </article>
            ))}
          </div>
        </section>
      </main>

      {dialogOpen && (
        <SiteDialog
          busy={createSite.isPending}
          error={createSite.error?.message}
          onClose={() => setDialogOpen(false)}
          onSubmit={async (input) => {
            await createSite.mutateAsync(input);
          }}
        />
      )}
    </div>
  );
}
