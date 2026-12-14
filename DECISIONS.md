# Listener 1379 · Approved direction

Decisions recorded December 14, 2026. These supersede conflicting defaults in PLAN.md. This is the target scope. Track implementation and verification separately.

1. **B · Public multiplayer beta.** Launch with free infrastructure. Keep credentials, pilot sessions and local records out of the public release.
2. **D · Science.** Begin with radio technosignatures, then add exoplanet habitability and biosignature research and unusual stellar activity including possible artificial structures.
3. **B · Alerts.** Notify the community after automated validation. Require independent community verification before external announcements.
4. **C · Daily AI allocation.** Ask subscribers what percentage of their daily token budget to dedicate, initially 20%. Require opt-in. Run automatic research within the allocation and provide a stop control. Use a user-defined daily allowance when the provider supplies no usable quota. Clearly disclose estimation limits.
5. **C · Open findings.** Publish scientific results, methods and supporting evidence. Protect personal information and credentials.
6. **C · Weighted scoring.** Prioritize unique observations, validated findings, independent confirmation and discoveries.
7. **B · Fleet.** Scale concurrent probes with contributed compute and schedule work fairly.
8. **C · AGPL v3.** Release project code under AGPL v3. Preserve independent dataset and asset licensing and attribution.
9. **A · Zero spending.** Use free resources only. Obtain explicit permission before payments.

## Implementation notes

- ChatGPT sign-in now reads the plan-specific model catalog and provides stage-specific errors. The full live authorization still needs a real participant. Mock approval and denial are tested.
- The daily allocation replaced five-review batches. The share defaults to 20% of a participant's own estimate. The ChatGPT preview lacks an output cap, so a single review can exceed the estimate.
- Parallel probes, public groups and a bounded CPU worker support a shared beta. A free deployment uses conditional writes for the finite campaign. The alternate PostgreSQL schema is tested separately.
