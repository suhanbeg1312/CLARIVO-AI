# CLARIVO Firestore Security Specification

## Data Invariants
1. Every project stored at `/users/{userId}/projects/{projectId}` MUST belong to the authenticated, email-verified user (`request.auth.uid == userId` and `resource.data.ownerId == request.auth.uid`).
2. `id` MUST match `{projectId}`, `ownerId` MUST match `{userId}`, and both MUST satisfy `^[a-zA-Z0-9_\-]+$` with length `1..128`.
3. `createdAt` and `updatedAt` MUST equal `request.time` on creation; `createdAt`, `id`, and `ownerId` are immutable on update, and `updatedAt` MUST equal `request.time` on update.
4. All strings and arrays inside `UserProject` and `brief` are strictly bounded in size (`rawInput` 20..50000, `projectTitle` 1..200, `clientName` 1..200, `readinessIndex` 0..100, list lengths bounded `<= 100`).
5. No unauthenticated or cross-user `get`, `list`, `create`, `update`, or `delete` operations are allowed.

## Adversarial Payloads Audited
1. Unauthenticated read/list on `/users/u1/projects`.
2. Cross-user read on `/users/u2/projects/p1` signed in as `u1`.
3. Unverified email (`email_verified == false`) write attempt.
4. Owner spoofing (`ownerId: "other-uid"` on create).
5. Path-ID mismatch (`id: "different-id"` vs `{projectId}`).
6. Oversized ID injection (`1.5KB` string in `{projectId}`).
7. Shadow field injection (`isAdmin: true` or `extraField: 123` on create/update).
8. Immutable `createdAt` or `ownerId` tampering on update.
9. Client-forged `updatedAt` timestamp (`!= request.time`).
10. Invalid `readinessIndex` (`-5` or `150` or string).
11. Oversized `rawInput` (`> 50000` characters) denial-of-wallet payload.
12. Malformed `brief` (non-map or missing required brief sections).
