import { connect } from "node:tls";

export interface CertificateInspector {
  inspect(url: string): Promise<string>;
}

export class NodeTlsCertificateInspector implements CertificateInspector {
  inspect(value: string): Promise<string> {
    const url = new URL(value);
    if (url.protocol !== "https:") throw new Error("TLS inspection requires HTTPS");

    return new Promise((resolve, reject) => {
      const socket = connect(
        {
          host: url.hostname,
          port: Number(url.port || 443),
          servername: url.hostname,
          rejectUnauthorized: true,
          timeout: 10_000,
        },
        () => {
          const certificate = socket.getPeerCertificate();
          socket.end();
          if (!certificate.valid_to) {
            reject(new Error("Peer certificate did not include an expiry date"));
            return;
          }
          resolve(new Date(certificate.valid_to).toISOString());
        },
      );
      socket.once("timeout", () => {
        socket.destroy();
        reject(new Error("TLS inspection timed out"));
      });
      socket.once("error", reject);
    });
  }
}

