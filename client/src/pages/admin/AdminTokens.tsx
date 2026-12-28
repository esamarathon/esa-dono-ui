import { useEffect, useState } from 'react';
import { SERVICE_TOKEN_SCOPES, type ServiceToken, type ServiceTokenScope } from '@dono/shared';
import {
  listServiceTokens,
  createServiceToken,
  revokeServiceToken,
  rotateServiceToken,
} from '../../api/admin';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import { apiErrorMessage } from '../../types';

// Scope checkboxes grouped under their surface prefix (ADR-0016): the prefix is
// structural, and a scope of one surface never grants another surface's route.
const SCOPE_GROUP_PREFIXES = ['admin:', 'moderator:', 'feed:', 'metrics:'] as const;

const SCOPE_GROUPS = SCOPE_GROUP_PREFIXES.map((prefix) => ({
  prefix,
  scopes: SERVICE_TOKEN_SCOPES.filter((scope) => scope.startsWith(prefix)),
}));

interface TokenForm {
  name: string;
  scopes: ServiceTokenScope[];
  /** Date input value (YYYY-MM-DD); empty = never expires. */
  expiresAt: string;
}

const EMPTY_FORM: TokenForm = { name: '', scopes: [], expiresAt: '' };

export default function AdminTokens() {
  const [tokens, setTokens] = useState<ServiceToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<TokenForm>(EMPTY_FORM);
  // ADR-0016: the secret is disclosed once (create/rotate) for copying.
  const [disclosedSecret, setDisclosedSecret] = useState<string | null>(null);
  const [error, setError] = useState('');

  const reload = () => listServiceTokens().then((r) => setTokens(r));
  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, []);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setError('');
    setCreating(true);
  };

  const toggleScope = (scope: ServiceTokenScope) => {
    setForm((f) => ({
      ...f,
      scopes: f.scopes.includes(scope) ? f.scopes.filter((x) => x !== scope) : [...f.scopes, scope],
    }));
  };

  const handleCreate = async () => {
    setError('');
    try {
      const created = await createServiceToken({
        name: form.name.trim(),
        scopes: form.scopes,
        // Valid through the end of the chosen day, local time. A bare date parses
        // as midnight UTC, the start of the day.
        expires_at: form.expiresAt
          ? new Date(`${form.expiresAt}T23:59:59.999`).toISOString()
          : null,
      });
      setDisclosedSecret(created.secret);
      setForm(EMPTY_FORM);
      setCreating(false);
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Create failed'));
    }
  };

  const handleRotate = async (id: string) => {
    if (
      !window.confirm(
        'Rotate this Service token? The current secret stops working immediately. The new secret is shown once.',
      )
    ) {
      return;
    }
    try {
      const rotated = await rotateServiceToken(id);
      setDisclosedSecret(rotated.secret);
      await reload();
    } catch (e) {
      alert(apiErrorMessage(e, 'Rotate failed'));
    }
  };

  const handleRevoke = async (id: string) => {
    if (
      !window.confirm(
        'Revoke this Service token? It stops working immediately and cannot be used again.',
      )
    ) {
      return;
    }
    try {
      await revokeServiceToken(id);
      await reload();
    } catch (e) {
      alert(apiErrorMessage(e, 'Revoke failed'));
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">service tokens</h1>
        <button onClick={openCreate} className="btrl-button">
          + new service token
        </button>
      </div>

      {tokens.length === 0 && (
        <p className="text-off-white/55 font-data text-sm">
          No Service tokens yet. Create one for a machine consumer of this API.
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ background: 'var(--row-alt)' }}>
              {[
                'name',
                'scopes',
                'created by',
                'created at',
                'last used at',
                'expires at',
                'status',
                'actions',
              ].map((h) => (
                <th
                  key={h}
                  className="text-left px-4 py-2 font-mono text-sm tracking-wider uppercase text-off-white/55"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id} style={{ borderTop: '1px solid var(--border)' }}>
                <td className="px-4 py-2 font-data text-off-white">{t.name}</td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap gap-1">
                    {t.scopes.map((s) => (
                      <span
                        key={s}
                        className="font-mono text-xs px-2 py-0.5 rounded-sm"
                        style={{ background: 'var(--info-tint-strong)', color: 'var(--text)' }}
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-4 py-2 font-data text-xs text-off-white/70">{t.created_by}</td>
                <td className="px-4 py-2 font-data text-off-white/55">
                  {new Date(t.created_at).toLocaleString()}
                </td>
                <td className="px-4 py-2 font-data text-off-white/55">
                  {t.last_used_at ? new Date(t.last_used_at).toLocaleString() : 'never'}
                </td>
                <td className="px-4 py-2 font-data text-off-white/55">
                  {t.expires_at ? new Date(t.expires_at).toLocaleString() : 'never'}
                </td>
                <td className="px-4 py-2">
                  <span
                    className="font-data text-xs font-bold px-2 py-0.5 rounded-sm"
                    style={
                      t.revoked_at
                        ? { background: 'var(--danger-tint)', color: 'var(--danger-text)' }
                        : { background: 'var(--ok-tint)', color: 'var(--ok-text)' }
                    }
                  >
                    {t.revoked_at ? 'revoked' : 'active'}
                  </span>
                </td>
                <td className="px-4 py-2 flex gap-2 flex-wrap">
                  <button
                    onClick={() => handleRotate(t.id)}
                    disabled={!!t.revoked_at}
                    className="font-mono text-sm tracking-wider uppercase hover:text-off-white disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    rotate
                  </button>
                  <button
                    onClick={() => handleRevoke(t.id)}
                    disabled={!!t.revoked_at}
                    className="font-mono text-sm tracking-wider uppercase hover:text-off-white disabled:opacity-40 disabled:cursor-not-allowed"
                    style={{ color: 'var(--danger-text)' }}
                  >
                    revoke
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {disclosedSecret && (
        <Modal title="copy service token secret" onClose={() => setDisclosedSecret(null)}>
          <p className="font-data text-sm mb-3">
            Copy this Service token now. It is shown only once and cannot be recovered after you
            close this dialog. Send it as: Authorization: Bearer &lt;value&gt;.
          </p>
          <input
            aria-label="Service token secret"
            className="w-full px-3 py-2 text-sm font-mono mb-3"
            readOnly
            value={disclosedSecret}
            onFocus={(e) => e.target.select()}
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={() => navigator.clipboard?.writeText(disclosedSecret)}
              className="btrl-button btrl-button-outline"
            >
              copy
            </button>
            <button onClick={() => setDisclosedSecret(null)} className="btrl-button">
              done
            </button>
          </div>
        </Modal>
      )}

      {creating && (
        <Modal title="new service token" onClose={() => setCreating(false)}>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">Name *</label>
            <input
              type="text"
              className="w-full px-3 py-2 text-sm"
              placeholder="e.g. staging reconcile script"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>

          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-2 text-off-white">
              Scopes *
            </label>
            <p className="text-xs text-off-white/40 mb-2">
              Scopes are fixed at issue. To change them, revoke this Service token and create a new
              one.
            </p>
            {SCOPE_GROUPS.map(({ prefix, scopes }) => (
              <div key={prefix} className="mb-2">
                <p className="font-mono text-sm tracking-wider uppercase text-off-white/55 mb-1">
                  {prefix}
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {scopes.map((scope) => (
                    <label
                      key={scope}
                      className="flex items-center gap-2 font-mono text-sm text-off-white cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={form.scopes.includes(scope)}
                        onChange={() => toggleScope(scope)}
                      />
                      {scope}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">
              Expires at
            </label>
            <input
              type="date"
              className="w-full px-3 py-2 text-sm"
              value={form.expiresAt}
              onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))}
            />
            <p className="text-xs text-off-white/40 mt-1">
              Valid through the end of this day (your time). Leave empty to never expire.
            </p>
          </div>

          {error && (
            <p className="text-sm mb-3" style={{ color: 'var(--danger-text)' }}>
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={() => setCreating(false)} className="btrl-button btrl-button-outline">
              cancel
            </button>
            <button
              onClick={handleCreate}
              className="btrl-button"
              disabled={form.name.trim() === '' || form.scopes.length === 0}
            >
              create
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
