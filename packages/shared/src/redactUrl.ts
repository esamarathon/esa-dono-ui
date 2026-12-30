/** Query-string parameter names whose values are masked in logged URLs. */
const SENSITIVE_QUERY_PARAMS = ['token', 'api_key', 'key', 'access_token', 'code'];

/** What a redacted value is replaced with. */
export const REDACTED = '[REDACTED]';

/** The token in `/pledge/<token>` and `/api/pledge/<token>/…`; the preview routes have none. */
const PLEDGE_TOKEN = /(\/pledge\/)(?!default-(?:target|goal)\/)[^/?#]+/gi;

/**
 * Rewrites a path or URL for logs and traces: a pledge token in the path and the
 * values of sensitive query parameters become `[REDACTED]`. Everything else (other
 * params, order, encoding) is preserved byte-for-byte. `nginx.conf` applies the
 * same rule to its access log.
 */
export function redactUrl(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url.replace(PLEDGE_TOKEN, `$1${REDACTED}`);
  const path = url.slice(0, queryStart).replace(PLEDGE_TOKEN, `$1${REDACTED}`);
  const params = url
    .slice(queryStart + 1)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      const name = eq === -1 ? pair : pair.slice(0, eq);
      return SENSITIVE_QUERY_PARAMS.includes(name.toLowerCase()) ? `${name}=${REDACTED}` : pair;
    });
  return `${path}?${params.join('&')}`;
}
