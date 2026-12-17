# Security Summary

**Reviewed Files**: 3 (`firestore.rules`, `firebase-blueprint.json`, `src/lib/firebase.ts`)
**Issues Resolved**: 1

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Nested Record Validation | `firestore.rules` | 46–70, 123–124 | `brief.assumptions[0]` and `brief.constraints[0]` were checked only with `is map` without enforcing required fields, disallowed keys, status values, or string length limits. | Medium | Fixed | Added `isValidAssumptionMap()` and `isValidConstraintMap()` helpers enforcing required keys, `hasOnly(...)` key allowlists, enum status checks, and bounded string lengths on index `0` items. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Default Deny & Ownership | `firestore.rules` | Global `match /{document=**}` denies all unconfigured paths; `isVerifiedOwner(userId)` requires signed-in auth, matching UID, and `email_verified == true`. |
| Top-Level Brief Allowlist | `firestore.rules` | `isValidBriefMap()` adds `'assumptions'` and `'constraints'` only to `brief.keys().hasOnly([...])` while keeping `hasAll([...])` unchanged for legacy briefs. |
| List Bounds & Client Sanitization | `firestore.rules`, `src/lib/firebase.ts` | Both Firestore rules (`size() <= 60`) and `sanitizeBriefForFirestore()` (`.slice(0, 60)` + `stripUndefinedDeep()`) bound array lengths and omit empty `assumptions`/`constraints` arrays for backward compatibility. |
| Dependency Security | `package.json`, `bun.lock` | `bun audit` checked 494 packages and reported 0 vulnerabilities. |

## PoC Verification

### Unvalidated Assumption and Constraint Map Payload at Index `0`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Insufficient nested record validation in Firestore rules |
| Impact | Medium |
| Affected File | `firestore.rules:123-124` |
| Test Scenario | Authenticated project owner writes `brief.assumptions: [{ foo: "shadow", statement: 123 }]` or `brief.constraints: [{}]` directly to Firestore. |

#### How It Was Fixed
Added `isValidAssumptionMap(item)` and `isValidConstraintMap(item)` in `firestore.rules` requiring valid IDs, bounded strings, allowed status values (`pending`, `approved`, `rejected`), and strict `keys().hasOnly(...)` allowlists on the first array element, while keeping existing ownership, timestamp, and allowlist rules unchanged.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Incoming `create` or `update` payload enters `/users/{userId}/projects/{projectId}` | Checked by `isVerifiedOwner` and `isValidUserProject` |
| 2 | `isValidBriefMap(data.brief)` inspects `assumptions` and `constraints` at `firestore.rules:123-124` | Calls `isValidAssumptionMap(brief.assumptions[0])` and `isValidConstraintMap(brief.constraints[0])` |
| 3 | Missing required keys, shadow keys, invalid types, or oversized strings fail helper check | **Rejected by Rules** |

#### Conclusion
**Fix Verified** — Malformed assumption or constraint map objects at index `0` are rejected by `firestore.rules`, validated statically via `@firebase/eslint-plugin-security-rules`, and covered in `tests/firestoreSecurity.test.ts` (note: indexes `1..59` remain bounded by `size() <= 60` and Firestore's 1 MiB document limit because Firestore rules cannot iterate lists).
