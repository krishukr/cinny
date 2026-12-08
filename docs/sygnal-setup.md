# Deploy a Sygnal gateway for Cinny Web Push

**Already have a working gateway?** Keep its notify URL, app ID and VAPID key pair. A Cinny upgrade or an isolated test site does not require a new gateway or new keys. See [Cinny Web Push](web-push.md) for migration and acceptance tests. The files in [`sygnal/`](sygnal/) are examples for **new self-hosted gateways**, not the fork's live gateway configuration.

## 1. Prepare a host and keys

Use a host with Docker Compose, a public DNS name and inbound ports 80 and 443 for Caddy's automatic HTTPS. The homeserver must be able to reach the public HTTPS URL. Sygnal itself stays on the Compose network. If you already have a TLS reverse proxy, you can use it instead and forward `/_matrix/push/v1/notify` to Sygnal. If you use Cloudflare DNS, the example assumes a DNS-only record for Caddy to obtain a certificate directly; for a proxied record and DNS challenges, follow [Caddy's Cloudflare module instructions](https://github.com/caddy-dns/cloudflare) and inject the token only at runtime.

Copy `sygnal/{compose.yaml,Caddyfile,sygnal.yaml}` into a private deployment directory outside the Git checkout. Replace `sygnal.example.com` in the Caddyfile and the contact email in `sygnal.yaml`. Pick an app ID and set the same value in `sygnal.yaml` and Cinny. The sample uses `com.example.cinny.web` throughout.

For a **new** gateway, in that deployment directory generate a P-256 key pair as described in [Sygnal's Web Push guide](https://github.com/element-hq/sygnal/blob/v0.17.0/docs/applications.md#webpush). Either run `vapid --gen --applicationServerKey` in Sygnal's Python environment and copy the printed application server key, or use OpenSSL:

```sh
umask 077
openssl ecparam -name prime256v1 -genkey -noout -out private_key.pem
openssl ec -in private_key.pem -pubout -outform DER | tail -c 65 | base64 | tr '/+' '_-' | tr -d '=[:space:]'
```

The output is the URL-safe `vapidPublicKey` for the frontend. For an **existing** private key, run only the second command and compare the derived public key with the deployed `config.json`. A different key invalidates reuse of existing subscriptions. Never paste a private key or a deployment `.env` into Git, frontend config, logs, or an image. The example uses published images and mounts configuration and the private key read-only at runtime; there is no build context or `COPY .env`.

## 2. Start the gateway

The example pins [Sygnal v0.17.0](https://github.com/element-hq/sygnal/releases/tag/v0.17.0) using its [published Docker Hub image](https://hub.docker.com/r/matrixdotorg/sygnal/tags). Keep a version you have tested; the existing fork gateway does not need to change versions for Cinny migration. The endpoint allowlist in `sygnal.yaml` restricts outgoing Web Push requests to browser push services. Check it against the browser services you support before changing it; do not remove it just to diagnose a missing notification.

```sh
docker compose config --quiet
docker compose up -d
docker compose ps
```

Check that both services start, Sygnal reports healthy and Caddy serves the public hostname with a valid certificate. If you inspect logs, do not copy subscription endpoints, keys, or payloads into issue reports.

## 3. Point Cinny to the gateway

Set this in the `config.json` served by Cinny, using your own hostname, key and app ID:

```json
{
  "pushNotificationDetails": {
    "pushNotifyUrl": "https://sygnal.example.com/_matrix/push/v1/notify",
    "vapidPublicKey": "REPLACE_WITH_YOUR_APPLICATION_SERVER_KEY",
    "webPushAppID": "com.example.cinny.web"
  }
}
```

The `webPushAppID` must exactly match the key under `apps:` in `sygnal.yaml`. Deploy Cinny over HTTPS and use a test account to enable **Background Notifications** under **Settings → Notifications → System**. Test with the app closed. Setting these fields does not automatically opt in new accounts, and removing them does not delete registrations that already exist.
