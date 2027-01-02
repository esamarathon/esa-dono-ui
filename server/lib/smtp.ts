/**
 * TLS options for both mailers. Without `requireTLS`, nodemailer sends in clear
 * text when a relay does not offer STARTTLS. `SMTP_ALLOW_PLAINTEXT=true` is the
 * way out for a local relay.
 */
export function smtpTls(
  secure: boolean,
  env: Record<string, string | undefined> = process.env,
): { secure: boolean; requireTLS: boolean } {
  return { secure, requireTLS: !secure && env.SMTP_ALLOW_PLAINTEXT !== 'true' };
}
