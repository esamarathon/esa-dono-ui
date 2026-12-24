# Consumer end-to-end stack

A local stack to run [`docs/integration-testing.md`](../../docs/integration-testing.md)
against the real consumers: esa-dono-ui (backend + frontend), RabbitMQ, Kollekt (API +
PostgreSQL) and the esa-layouts-v2 overlay. It is a manual stack, not an assertion suite. For
the scripted stack and the incentive matrix, use
[`tests/e2e-harness/`](../e2e-harness/README.md).

Verified on 2026-12-18 with esa-dono-ui `dev` `1131e28`, Kollekt `master` `b69dcd8` and
esa-layouts-v2 `689d1c5`. That run used the settings below on plain containers with host
networking; this Compose file is their bridge-network form and has not been run as Compose.

## Layout

Clone the consumers next to this repository; the Compose file builds them from there
(override with `KOLLEKT_BUILD_CONTEXT` / `OVERLAY_BUILD_CONTEXT`):

```
esa/
├── esa-dono-ui/
├── kollekt/
└── esa-layouts-v2/
```

Check out the consumer revisions you are testing; integration-testing.md asks you to pin them.

## Run

All ports are published on 127.0.0.1. Run from the repository root.

```bash
# 1. Start esa-dono-ui, RabbitMQ and Kollekt. The backend migrates its database on start.
echo "ADMIN_API_KEY=$(openssl rand -hex 16)" > tests/e2e/.env
C="docker compose --env-file tests/e2e/.env -p esa-dono-e2e -f tests/e2e/docker-compose.e2e.yml"
$C --profile with-kollekt up -d --build

# 2. Create an Event, two Channels and the Destination (admin API, or the admin UI).
KEY=$(sed -n 's/^ADMIN_API_KEY=//p' tests/e2e/.env)
api() { curl -s -H "Authorization: Bearer key_admin_$KEY" -H 'Content-Type: application/json' \
  -X "$1" "http://127.0.0.1:3001/api$2" -d "$3"; }
EV=$(api POST /admin/events '{"name":"E2E Event","slug":"e2e-event"}' | jq -r .id)
C1=$(api POST /admin/channels "{\"name\":\"E2E Stream 1\",\"slug\":\"e2e-stream-1\",\"event_id\":\"$EV\",\"is_active\":true}" | jq -r .id)
C2=$(api POST /admin/channels "{\"name\":\"E2E Stream 2\",\"slug\":\"e2e-stream-2\",\"event_id\":\"$EV\",\"is_active\":true}" | jq -r .id)
api PUT /admin/events/$EV "{\"primary_channel_id\":\"$C1\",\"is_active\":true}"
api POST /admin/destinations '{"destination_type":"RABBITMQ","payload_format":"TILTIFY","amqp_url":"amqp://esa:esa-e2e@rabbitmq:5672/e2e","description":"e2e"}'

# 3. Write the overlay config from the example, then start the overlay.
sed -e "s/EVENT_SLUG/e2e-event/; s/EVENT_ID/$EV/" \
    -e "s/CHANNEL_1_SLUG/e2e-stream-1/; s/CHANNEL_1_ID/$C1/" \
    -e "s/CHANNEL_2_SLUG/e2e-stream-2/; s/CHANNEL_2_ID/$C2/" \
    tests/e2e/overlay-cfg/esa-layouts-v2.example.json > tests/e2e/overlay-cfg/esa-layouts-v2.json
$C --profile with-kollekt --profile with-overlay up -d --build overlay
```

Then create incentives (`POST /admin/rewards`, `/admin/polls`, `/admin/targets`; leave out
`channel_id` for a shared one) and trigger donations with `POST /admin/simulate-donation`
(see [`docs/simulating-donations.md`](../../docs/simulating-donations.md)). A donation with
incentives needs a pledge: `POST /pledge` returns 409 with the corrected `plan`; resubmit with
that plan, then simulate a donation with its `pledge_token`.

`.env` holds the admin key, `overlay-cfg/esa-layouts-v2.json` the run's ids; neither is
committed. If you change `RABBITMQ_USER`, `RABBITMQ_PASS` or `RABBITMQ_VHOST`, change them in
the Destination URL and the overlay config too.

## Where to look

| Evidence                 | How                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Delivery log             | `GET /api/admin/destinations/:id/deliveries`                                                                                 |
| Kollekt state            | `docker exec esa-kollekt-db psql -U postgres -d kollekt` (`"Campaigns"`, `"Donations"`, `"Rewards"`, `"Polls"`, `"Targets"`) |
| Kollekt sync errors      | `docker logs esa-kollekt` (`TiltifySyncJob` lines)                                                                           |
| Overlay donations/totals | Replicants `donationBar`, `donationTotal`, `donationTotalStream` in `/opt/nodecg/db/nodecg.sqlite3`                          |
| Overlay polls            | `tiltifyData` is not persisted; `/opt/nodecg/logs/tiltify-api-response-history/*.json` logs every API response it used       |
| Overlay dashboard        | http://127.0.0.1:9090                                                                                                        |

## Clean up

```bash
$C --profile with-kollekt --profile with-overlay down -v
rm tests/e2e/.env tests/e2e/overlay-cfg/esa-layouts-v2.json
```
