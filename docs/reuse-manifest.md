# Hercules reuse manifest

The standalone app owns the ports below. Their source is the [Hercules snapshot](https://github.com/danielfransix/Hercules/tree/cd8f2c553a790b2e2f34b0aa50a10ecfb5f743b8/mt5/traders/hercules-async) at commit `cd8f2c553a790b2e2f34b0aa50a10ecfb5f743b8`. The ports build and run without a Hercules checkout.

| Standalone code | Upstream slice | Local differences and verification |
| --- | --- | --- |
| [Broker clock](../hercules_analytics/broker_time.py) | [broker_time.py](https://github.com/danielfransix/Hercules/blob/cd8f2c553a790b2e2f34b0aa50a10ecfb5f743b8/mt5/traders/hercules-async/broker_time.py) and the timestamp and numeric validation in [runtime_policy.py](https://github.com/danielfransix/Hercules/blob/cd8f2c553a790b2e2f34b0aa50a10ecfb5f743b8/mt5/traders/hercules-async/runtime_policy.py) | Pass the clock policy directly. Leave live-order expiry preservation with Hercules. Use locked `tzdata` on Windows. Tests cover UTC and wall-time conversion, millisecond precision, zero sentinels, invalid inputs, DST folds and gaps, and outward query rounding. The read-only differential check matched 51 results from the pinned source. |
| [Owned process runner](../hercules_analytics/process_runtime.py) | Deadline and cleanup pattern from [process_runtime.py](https://github.com/danielfransix/Hercules/blob/cd8f2c553a790b2e2f34b0aa50a10ecfb5f743b8/mt5/traders/hercules-async/process_runtime.py) | Use an explicit OS/temp environment allowlist and an absolute executable. A trusted worker must bound its output and spawn no descendants. Preserve stdin, stdout, stderr, exit code, deadline and direct-child cleanup on timeout or cancellation. Tests check I/O, an environment with inherited secrets, invalid parameters and reaping. |

The clock adapter converts native timestamps at the ingest boundary. Persist the original broker record separately, and apply the exact half-open UTC cutoff after normalizing records returned by an outward-rounded native query. A repeated wall time without an authoritative UTC mapping remains unavailable.

Read-only broker ingestion and research have no exercised standalone call path yet. Keep history collection, market snapshots, research providers, secrets, trading configuration and execution code in Hercules for now. Review any additional copy at the point where its standalone caller is introduced. No tracked license or notice was found in the pinned source tree. Confirm applicable distribution terms before distributing copied code outside the current project.

For an upstream update, compare only the selected files at the new commit. Document changed behavior, keep local restrictions, and rerun the standalone tests and parity samples before updating the pin.
