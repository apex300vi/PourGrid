# Trusted calendar devices
The inventory app never needs a login. Device approval grants only the Sapphire
location's existing event calendar, holiday pause, and delivery exceptions
(read-only or manager). It does not give a Supabase session or access to other
organizations, ordering APIs, accounts, or history.

1. On the device, open Settings → Seasonal Profiles → Event Ordering →
   Authorize this device. Copy the displayed approval ID. The device retains a
   random proof that cannot be recovered from its public SHA-256 approval ID.
2. The Netlify project owner verifies whose physical device requested approval.
   Add the exact ID to the functions-only production environment variable
   `POURGRID_TRUSTED_DEVICES`, preserving other entries. JSON structure:
   `{"<64-lowercase-hex-ID>":{"canEdit":true,"claimUntil":<Unix-millisecond expiration>}}`.
   Use read-only (`canEdit:false`) for viewing or smoke tests. Redeploy the
   project to activate the approval. Use a short claim window.
   Alternatively, the owner may commit the second SHA-256 hash of the approval ID
   (hash the UTF-8 string `pourgrid-owner-approval-v1:` followed by the ID) in
   `netlify/lib/trusted-device-approvals.mjs`. This production-only server list
   is not a credential; the original device must still possess its random proof.
   Review the change and publish it. An explicit false environment entry
   overrides a repository approval. Remove the list entry to revoke it.
3. The device retries automatically or the operator taps Check approval.
   The server resolves the unique canonical Sapphire home and atomically
   consumes the proof. A random HttpOnly Secure SameSite Strict cookie lasts
   up to one year; only its digest is stored. A valid cookie keeps syncing
   without entering an email or password. A cleared browser requires a new ID.
4. Remove a device from the JSON map and redeploy for remote revocation, or
   use Remove this device’s approval in Settings on that device. Keep the
   revoked record to prevent replay. Claim expiration does not invalidate a
   device already approved; the map entry must remain present. Existing
   authenticated sessions remain compatible and may authorize a device before
   their session expires.

Production and preview device stores are separate. Never use the service-role
key or an unrestricted token on the client. Do not approve an ID merely
because someone supplies it; confirm the owner requested that device.
