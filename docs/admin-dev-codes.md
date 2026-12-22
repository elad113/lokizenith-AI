# Admin Dev Codes
In the site's Codes screen, choose **Admin Dev Code**. This is separate from the existing token-credit DEV CODE tab. Normal public token-credit behavior and all existing owner-only Admin Panel checks are unchanged.

- The verified owner signs in with Google. Within 15 minutes, enter an existing user's verified account email and choose **Create Dev Code**. It grants read-only access to aggregate account and online counts. It never permits directory, user, provider, secret, admin-role, or legacy Admin Panel access. The one-time code is shown once; the owner shares it directly with the intended recipient. Do not paste it into chat or public logs.
- The recipient signs in to that exact account, opens **Admin Dev Code**, and redeems it within ten minutes. **Open Admin Overview** appears after successful redemption. No owner privilege or delegation is conferred.
- With a recent owner Google sign-in, **Revoke invitation or access** disables either a pending invitation or a redeemed grant for the verified account. Issuing a replacement pending code invalidates the previous code. An already-active grant must be revoked before it can be reissued.
- Account ID and current verified email are checked on every operation. A change in verified email makes an old grant unusable. To establish proof, recipients use Continue with Google on the website (which checks Google’s verified-email claim) or confirm their address in Settings → Account. A legacy “verified” flag alone is intentionally insufficient.
- The production feature requires the existing Firestore storage to be fully ready. The service stores only the digest of a 256-bit cryptographically random code and removes it on redemption/revocation. The invitation-to-grant transition and event audit write commit in the same Firestore transaction. A separate private Firestore audit collection records issuer/redeemer/revoker account IDs and timestamps, never codes or token digests.
- This feature does not require any new secret. Keep both `lz_admin_invitation_grants` and `lz_admin_invitation_audit` server-only. The Firebase Admin SDK uses the site's existing machine credentials; client Firebase rules must deny all direct reads/writes to the collections.

Run the targeted tests with:
```
node --import tsx --test scripts/admin-invitations-test.mjs
```
The suite also exercises real local Firestore transactions when `FIRESTORE_EMULATOR_HOST` is set to the local emulator and `GCLOUD_PROJECT` is a demo-only project.
