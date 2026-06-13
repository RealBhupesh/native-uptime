import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  Braces,
  Compass,
  Footprints,
  Gauge,
  Pause,
  Play,
  Settings,
  ShieldAlert,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { format, formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { api, type SiteDetailData } from "../lib/api";
import { ApiTestsTab } from "../components/ApiTestsTab";
import { EndpointTab } from "../components/EndpointTab";
import { IncidentsTab } from "../components/IncidentsTab";
import { JourneysTab } from "../components/JourneysTab";
import { SiteSettingsTab } from "../components/SiteSettingsTab";
import { StatusPill } from "../components/StatusPill";

type Tab = "overview" | "endpoints" | "api" | "journeys" | "incidents" | "settings";

const tabs: Array<{ id: Tab; label: string; icon: typeof Activity }> = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "endpoints", label: "Endpoints", icon: Compass },
  { id: "api", label: "API Tests", icon: Braces },
  { id: "journeys", label: "Journeys", icon: Footprints },
  { id: "incidents", label: "Incidents", icon: ShieldAlert },
  { id: "settings", label: "Settings", icon: Settings },
];

function parseSandboxHosts(value: string): string[] {
  try { return JSON.parse(value) as string[]; } catch { return []; }
}

export function MonitorDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const detail = useQuery({
    queryKey: ["site", id],
    queryFn: () => api<SiteDetailData>(`/api/sites/${id}`),
    refetchInterval: 30_000,
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      api(`/api/sites/${id}/enabled`, { method: "PATCH", body: JSON.stringify({ enabled }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["site", id] }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/sites/${id}`, { method: "DELETE" }),
    onSuccess: () => navigate("/"),
  });

  if (detail.isLoading) return <div className="page-loading">Mapping the monitored surface…</div>;
  if (detail.error) return <div className="page-loading">{detail.error.message}</div>;
  if (!detail.data) return <div className="page-loading">Site unavailable.</div>;
  const { site, checks, discoveryCandidates, journeys, incidents, warnings, results } = detail.data;
  const scheduled = results.filter((result) => !result.manual);
  const chart = [...scheduled].reverse().slice(-100).map((result) => ({
    time: format(new Date(result.checked_at), "HH:mm"),
    latency: result.latency_ms,
    check: result.check_name,
  }));
  const healthyChecks = checks.filter((check) => check.currentStatus === "healthy").length;
  const lastLatency = scheduled[0]?.latency_ms ?? null;
  const uptime = scheduled.length
    ? (scheduled.filter((result) => result.state === "healthy" || result.state === "degraded").length / scheduled.length) * 100
    : 0;

  return (
    <div className="app-shell">
      <header className="topbar detail-topbar">
        <div className="brand-lockup"><span className="brand-mark"><ArrowLeft size={17} /></span><Link className="back-link" to="/">All sites</Link></div>
        <nav className="topbar-nav" aria-label="Site sections">
          <span className="nav-active">{checks.length} checks</span>
          <span>{journeys.length} journeys</span>
        </nav>
        <StatusPill status={site.currentStatus} />
      </header>

      <main className="detail-page">
        <section className="detail-heading">
          <div>
            <p className="eyebrow">{new URL(site.primaryUrl).hostname}</p>
            <h1>{site.name}</h1>
            <a href={site.primaryUrl} target="_blank" rel="noreferrer">{site.primaryUrl}</a>
          </div>
          <div className="detail-actions">
            <button className="button button-secondary" onClick={() => toggle.mutate(!site.enabled)}>
              {site.enabled ? <Pause size={16} /> : <Play size={16} />} {site.enabled ? "Pause site" : "Resume site"}
            </button>
            <button className="icon-button icon-danger" onClick={() => window.confirm("Delete this site and all monitoring history?") && remove.mutate()} aria-label="Delete site"><Trash2 size={18} /></button>
          </div>
        </section>

        {warnings.length > 0 && (
          <section className="warning-strip">
            <TriangleAlert size={18} />
            <div><strong>Monitoring needs attention</strong><span>{warnings[0].message}</span></div>
            {warnings.length > 1 && <small>+{warnings.length - 1} more</small>}
          </section>
        )}

        <nav className="detail-tabs" aria-label="Site detail">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return <button key={tab.id} className={activeTab === tab.id ? "active" : ""} onClick={() => setActiveTab(tab.id)}><Icon size={15} /> {tab.label}</button>;
          })}
        </nav>

        <div className="tab-stage">
          {activeTab === "overview" && (
            <div className="overview-stack">
              <section className="overview-metrics">
                <article><span>Enabled checks</span><strong>{checks.filter((check) => check.enabled).length}</strong><small>{healthyChecks} currently healthy</small></article>
                <article><span>Observed uptime</span><strong>{uptime.toFixed(2)}<em>%</em></strong><small>scheduled results retained here</small></article>
                <article><span>Latest response</span><strong>{lastLatency ?? "—"}<em>ms</em></strong><small>{scheduled[0]?.check_name ?? "No result yet"}</small></article>
                <article><span>Open incidents</span><strong>{incidents.filter((incident) => !(incident.closed_at ?? incident.closedAt)).length}</strong><small>grouped at site level</small></article>
              </section>

              <section className="detail-grid">
                <article className="chart-panel">
                  <div className="panel-heading"><div><p className="eyebrow">Response envelope</p><h2>All scheduled checks</h2></div><strong>{lastLatency ?? "—"} ms</strong></div>
                  <div className="large-chart">
                    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 760, height: 320 }}>
                      <AreaChart data={chart}>
                        <defs><linearGradient id="latency-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8e8cff" stopOpacity=".55" /><stop offset="1" stopColor="#8e8cff" stopOpacity="0" /></linearGradient></defs>
                        <CartesianGrid vertical={false} stroke="#30366f" />
                        <XAxis dataKey="time" tickLine={false} axisLine={false} minTickGap={32} />
                        <YAxis tickLine={false} axisLine={false} width={56} />
                        <Tooltip contentStyle={{ background: "#1c1e54", border: "1px solid #454b8f", borderRadius: "8px" }} />
                        <Area dataKey="latency" type="monotone" stroke="#a9adff" strokeWidth={2} fill="url(#latency-fill)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </article>
                <article className="certificate-panel">
                  <p className="eyebrow">Transport security</p>
                  <h2>TLS certificate</h2>
                  <Gauge size={28} />
                  <strong>{site.certificateExpiresAt ? formatDistanceToNow(new Date(site.certificateExpiresAt)) : "Pending inspection"}</strong>
                  <p>{site.certificateExpiresAt ? `Expires ${format(new Date(site.certificateExpiresAt), "PPP")}` : "Certificate metadata refreshes hourly."}</p>
                </article>
              </section>

              <section className="history-panel">
                <div className="panel-heading"><div><p className="eyebrow">Observation log</p><h2>Recent signals</h2></div><span>Manual tests excluded from uptime</span></div>
                <div className="table-wrap"><table><thead><tr><th>Time</th><th>Check</th><th>Mode</th><th>Result</th><th>HTTP</th><th>Latency</th></tr></thead><tbody>
                  {results.slice(0, 50).map((result) => <tr key={result.id}><td>{format(new Date(result.checked_at), "MMM d, HH:mm:ss")}</td><td>{result.check_name}</td><td><span className="mode-chip">{result.manual ? "Manual" : "Scheduled"}</span></td><td><span className={`text-${result.state === "healthy" ? "up" : result.state === "down" ? "down" : "warn"}`}>{result.state}</span></td><td>{result.status_code ?? "—"}</td><td>{result.latency_ms} ms</td></tr>)}
                </tbody></table></div>
              </section>
            </div>
          )}
          {activeTab === "endpoints" && <EndpointTab siteId={site.id} checks={checks} candidates={discoveryCandidates} />}
          {activeTab === "api" && <ApiTestsTab siteId={site.id} checks={checks} />}
          {activeTab === "journeys" && <JourneysTab siteId={site.id} journeys={journeys} sandboxHosts={parseSandboxHosts(site.sandboxHostsJson)} />}
          {activeTab === "incidents" && <IncidentsTab incidents={incidents} />}
          {activeTab === "settings" && <SiteSettingsTab site={site} />}
        </div>
      </main>
    </div>
  );
}
