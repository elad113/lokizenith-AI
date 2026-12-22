# LokiBot

Open **More → LokiBot**. Choose Lumi, Pip or Moss, or add a bot. Select the header name to edit its shape, hat, color, skills and preferences. Use the plus next to Groups to form a team. Named mentions select participants. Without mentions each bot gets the same request, then the first participant reads their answers for one synthesis. The status cycles every two seconds while multiple bots are active.

[Individual chat](individual.png) · [Group](group.png) · [Example conversation](conversation.png) · [Phone](mobile.png) · [Mobile group](mobile-group.png) · [Mascots](mascots.png) · [Customization](studio.png) · [Working status](coding.png)

Screenshots show the local page with a deterministic sample chat adapter. These are design previews. The shipped module calls the existing chat, vision, plugins and search engines. The three fur textures are original generated assets used on rounded mesh surfaces. Facial features and props render independently in Three.js. Devices without WebGL show static default thumbnails.

## Operation

* Use / for lookup plugins. Search and Shop request live web sources. Run your own checks on store prices and complete purchases yourself.
* A signed-in account keeps a revisioned workspace in the server-only Firestore collection `lz_lokibot` or in the configured local data directory. The client holds recent history in memory. Up to eight bots, sixteen groups, 250 messages and 720 KB per workspace are supported. Export conversations before clearing. Guest sessions are temporary.
* Clock schedules a prompt in the site's Routines system. Schedule results use the existing routine inbox. Cloud Run requires the existing scheduler or a continuously running instance for reliable ticks. Web chat work stops on close.
* The vault is encrypted browser-local text storage. Use a unique long passphrase. It cannot be reset or recovered. It is separate from chat and provider credentials. Unlock only on a trusted device. Closing without saving discards edits.
* The older shared computer route now requires working bubblewrap isolation in production. It reports unavailable if that fails. LokiBot never runs user commands on the web host.

## Connected accounts

1. In AgentMail verify `bots.lokizenith.com` using the provider's actual DNS records. Add the server credential `AGENTMAIL_API_KEY` using the deployment secret manager. Do not put provider secrets in web code. Each signed-in user explicitly chooses one unique mailbox handle; every saved bot of that user shares the resulting address. No mailbox is created just by signing in or registering. Legacy users with multiple inboxes choose one existing address without deleting others. Mail actions include list, read, draft a reply with explicit consent and review before sending. The app limits outgoing mail to 30 requests per account per rolling day.
2. In E2B enable the desktop template with pausing and set provider budget and concurrency limits. Bind `E2B_API_KEY` on the server. Verify egress to E2B API and sandbox endpoints. A connected user explicitly creates a desktop per bot. The computer uses internet egress, secure access and private ingress, with pause on timeout. Provider billing and retention apply. A static screenshot refreshes on actions or manual refresh. Check the screen before sharing it with the vision model. Terminal and mouse control are separate from chat. Revoke unused resources through the provider consoles.
3. Set `LOKIBOT_USERS` to a comma-separated list of immutable user IDs entitled to connected services. An explicit `*` enables these billable services for all signed-in users. Start with test accounts. Redeploy via the site's normal review process.
4. Verify creation, reconnect after pause, cross-account denial, mail delivery to an address you control, and cleanup with the real providers before production rollout. Local integration checks exercise disconnected states and do not spend provider funds.

Run `node --import tsx --test scripts/lokibot-test.mjs` and `npm run build` at the repository root. For the source review and known differences see [research](../lokibot-research.md).
