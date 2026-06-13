import { FlaskConical, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { MonitorInput } from "../lib/api";

interface MonitorDialogProps {
  initial?: MonitorInput;
  busy?: boolean;
  onClose(): void;
  onSubmit(input: MonitorInput): Promise<void>;
  onTest(input: MonitorInput): Promise<string>;
}

const emptyMonitor: MonitorInput = {
  name: "",
  url: "https://",
  keyword: "",
  certificateWarningDays: 14,
};

export function MonitorDialog({ initial = emptyMonitor, busy, onClose, onSubmit, onTest }: MonitorDialogProps) {
  const [value, setValue] = useState(initial);
  const [testMessage, setTestMessage] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    await onSubmit(value);
  }

  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="monitor-dialog-title">
        <button className="icon-button dialog-close" onClick={onClose} aria-label="Close dialog"><X /></button>
        <p className="eyebrow">Monitoring target</p>
        <h2 id="monitor-dialog-title">{initial === emptyMonitor ? "Add monitor" : "Edit monitor"}</h2>
        <p>Configure a public HTTP or HTTPS endpoint. Beacon will run the first check immediately.</p>
        <form onSubmit={submit} className="monitor-form">
          <label>
            Display name
            <input value={value.name} onChange={(event) => setValue({ ...value, name: event.target.value })} required maxLength={80} />
          </label>
          <label>
            Website URL
            <input type="url" value={value.url} onChange={(event) => setValue({ ...value, url: event.target.value })} required />
          </label>
          <label>
            Expected keyword <span>optional</span>
            <input value={value.keyword} onChange={(event) => setValue({ ...value, keyword: event.target.value })} maxLength={200} placeholder="e.g. Operational" />
          </label>
          <label>
            TLS warning threshold
            <div className="input-suffix">
              <input type="number" min={1} max={90} value={value.certificateWarningDays} onChange={(event) => setValue({ ...value, certificateWarningDays: Number(event.target.value) })} />
              <span>days</span>
            </div>
          </label>
          {testMessage && <p className="test-result">{testMessage}</p>}
          <div className="dialog-actions">
            <button
              className="button button-secondary"
              type="button"
              onClick={async () => setTestMessage(await onTest(value))}
            >
              <FlaskConical size={16} /> Test now
            </button>
            <button className="button button-primary" disabled={busy}>Save monitor</button>
          </div>
        </form>
      </section>
    </div>
  );
}
