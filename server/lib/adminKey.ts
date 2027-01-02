/**
 * Stops a production start with the placeholder key that older `.env.example`
 * files and the local scripts use: everyone can read it in this repository.
 */
export function assertStaffKeys(env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  for (const name of ['ADMIN_API_KEY', 'MODERATOR_API_KEY'])
    if (env[name]?.trim() === 'change-me')
      throw new Error(`${name} is still "change-me". Set a secret value, then start again.`);
}
