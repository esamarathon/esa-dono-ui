import { useEffect, useState } from 'react';
import {
  getDestinations,
  createDestination,
  updateDestination,
  rotateDestinationSecret,
  deleteDestination,
  getDestinationDeliveries,
  testDestination,
  requeueDelivery,
  requeueFailedDeliveries,
} from '../../api/admin';
import Modal from '../../components/Modal';
import LoadingSpinner from '../../components/LoadingSpinner';
import StatusBadge from '../../components/StatusBadge';
import {
  apiErrorMessage,
  type WebhookDelivery,
  type WebhookEndpoint,
  type WebhookMessageType,
} from '../../types';

const WEBHOOK_MESSAGE_TYPES = [
  'donation.created',
  'donation.moderated',
  'donation.hidden',
  'donation.unhidden',
  'incentive.created',
  'incentive.enabled',
  'incentive.disabled',
  'incentive.value_changed',
] as const satisfies readonly WebhookMessageType[];

interface WebhookForm {
  destination_type: 'HTTP' | 'RABBITMQ';
  payload_format: 'NATIVE' | 'TILTIFY';
  url: string;
  secret: string;
  event_types: WebhookMessageType[];
  verify_ssl: boolean;
  description: string;
  amqp_url: string;
  amqp_exchange: string;
  amqp_routing_key: string;
}

const EMPTY_FORM: WebhookForm = {
  destination_type: 'HTTP',
  payload_format: 'NATIVE',
  url: '',
  secret: '',
  event_types: [],
  verify_ssl: true,
  description: '',
  amqp_url: '',
  amqp_exchange: '',
  amqp_routing_key: '',
};

export default function AdminWebhooks() {
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<WebhookEndpoint | 'create' | null>(null);
  const [form, setForm] = useState<WebhookForm>(EMPTY_FORM);
  const [secretVisible, setSecretVisible] = useState(false);
  // #127: a new secret is disclosed once (create/rotate) for copying.
  const [disclosedSecret, setDisclosedSecret] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [, setTestLoading] = useState(false);

  const reload = () => getDestinations().then((r) => setEndpoints(r));
  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, []);

  const loadDeliveries = async (id: string) => {
    setDeliveriesLoading(true);
    try {
      const r = await getDestinationDeliveries(id);
      setDeliveries(r.deliveries);
    } finally {
      setDeliveriesLoading(false);
    }
  };

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setSecretVisible(false);
    setError('');
    setModal('create');
  };

  const openEdit = (ep: WebhookEndpoint) => {
    setForm({
      destination_type: ep.destination_type,
      payload_format: ep.payload_format ?? 'NATIVE',
      url: ep.url,
      // #127: the secret is never returned; edits cannot change it (use rotate).
      secret: '',
      event_types: ep.event_types as WebhookMessageType[],
      verify_ssl: ep.verify_ssl,
      description: ep.description ?? '',
      amqp_url: ep.amqp_url ?? '',
      amqp_exchange: ep.amqp_exchange ?? '',
      amqp_routing_key: ep.amqp_routing_key ?? '',
    });
    setSecretVisible(false);
    setError('');
    setModal(ep);
  };

  const toggleMessageType = (t: WebhookMessageType) => {
    setForm((f) => ({
      ...f,
      event_types: f.event_types.includes(t)
        ? f.event_types.filter((x) => x !== t)
        : [...f.event_types, t],
    }));
  };

  const isTiltify = form.destination_type === 'RABBITMQ' && form.payload_format === 'TILTIFY';

  const setDestinationType = (destination_type: 'HTTP' | 'RABBITMQ') => {
    setForm((f) => ({
      ...f,
      destination_type,
      // HTTP is always NATIVE, so a switch back to HTTP never keeps TILTIFY.
      payload_format: destination_type === 'HTTP' ? 'NATIVE' : f.payload_format,
    }));
  };

  const setPayloadFormat = (payload_format: 'NATIVE' | 'TILTIFY') => {
    setForm((f) => ({
      ...f,
      payload_format,
      // The Tiltify format requires an exchange; default it when left blank.
      amqp_exchange: payload_format === 'TILTIFY' && !f.amqp_exchange ? 'tiltify' : f.amqp_exchange,
    }));
  };

  const handleSave = async () => {
    setError('');
    try {
      if (modal === 'create') {
        const created = await createDestination({
          destination_type: form.destination_type,
          payload_format: form.payload_format,
          url: form.url || undefined,
          secret: form.secret || undefined,
          event_types: form.event_types,
          verify_ssl: form.verify_ssl,
          description: form.description || undefined,
          amqp_url: form.amqp_url || undefined,
          amqp_exchange: form.amqp_exchange || undefined,
          amqp_routing_key: form.amqp_routing_key || undefined,
        });
        setDisclosedSecret(created.secret);
        setForm(EMPTY_FORM);
      } else if (modal) {
        await updateDestination(modal.id, {
          destination_type: form.destination_type,
          payload_format: form.payload_format,
          url: form.url || undefined,
          event_types: form.event_types,
          verify_ssl: form.verify_ssl,
          description: form.description || undefined,
          amqp_url: form.amqp_url || undefined,
          amqp_exchange: form.amqp_exchange || undefined,
          amqp_routing_key: form.amqp_routing_key || undefined,
        });
      }
      await reload();
      setModal(null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Save failed'));
    }
  };

  const handleRotate = async (id: string) => {
    if (!confirm('Rotate the secret? The old secret will stop working immediately.')) return;
    try {
      const rotated = await rotateDestinationSecret(id);
      setDisclosedSecret(rotated.secret);
      await reload();
    } catch (e) {
      alert(apiErrorMessage(e, 'Rotate failed'));
    }
  };

  const handleToggleActive = async (ep: WebhookEndpoint) => {
    try {
      await updateDestination(ep.id, { is_active: !ep.is_active });
      await reload();
    } catch (e) {
      alert(apiErrorMessage(e, 'Update failed'));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this Destination? This cannot be undone.')) return;
    try {
      await deleteDestination(id);
      await reload();
    } catch (e) {
      alert(apiErrorMessage(e, 'Delete failed'));
    }
  };

  const handleTest = async (id: string) => {
    setTestLoading(true);
    try {
      await testDestination(id);
      alert('Test ping queued. It is delivered within a few seconds; check the delivery log.');
    } catch (e) {
      alert(apiErrorMessage(e, 'Test failed'));
    } finally {
      setTestLoading(false);
    }
  };

  const handleRequeue = async (deliveryId: string) => {
    if (!expandedId) return;
    try {
      await requeueDelivery(expandedId, deliveryId);
      await loadDeliveries(expandedId);
    } catch (e) {
      alert(apiErrorMessage(e, 'Requeue failed'));
    }
  };

  const handleRequeueFailed = async () => {
    if (!expandedId) return;
    try {
      const r = await requeueFailedDeliveries(expandedId);
      alert(
        `Requeued ${r.requeued} deliveries.` +
          (r.skipped_unbuilt
            ? ` ${r.skipped_unbuilt} FAILED row(s) were never built and cannot be resent.`
            : ''),
      );
      await loadDeliveries(expandedId);
    } catch (e) {
      alert(apiErrorMessage(e, 'Requeue failed'));
    }
  };

  const handleExpand = async (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
    } else {
      setExpandedId(id);
      loadDeliveries(id);
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-6">
        <h1 className="font-display text-4xl uppercase">webhooks</h1>
        <button onClick={openCreate} className="btrl-button">
          + new destination
        </button>
      </div>

      {endpoints.length === 0 && (
        <p className="text-off-white/55 font-data text-sm">
          No Destinations configured. Create one to start receiving webhook messages.
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ background: 'var(--row-alt)' }}>
              {['type', 'message types', 'ssl', 'active', 'actions'].map((h) => (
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
            {endpoints.map((ep) => (
              <>
                <tr key={ep.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm uppercase text-off-white/70">
                        {ep.destination_type === 'RABBITMQ'
                          ? `MQ ${ep.amqp_routing_key ?? ''}`
                          : 'HTTP'}
                      </span>
                      {ep.payload_format === 'TILTIFY' && (
                        <span
                          className="font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm"
                          style={{
                            background: 'var(--accent-tint)',
                            color: 'var(--accent-text)',
                          }}
                        >
                          Tiltify
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-xs text-off-white/55 break-all">
                      {ep.destination_type === 'RABBITMQ'
                        ? (ep.amqp_url ?? 'no AMQP URL configured')
                        : ep.url}
                    </p>
                    <p className="font-data text-xs text-off-white/55">
                      {ep.has_secret ? 'secret set' : 'no secret set'}
                    </p>
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap gap-1">
                      {ep.event_types.map((t) => (
                        <span
                          key={t}
                          className="font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm"
                          style={{ background: 'var(--info-tint-strong)', color: 'var(--text)' }}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-2 font-mono text-sm text-off-white/55">
                    {ep.verify_ssl ? 'yes' : 'no'}
                  </td>
                  <td className="px-4 py-2">
                    <StatusBadge active={ep.is_active} />
                  </td>
                  <td className="px-4 py-2 flex gap-2 flex-wrap">
                    <button
                      onClick={() => openEdit(ep)}
                      className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                    >
                      edit
                    </button>
                    <button
                      onClick={() => handleRotate(ep.id)}
                      className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                    >
                      rotate
                    </button>
                    <button
                      onClick={() => handleToggleActive(ep)}
                      className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                    >
                      {ep.is_active ? 'pause' : 'resume'}
                    </button>
                    <button
                      onClick={() => handleTest(ep.id)}
                      className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                    >
                      test
                    </button>
                    <button
                      onClick={() => handleExpand(ep.id)}
                      className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                    >
                      {expandedId === ep.id ? 'hide log' : 'log'}
                    </button>
                    <button
                      onClick={() => handleDelete(ep.id)}
                      className="font-mono text-sm tracking-wider uppercase hover:text-off-white"
                      style={{ color: 'var(--danger-text)' }}
                    >
                      delete
                    </button>
                  </td>
                </tr>
                {expandedId === ep.id && (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-3"
                      style={{ background: 'rgb(var(--ink-rgb) / 0.2)' }}
                    >
                      {deliveriesLoading ? (
                        <p className="text-off-white/55 text-sm font-data">Loading...</p>
                      ) : deliveries.length === 0 ? (
                        <p className="text-off-white/55 text-sm font-data">No deliveries yet.</p>
                      ) : (
                        <>
                          {deliveries.some((d) => d.status === 'FAILED') && (
                            <div className="flex items-center gap-3 mb-2">
                              <button
                                onClick={handleRequeueFailed}
                                className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                              >
                                requeue all failed
                              </button>
                              <span className="text-off-white/55 text-xs font-data">
                                Requeued messages are re-sent at their original queue position.
                              </span>
                            </div>
                          )}
                          <table className="w-full text-xs">
                            <thead>
                              <tr>
                                {[
                                  'seq',
                                  'event',
                                  'status',
                                  'attempts',
                                  'next attempt',
                                  'last code',
                                  'last error',
                                  '',
                                ].map((h) => (
                                  <th
                                    key={h}
                                    className="text-left px-2 py-1 font-mono text-off-white/55 uppercase"
                                  >
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {deliveries.map((d) => (
                                <tr key={d.id} style={{ borderTop: '1px solid var(--border)' }}>
                                  <td className="px-2 py-1 font-data text-off-white">{d.seq}</td>
                                  <td className="px-2 py-1 font-mono text-off-white/55">
                                    {d.event_type}
                                  </td>
                                  <td className="px-2 py-1">
                                    <span
                                      className="font-mono text-sm uppercase"
                                      style={{
                                        color:
                                          d.status === 'SUCCESS'
                                            ? 'var(--ok-text)'
                                            : d.status === 'FAILED'
                                              ? 'var(--danger-text)'
                                              : 'var(--text)',
                                      }}
                                    >
                                      {d.status}
                                    </span>
                                  </td>
                                  <td className="px-2 py-1 font-data text-off-white/55">
                                    {d.attempts}
                                  </td>
                                  <td className="px-2 py-1 font-data text-off-white/55">
                                    {d.status === 'PENDING'
                                      ? new Date(d.next_attempt_at).toLocaleTimeString()
                                      : '—'}
                                  </td>
                                  <td className="px-2 py-1 font-data text-off-white/55">
                                    {d.last_status_code ?? '—'}
                                  </td>
                                  <td className="px-2 py-1 font-data text-off-white/55 max-w-xs truncate">
                                    {d.last_error ?? '—'}
                                  </td>
                                  <td className="px-2 py-1">
                                    {d.status === 'FAILED' && (
                                      <button
                                        onClick={() => handleRequeue(d.id)}
                                        title="Re-send at its original queue position"
                                        className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
                                      >
                                        requeue
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </>
                      )}
                    </td>
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>
      </div>

      {disclosedSecret && (
        <Modal title="copy destination secret" onClose={() => setDisclosedSecret(null)}>
          <p className="font-data text-sm mb-3">
            Copy this secret now. It will not be shown again after you close this dialog.
          </p>
          <input
            aria-label="Destination secret"
            className="w-full px-3 py-2 text-sm font-mono mb-3"
            readOnly
            value={disclosedSecret}
            onFocus={(e) => e.target.select()}
          />
          <button onClick={() => setDisclosedSecret(null)} className="btrl-button">
            done
          </button>
        </Modal>
      )}

      {modal && (
        <Modal
          title={modal === 'create' ? 'new destination' : 'edit destination'}
          onClose={() => setModal(null)}
        >
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-2 text-off-white">
              Destination type
            </label>
            <select
              className="w-full px-3 py-2 text-sm"
              value={form.destination_type}
              onChange={(e) => setDestinationType(e.target.value as 'HTTP' | 'RABBITMQ')}
            >
              <option value="HTTP">HTTP</option>
              <option value="RABBITMQ">RabbitMQ</option>
            </select>
          </div>

          {form.destination_type === 'RABBITMQ' && (
            <div className="mb-3">
              <label className="block font-data font-bold text-sm mb-2 text-off-white">
                Payload format
              </label>
              <select
                aria-label="Payload format"
                className="w-full px-3 py-2 text-sm"
                value={form.payload_format}
                onChange={(e) => setPayloadFormat(e.target.value as 'NATIVE' | 'TILTIFY')}
              >
                <option value="NATIVE">Native</option>
                <option value="TILTIFY">Tiltify-compatible</option>
              </select>
              {isTiltify && (
                <p className="text-xs text-off-white/40 mt-1">
                  Tiltify-compatible: sends bare Tiltify-style donation and totals messages for
                  kollekt and the stream overlay. Routing keys are computed per channel
                  (&lt;channel-slug&gt;.donation, &lt;slug&gt;.fact.updated); message types and
                  routing key are ignored.
                </p>
              )}
            </div>
          )}

          {form.destination_type === 'HTTP' ? (
            <div className="mb-3">
              <label className="block font-data font-bold text-sm mb-1 text-off-white">URL *</label>
              <input
                type="url"
                className="w-full px-3 py-2 text-sm"
                placeholder="https://example.com/webhook"
                value={form.url}
                onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
              />
            </div>
          ) : (
            <>
              <div className="mb-3">
                <label className="block font-data font-bold text-sm mb-1 text-off-white">
                  AMQP URL *
                </label>
                <input
                  type="text"
                  className="w-full px-3 py-2 text-sm font-mono"
                  placeholder="amqps://user:pass@rabbitmq.example.com:5671/vhost"
                  value={form.amqp_url}
                  onChange={(e) => setForm((f) => ({ ...f, amqp_url: e.target.value }))}
                />
                <p className="text-xs text-off-white/40 mt-1">
                  Credentials embedded in URL, stored in DB. The stored password is shown as ****:
                  keep it to preserve the stored password, or replace it with a new one.
                </p>
              </div>
              <div className="mb-3">
                <label className="block font-data font-bold text-sm mb-1 text-off-white">
                  Exchange
                </label>
                <input
                  type="text"
                  className="w-full px-3 py-2 text-sm"
                  placeholder="(default exchange)"
                  value={form.amqp_exchange}
                  onChange={(e) => setForm((f) => ({ ...f, amqp_exchange: e.target.value }))}
                />
              </div>
              {!isTiltify && (
                <div className="mb-3">
                  <label className="block font-data font-bold text-sm mb-1 text-off-white">
                    Routing key *
                  </label>
                  <input
                    type="text"
                    className="w-full px-3 py-2 text-sm"
                    placeholder="my.queue.name"
                    value={form.amqp_routing_key}
                    onChange={(e) => setForm((f) => ({ ...f, amqp_routing_key: e.target.value }))}
                  />
                </div>
              )}
            </>
          )}

          {form.destination_type === 'HTTP' && (
            <>
              <div className="mb-3">
                <label className="flex items-center gap-2 font-data text-sm text-off-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.verify_ssl}
                    onChange={(e) => setForm((f) => ({ ...f, verify_ssl: e.target.checked }))}
                  />
                  Verify SSL certificate
                </label>
                <p className="text-xs text-off-white/40 mt-1">
                  Disable only if using a self-signed certificate in development.
                </p>
              </div>
              {modal === 'create' && (
                <div className="mb-3">
                  <label className="block font-data font-bold text-sm mb-2 text-off-white">
                    Secret
                  </label>
                  <div className="flex gap-2">
                    <input
                      type={secretVisible ? 'text' : 'password'}
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono"
                      placeholder="(auto-generated if blank)"
                      value={form.secret}
                      onChange={(e) => setForm((f) => ({ ...f, secret: e.target.value }))}
                    />
                    <button
                      type="button"
                      onClick={() => setSecretVisible((v) => !v)}
                      className="btrl-button-outline text-xs"
                    >
                      {secretVisible ? 'hide' : 'show'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {modal !== 'create' && (
            <p className="font-data text-sm text-off-white/55 mb-3">
              {modal.has_secret ? 'Secret set. Use rotate to replace it.' : 'No secret set.'}
            </p>
          )}

          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-2 text-off-white">
              Message types *
            </label>
            {isTiltify ? (
              <p className="text-xs text-off-white/40">
                Ignored for a Tiltify-compatible destination — routing keys are computed per
                channel.
              </p>
            ) : (
              <div className="grid min-[400px]:grid-cols-2 gap-2">
                {WEBHOOK_MESSAGE_TYPES.map((t) => (
                  <label
                    key={t}
                    className="flex items-center gap-2 font-data text-sm text-off-white cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={form.event_types.includes(t)}
                      onChange={() => toggleMessageType(t)}
                    />
                    {t}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">
              Description
            </label>
            <input
              type="text"
              className="w-full px-3 py-2 text-sm"
              placeholder="Optional note for this Destination"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </div>

          {error && (
            <p className="text-sm mb-3" style={{ color: 'var(--danger-text)' }}>
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={() => setModal(null)} className="btrl-button btrl-button-outline">
              cancel
            </button>
            <button
              onClick={handleSave}
              className="btrl-button"
              disabled={!isTiltify && form.event_types.length === 0}
            >
              save
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
