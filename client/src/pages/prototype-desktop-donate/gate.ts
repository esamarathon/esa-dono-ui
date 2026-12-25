// PROTOTYPE — THROWAWAY (#576). Is the prototype on in this tab? Always false in production.
const KEY = 'proto576';

export function prototypeOn(search: string): boolean {
  if (!import.meta.env.DEV) return false;
  const variant = new URLSearchParams(search).get('variant');
  if (variant === 'off') {
    sessionStorage.removeItem(KEY);
    return false;
  }
  return variant !== null || sessionStorage.getItem(KEY) !== null;
}
