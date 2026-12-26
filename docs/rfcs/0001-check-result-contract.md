# RFC 0001: Check result contract

- **Status:** Draft
- **Scope:** Documentation and compatibility contract
- **Issue:** [#360](https://github.com/matte97p/dadaguard/issues/360)
- **Decision sought:** Agree on the shape and semantics before changing runtime code.

## Summary

Dadaguard already has a modular check engine. Each check exports a stable `key` and `run(service, ctx)`; a check may return a result or `null`. Results are collected by `server/status.js`, used to compute a service-level status, rendered by the UI and exposed through Prometheus metrics.

This RFC proposes documenting that existing contract first, then extending it additively. It does **not** propose a rewrite, a new status vocabulary, a plugin framework, or a breaking API change.

## Goals

1. Make check results understandable to consumers other than the current dashboard.
2. Preserve current UI, API and Prometheus behavior.
3. Make uncertainty explicit: missing permissions or unavailable evidence must not become a healthy result.
4. Distinguish check applicability from check outcome.
5. Give future CLI, CI and community integrations a stable foundation.

## Non-goals

- Renaming current statuses.
- Replacing the existing check modules or orchestration.
- Introducing persistence, mandatory telemetry, a hosted service or an LLM.
- Claiming inferred topology edges are verified runtime dependencies.
- Requiring every check to expose fields it cannot reliably know.

## Current implementation (baseline)

The current check registry is in `server/status.js`. Check modules live in `server/checks/` and export `key` plus `run(service, ctx)`.

### Applicability

- A check returning `null` means the signal does not apply or cannot honestly be correlated to that service.
- A non-null result is included in the service's `checks` object, keyed by the check's `key`.
- A check that cannot establish a result should use `unknown`, not report success.

### Current status vocabulary

The service aggregation code currently recognizes:

| Status | Meaning in the current model |
| --- | --- |
| `up` | Check is healthy |
| `idle` | No active work / idle state |
| `disabled` | Resource or scheduled activity is intentionally disabled |
| `unknown` | The check cannot establish health |
| `degraded` | A problem requiring attention |
| `down` | A critical/unavailable state |

The aggregation severity ordering is currently `up < idle/disabled/unknown < degraded < down`. This is a presentation/aggregation rule, not a universal numeric risk score. In particular, `unknown` is not equivalent to healthy.

### Existing fields

Check results commonly contain:
- `key` and `status` (core identity/outcome);
- `summary`, `alert`, or `reason` (human-readable, localized text);
- check-specific structured values such as counts, latency, metrics, window or resource details.

These optional fields are not yet a uniform, versioned schema. Consumers should not assume that every check supplies the same optional fields.

## Proposed contract

The first implementation should document and validate the existing response shape, not force every check to emit a new idealized payload.

### Required semantics

1. **Stable key:** `key` is the check identifier within a service response. Renaming it is a compatibility change.
2. **Known status:** `status` must be one of the currently supported values listed above.
3. **Applicability:** `null` means not applicable; it is not an error and should not be serialized as a synthetic healthy check.
4. **Uncertainty:** use `unknown` when the check ran or was expected to run but could not establish the result (for example, permission denied or source unavailable).
5. **Evidence:** where available, expose structured, non-secret evidence separately from localized prose. Do not require a check to invent evidence it cannot obtain.
6. **Localization:** `summary`, `alert` and `reason` are presentation strings; machine consumers must branch on stable fields, not translated text.
7. **Privacy:** never include secret values, credentials, access tokens, or unredacted sensitive plan/state contents in results.

### Additive target shape

The following is a conceptual target, not a claim that every field exists today:

```json
{
  "key": "runtime",
  "status": "degraded",
  "summary": "2 running / 3 desired",
  "reason": null,
  "resource": {
    "type": "ecs-service",
    "id": "cluster/service"
  },
  "evidence": [
    {
      "kind": "observed-value",
      "name": "runningCount",
      "observed": 2,
      "expected": 3
    }
  ],
  "observedAt": "2026-12-27T00:00:00.000Z"
}
```

Fields beyond `key` and `status` remain optional. The example is illustrative; actual resource identifiers and evidence must come from the corresponding AWS response/configuration and must be sanitized before external sharing.

### Freshness

A future `observedAt` field must describe when the underlying observation was made, not merely when an HTTP response was assembled. Cached or reused data must retain its true observation time. If a check cannot determine this reliably, omit the field rather than fabricate a timestamp.

A future freshness indicator may be derived by consumers from `observedAt` and their own policy. Dadaguard should not invent one global TTL for signals with different source semantics.

## Compatibility and rollout

1. Land this RFC after maintainer/community review.
2. Add tests that assert current keys/status semantics and the distinction between `null`, `unknown` and healthy.
3. Add structured metadata only where a check can supply it reliably; keep additions optional.
4. Preserve current API response fields, dashboard behavior and Prometheus metric names.
5. If a future change requires renaming/removing fields or statuses, document a migration path and versioning policy before implementation.

## Open questions

- Should the public contract describe the complete `/api/status` service envelope in the same document, or keep this RFC scoped to individual check results?
- Should stable check identifiers be documented in a separate registry generated from the check modules?
- Which resource identity should be canonical across discovered and explicitly configured resources?
- Should timestamps be attached per check, per evidence item, or both?

## Acceptance criteria for the implementation

- [ ] The documented status vocabulary matches the code.
- [ ] The `null` / `unknown` / healthy distinction is tested.
- [ ] Existing check keys and Prometheus names remain unchanged.
- [ ] Examples are derived from real check behavior and clearly marked where conceptual.
- [ ] No mandatory persistence, telemetry, external service or LLM is introduced.
