import { Radar, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { SiteInput } from "../lib/api";

interface SiteDialogProps {
  initial?: SiteInput;
  busy?: boolean;
  error?: string;
  onClose(): void;
  onSubmit(input: SiteInput): Promise<void>;
}

const emptySite: SiteInput = {
  name: "",
  primaryUrl: "https://",
  certificateWarningDays: 14,
  sandboxHosts: [],
  discoveryEnabled: true,
};

export function SiteDialog({ initial = emptySite, busy, error, onClose, onSubmit }: SiteDialogProps) {
  const [value, setValue] = useState(initial);

  async function submit(event: FormEvent) {
    event.preventDefault();
    await onSubmit(value);
  }

  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="site-dialog-title">
        <button className="icon-button dialog-close" onClick={onClose} aria-label="Close dialog"><X /></button>
        <p className="eyebrow">New site</p>
        <h2 id="site-dialog-title">Map the surface.</h2>
        <p>Beacon checks the primary URL immediately, then safely discovers public endpoints without submitting forms or mutating data.</p>
        <form onSubmit={submit} className="monitor-form">
          <label>
            Display name
            <input value={value.name} onChange={(event) => setValue({ ...value, name: event.target.value })} required maxLength={80} placeholder="Acme Storefront" />
          </label>
          <label>
            Website address
            <input type="url" value={value.primaryUrl} onChange={(event) => setValue({ ...value, primaryUrl: event.target.value })} required />
          </label>
          <label>
            TLS warning threshold
            <div className="input-suffix">
              <input type="number" min={1} max={90} value={value.certificateWarningDays} onChange={(event) => setValue({ ...value, certificateWarningDays: Number(event.target.value) })} />
              <span>days</span>
            </div>
          </label>
          <label className="check-line">
            <input type="checkbox" checked={value.discoveryEnabled} onChange={(event) => setValue({ ...value, discoveryEnabled: event.target.checked })} />
            <span><strong>Discover public endpoints</strong><small>Read-only, same-origin GET/HEAD/OPTIONS checks.</small></span>
          </label>
          {error && <p className="form-error">{error}</p>}
          <div className="dialog-actions dialog-actions-end">
            <button className="button button-primary" disabled={busy}><Radar size={16} /> Save site and scan</button>
          </div>
        </form>
      </section>
    </div>
  );
}

