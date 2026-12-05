# Security Specification — Hybrid Cloud SQL + Firestore Sync Signal

## Architecture Boundary
- **Primary Data Store**: Cloud SQL PostgreSQL accessed exclusively server-side through Netlify Functions (`/.netlify/functions/hybrid-sync`, `/.netlify/functions/school-cbt`, `/.netlify/functions/platform-api`) using parameterized `pg.Pool` queries.
- **Firebase Authentication**: Preserved for Super Admin & Google Workspace sign-in.
- **Firebase Firestore Role**: Strictly limited to a single non-PII real-time update signal document at `/sync_signals/global` containing only `{ last_updated, updated_by }`. All other collections and documents are denied by default.

## Data Invariants
1. **Default Deny**: Every document path outside `/sync_signals/global` denies all `read` and `write` operations.
2. **Single Deterministic Signal Document**: Only `signalId == 'global'` is accessible; `allow list: if false` prevents collection enumeration; `allow delete: if false` prevents signal removal.
3. **Authenticated Writes Only**: Creating or updating `/sync_signals/global` requires `request.auth != null`.
4. **Strict Schema Enforcement (No Extra Fields)**: Incoming payloads must satisfy `keys().hasAll(['last_updated', 'updated_by'])` and `keys().hasOnly(['last_updated', 'updated_by'])`.
5. **Server Timestamp Integrity**: `incoming().last_updated == request.time` ensures clients cannot forge past or future sync timestamps.
6. **Bounded Device Session ID**: `incoming().updated_by` must be a string of length 8–64 matching `^[a-zA-Z0-9_-]+$` (no PII, no oversized blobs, no injection characters).

## Dirty Dozen Attack Matrix
1. **Arbitrary Collection Read/Write**: Attempting to read/write `/cbt_snapshots/x`, `/students/x`, `/admins/x`, or `/school_portal/sman1kabun_live` -> **DENIED** (default deny).
2. **Collection Enumeration**: Attempting `list` on `/sync_signals` -> **DENIED** (`allow list: if false`).
3. **Unauthenticated Signal Spoofing**: Unauthenticated client attempting `set`/`update` on `/sync_signals/global` -> **DENIED** (`request.auth != null`).
4. **Unauthorized Signal ID**: Authenticated client attempting `get`/`set` on `/sync_signals/other_id` -> **DENIED** (`signalId == 'global'`).
5. **Mass Assignment / Data Smuggling**: Authenticated client adding extra field (`payload`, `role`, `isAdmin`) to `/sync_signals/global` -> **DENIED** (`hasOnly(['last_updated', 'updated_by'])`).
6. **Timestamp Forgery**: Authenticated client supplying a manual past/future `last_updated` instead of `serverTimestamp()` -> **DENIED** (`incoming().last_updated == request.time`).
7. **Type Juggling**: Sending integer/map/null for `updated_by` or string for `last_updated` -> **DENIED** (strict type checks).
8. **Payload Bloat / DoS**: Sending an `updated_by` string longer than 64 chars -> **DENIED** (`size() <= 64`).
9. **Empty or Malformed Device ID**: Sending empty `updated_by` or special characters (`../admin`, spaces, `<script>`) -> **DENIED** (regex `^[a-zA-Z0-9_-]+$` and `size() >= 8`).
10. **Signal Deletion Attack**: Authenticated user attempting `delete` on `/sync_signals/global` -> **DENIED** (`allow delete: if false`).
11. **Partial Field Omission on Create/Update**: Writing only `last_updated` without `updated_by` -> **DENIED** (`hasAll(['last_updated', 'updated_by'])`).
12. **Subcollection Escape**: Writing `/sync_signals/global/nested/doc` -> **DENIED** (no wildcard subcollection match; falls through to default deny).
