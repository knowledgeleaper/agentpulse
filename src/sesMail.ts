import { type AwsCredentials, signJsonPost } from './awsSigV4.ts';

export interface MailMessage { to: string; subject: string; html: string; text: string; headers?: Record<string, string> }
export interface Mailer { send(message: MailMessage): Promise<void> }

export interface SesConfig extends AwsCredentials { from: string }

export function sesConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SesConfig | null {
  const region = env.AGENTPULSE_SES_REGION?.trim();
  const accessKeyId = env.AGENTPULSE_SES_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AGENTPULSE_SES_SECRET_ACCESS_KEY?.trim();
  const from = env.AGENTPULSE_MAIL_FROM?.trim();
  if (!region || !accessKeyId || !secretAccessKey || !from) return null;
  return { region, accessKeyId, secretAccessKey, from };
}

export class SesMailer implements Mailer {
  private readonly config: SesConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: SesConfig, fetcher: typeof fetch = fetch) {
    this.config = config;
    this.fetcher = fetcher;
  }

  async send(m: MailMessage): Promise<void> {
    const body = JSON.stringify({
      FromEmailAddress: this.config.from,
      Destination: { ToAddresses: [m.to] },
      Content: {
        Simple: {
          Subject: { Data: m.subject, Charset: 'UTF-8' },
          Body: { Text: { Data: m.text, Charset: 'UTF-8' }, Html: { Data: m.html, Charset: 'UTF-8' } },
          Headers: Object.entries(m.headers ?? {}).map(([Name, Value]) => ({ Name, Value })),
        },
      },
    });
    const url = `https://email.${this.config.region}.amazonaws.com/v2/email/outbound-emails`;
    const signed = signJsonPost(this.config, 'ses', url, body);
    const res = await this.fetcher(signed.url, { method: 'POST', headers: signed.headers, body: signed.body, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`SES ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}

export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer | null {
  const config = sesConfigFromEnv(env);
  return config ? new SesMailer(config) : null;
}
