# Trusted shared ordering: gated rollout

The Netlify trusted-device calendar cookie is not a Supabase login. This change
adds a service-only RPC bridge to existing location-scoped shared draft and
order history functions. It is **disabled**, independently of calendar
authorization, unless both the Netlify functions-only production environment
switch and an enabled database grant for that exact device are present.

## Required release gates

1. Inspect actual production Supabase schema and migration history, reconcile
   any missing prior migrations (especially transactional order history and
   shared drafts), and take a verified backup before applying new SQL. The
   service-role REST key is not a database migration credential.
2. Apply the additive migration to an isolated database first. Test concurrent
   same-item changes and explicit conflict selection; both phones must open
   the same active draft. Verify exact reviewed revision and payload binding,
   one order per draft, replay after a lost response, and cross-location denial.
3. Map each physical approved device to its verified existing Sapphire member,
   with an independent capability for finalization. Store only the
   SHA-256 of the domain-separated device ID; never put a cookie, proof or
   service role key into a client. Keep grants disabled.
4. Wire the durable client journal into count and order forms, including
   secondary bottle sizes, nested packs, notes, adjustment details, seasonal
   snapshots, and the existing draft-clearing workflow. The currently shipped
   local-first path must never be allowed as a fallback for an enrolled shared
   workflow. The journal is not yet attached to the live form handlers.
5. Reconcile current local counts/drafts and local-only order history before
   enabling. Preserve backups; do not automatically upload historical pending
   orders or choose conflicting values. Validate both device snapshots with the
   operator and keep the earlier history readable.
6. Verify a production read for both device sessions, with a disposable
   isolated test location for live write smoke tests. Prove closure propagates
   to the other device only after a confirmed order ID; no clear on timeouts.
   Test order/email handoff separately, so the same draft cannot be sent twice
   merely by reopening it on the other phone. The server guards finalized order
   rows; external email sending is not yet covered.
7. Only after the preceding gates succeed, enable grants for both devices and
   the functions-only production switch. Verify production again. Revoke the
   switch on a regression without deleting queued or saved data.

No existing data is modified by applying the new schema. No device is enabled
by the migration. In-progress edits and pending order submissions stay in the
durable journal until their exact server acknowledgement.
