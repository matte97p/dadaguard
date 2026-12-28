# Request for Comments (RFCs)

RFCs are the public design process for changes that affect Dadaguard's shared contracts, architecture, security model, compatibility guarantees or long-term direction.

The process exists to make important decisions reviewable by the community. It should stay lightweight: **ordinary bug fixes, documentation corrections and small additive changes do not need an RFC.**

## When to write an RFC

An RFC is appropriate when a change:
- changes the check-result or status contract;
- changes public CLI, report, metric or integration semantics;
- introduces a new architectural boundary or provider abstraction;
- changes security, privacy, credential or data-retention guarantees;
- introduces a breaking change or migration requirement;
- establishes a convention intended to become a community standard.

Start with a normal issue when the problem or desired outcome is still unclear.

## Process

1. **Open an issue.** Describe the problem, users affected and desired outcome. Link related issues and code.
2. **Open a draft RFC.** Copy [the template](0000-template.md) to a new numbered file, link the issue, and mark the document `Draft`.
3. **Discuss in public.** Invite feedback in the RFC PR and linked issue. Record important trade-offs and unresolved questions in the document rather than relying on chat history.
4. **Record a decision.** Update the RFC status to `Accepted`, `Rejected` or `Superseded`, with a short rationale. Acceptance means the direction is approved for implementation; it does not mean the feature is already implemented.
5. **Implement separately.** Use focused PRs with tests and compatibility notes. Link them to the RFC. Do not mix an unapproved design with a large implementation.
6. **Keep the record.** Accepted and rejected RFCs remain in the repository so future contributors can understand why a decision was made.

There is no mandatory meeting, private mailing list, paid membership or fixed discussion deadline. Contributors should have a reasonable opportunity to respond; the maintainer records when a decision is made and why.

## Decision-making and maintainership

Dadaguard is community-first and has no commercial steering body. At the project's current stage, the repository maintainer is responsible for recording the final decision after considering public feedback.

As additional maintainers become active, their responsibilities and decision-making authority should be documented here before being assumed. No contributor is expected to agree with every decision; disagreements should remain respectful and be documented when they materially affect the design.

## Compatibility and security

RFCs that affect public contracts must discuss:
- compatibility and migration;
- behavior when permissions or evidence are missing;
- privacy and sensitive-data handling;
- read-only guarantees and AWS API permissions;
- tests and observable failure modes.

Prefer additive evolution. A breaking change requires an explicit migration path and a clear reason it is necessary.

## RFC index

- [RFC 0001: Check result contract](0001-check-result-contract.md): Accepted
- [RFC 0002: One command line for scan, inspect and report](0002-command-line.md): Accepted
- [RFC 0003: A GitHub Action for the report](0003-github-action.md): Accepted

## Status meanings

- `Draft`: open for discussion; not approved.
- `Accepted`: direction approved; implementation may proceed.
- `Rejected`: not proceeding; rationale retained.
- `Superseded`: replaced by a later RFC; link the successor.
