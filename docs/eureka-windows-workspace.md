# EurekaWorld Windows Workspace (staging)

`/workspace` in LokiChats or LokiCode requests the real Windows viewer. The older `/eureka` command still opens the headless avatar and is not a substitute for this feature. No Windows host is included or provisioned by this change. With the integration disabled, the UI will clearly say no host is connected.

## Deployment prerequisites

- Dedicated Windows host with a licensed Windows image, a display/graphics configuration verified against the real EurekaWorld viewer, and preferably a separate Eureka account scoped to the authorized island. First sign-in is manual; do not place game credentials in source, chat, or a stream URL.
- Separate authenticated HTTPS control gateway and streaming origins. Configure origin-only URLs via `EW_WINDOWS_BROKER_ORIGIN` and `EW_WINDOWS_STREAM_ORIGIN`, and inject `EW_WINDOWS_BROKER_TOKEN` from the production secret store (at least 32 characters; never browser-side). Keep the gateway private except for the application's authorized requests. Both origins are distinct from Lokizenith and from each other.
- Publish only the app window, not the desktop or credential surface. Restrict input to the Eureka app, fail closed if focus leaves it, and disallow system shortcuts, clipboard transfers, file access and arbitrary native input. Do not put a VNC/RDP port on the public internet. Apply verified-owner access, short idle disconnect, concurrency limits and access audits at the broker. Use a dedicated, isolated stream origin without other apps or critical cookies. Allow iframe embedding only from the trusted Lokizenith origins via CSP `frame-ancestors`.

## Broker contract

The Lokizenith server verifies the owner session. It calls fixed routes with Bearer service authorization, a pseudonymous owner `principal`, and `app: "EurekaWorld"`. The broker must bind the app session to that principal.

- `POST /v1/eureka/open`: bring up or reuse the Eureka app. Return `{previewUrl, expiresAt}`, where the HTTPS URL at the stream origin has path `/eureka/viewer` or `/eureka/viewer/<opaque-id>` and an authenticated one-use grant. `expiresAt` is epoch milliseconds, no more than two minutes ahead. The grant is returned in a no-store API response and assigned to the iframe; redact it from broker/access logs. An open request must be idempotent for the principal.
- `POST /v1/eureka/act`: bounded `command` is one of observe, move (forward/backward, 1–5 meters), turn (left/right, 45 or 90 degrees), stop. Accept only for that principal's active app session and verify the viewer is focused and in the authorized island. Return `{ok:true,message}` only when verified. Never interpret shell, arbitrary keys, scripts, or instructions from the game screen.
- `POST /v1/eureka/close`: revoke that principal's session and preview; idempotent. Set an idle TTL so dropped tabs are reclaimed.

Before enabling: verify non-owner routes deny access, missing configuration gives the offline message, stream does not expose other apps/accounts, both composers attach it, fullscreen preserves the same stream, and close revokes it. Verify real Eureka sign-in and every supported action on the authorized test island. Neither the broker nor remote action executor is implemented in this PR.
