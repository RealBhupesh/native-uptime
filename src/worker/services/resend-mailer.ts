import type { Alert } from "./monitor-runner";

export class ResendMailer {
  constructor(
    private readonly apiKey: string,
    private readonly to: string,
    private readonly from: string,
  ) {}

  async send(alert: Alert): Promise<void> {
    if (!this.apiKey || !this.to || !this.from) {
      console.warn("Email alert skipped because Resend is not configured", alert);
      return;
    }

    const isDown = alert.kind === "down";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: this.from,
        to: [this.to],
        subject: `${isDown ? "DOWN" : alert.kind === "recovery" ? "RECOVERED" : "TLS WARNING"}: ${alert.monitorName}`,
        text: `${alert.monitorName}\n${alert.monitorUrl}\n\n${alert.message}\n\n${alert.occurredAt}`,
      }),
    });

    if (!response.ok) {
      throw new Error(`Resend returned HTTP ${response.status}: ${await response.text()}`);
    }
  }

  async sendMessage(
    payload: { subject: string; text: string },
    options: { idempotencyKey: string },
  ): Promise<{ ok: boolean; status: number; error?: string }> {
    if (!this.apiKey || !this.to) return { ok: true, status: 204 };
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
        "idempotency-key": options.idempotencyKey,
      },
      body: JSON.stringify({
        from: this.from,
        to: [this.to],
        subject: payload.subject,
        text: payload.text,
      }),
    });
    return response.ok
      ? { ok: true, status: response.status }
      : { ok: false, status: response.status, error: await response.text() };
  }
}
