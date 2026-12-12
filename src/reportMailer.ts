import { type Mailer, mailerFromEnv } from './sesMail.ts';

let chosen: Mailer | null | undefined;

// Weekly reports are offered only when mail is configured; tests swap in a mailer that records instead of sending
export function reportMailer(): Mailer | null {
  if (chosen === undefined) chosen = mailerFromEnv();
  return chosen;
}

export function useReportMailer(mailer: Mailer | null | undefined): void {
  chosen = mailer;
}
