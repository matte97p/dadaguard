# RFC 0001: Check result contract

- **Status:** Accepted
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

### Result omission and applicability

- A check returning `null` emits no row in the service's `checks` object.
- **The meaning of omission is check-specific.** It can mean the check does not apply (for example, an RDS-only backup check on an ECS service), or that a sparse signal has no current finding (for example, the alarms check after a successful read finds no firing alarms).
- Therefore, generic consumers must not interpret `null` as either `healthy` or proof that the check was inapplicable. The check registry/documentation must explain whether omission means not-applicable, no-finding, or another explicitly defined case.
- A non-null result is included in the service's `checks` object, keyed by the check's `key`.
- A check that attempted to verify a signal but could not establish the result should emit `unknown`, not return `null` or report success.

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

The aggregation severity ordering is currently `up < idle/disabled/unknown < degraded < down`. This is a presentation/aggregation rule, not a universal numeric risk score. In particular, `unknown` is not equivalent to healthy. At this baseline, equal-severity ties can depend on check iteration order; [issue #373](https://github.com/matte97p/dadaguard/issues/373) proposes making `unknown` win ties against `idle` and `disabled`.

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
3. **Omission:** `null` means no check result was emitted. Its meaning is check-specific (not applicable vs no current finding); consumers must not treat it as healthy. Document this behavior for each stable check key.
4. **Uncertainty:** emit `unknown` when an applicable check could not establish the result (for example, permission denied, partial policy reads, or source unavailable). Do not silently omit a failed check.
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

- Should the public contract describe the complete `/api/status` service envelope in the same document, or keep this RFC scoped to individual check results? **Individual results only.** The envelope has no contract yet.
- Should stable check identifiers be documented in a separate registry generated from the check modules? **Yes:** `server/checks/contract.js`, from which the documentation is generated.
- Which resource identity should be canonical across discovered and explicitly configured resources? **Still open.** Version 1 does not include one.
- Should timestamps be attached per check, per evidence item, or both? **Still open.** Until then, `generatedAt` in the response says when the round was computed.

## Acceptance criteria for the implementation

- [x] The documented status vocabulary matches the code.
- [x] The `null` / `unknown` / healthy distinction is documented and tested, including sparse checks that omit a row when there is no active finding.
- [x] Existing check keys and Prometheus names remain unchanged.
- [x] Examples are derived from real check behavior and clearly marked where conceptual.
- [x] No mandatory persistence, telemetry, external service or LLM is introduced.

## Decision

- **Outcome:** Accepted
- **Date:** 2026-12-28
- **Rationale:** the contract is published as [version 1](../check-contract.md), with a [JSON Schema](../schema/check-result.v1.json) and a registry generated from the code. The tests keep the three together. It describes what the checks return today, so nothing changes for who already reads the API or the metrics.
- **Not in version 1:** `resource`, `evidence` and `observedAt`, in "Additive target shape". They stay a direction: each one can be added later as an optional property. "Current implementation" describes the code as it was when this RFC was written.
- **Follow-up issues/PRs:** [#390](https://github.com/matte97p/dadaguard/pull/390) (version 1), [#384](https://github.com/matte97p/dadaguard/issues/384) (registry), [#409](https://github.com/matte97p/dadaguard/issues/409) (command line)
