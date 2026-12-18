# ADR-0023: Persist one daily recommendation per learner-local day

- Status: Accepted
- Date: 2026-12-18

## Context

Sayden's P0 daily recommendation must be stable across app restarts and repeated
home-page opens. A learner should see the same daily recommendation after the
first open of their local calendar day, unless an explicit user action changes
it. The existing app stores versioned learning aggregates in the local
`learning_events` table through the database repository boundary.

## Decision

- Store the daily recommendation as a version-1 `daily_recommendation`
  learning event. Do not add a table, migration, native command, or dependency
  for this first persistence slice.
- Scope the record to the local learner and local calendar date. Its stable
  event ID is derived from learner ID and `YYYY-MM-DD`; the IANA time-zone ID
  and generated timestamp are stored in the payload for auditability.
- Treat the initial insert as idempotent. A duplicate creation returns the
  already-persisted record and never replaces its original snapshot.
- Store recommendation evidence references and optional course-draft snapshots
  in the versioned payload. Evidence IDs are references, not copied transcripts
  or claims of mastery. Course drafts remain opaque to the persistence layer and
  must be validated by their owning Course Designer boundary.
- Track lifecycle with a monotonic revision and explicit states:
  `generating`, `ready`, `modified`, `started`, `completed`,
  `dismissed`, and `failed`. Domain transitions validate legal state changes.
- Persist state changes with a SQLite compare-and-swap update on the expected
  revision. A stale concurrent writer receives a conflict and must reload.
- Keep all SQL inside `@language-lab/database`; SQLite continues to run in
  Rust and is reached through the existing Tauri IPC transport.

## Consequences

- The first home open of a local date can create the record once; subsequent
  opens retrieve it rather than regenerate it.
- P0.1 establishes durable identity and lifecycle only. Candidate ranking,
  Memory evidence selection, Course Designer integration and home UI remain
  separate follow-up slices.
- No migration is needed because the existing `learning_events` schema already
  supports versioned typed payloads. Future payload changes must retain explicit
  versioning and backward-read behavior.
- The existing local-only learner model is preserved. This decision does not
  introduce account sync or a cloud backend.
