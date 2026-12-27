# English Narration — 3-Minute Demo Pitch

Geek-technical style, measured numbers only. Aligned to `docs/demo_script.md` timeline (180 s total).

## 0:00–0:25
This is an enterprise privacy routing gateway for multi-agent operations at crypto funds and Web3 payment providers. The official Nym demo proves one tunnel hides your IP. But Nym's own threat model admits a fixed exit is a linking key across requests. Here we run three independent live exit IPRs, one pinned tunnel per process.

## 0:25–0:55
Policy-based routing: identity-free public calls like eth_chainId go to the direct pool. Balance queries and contract reads carry identity or intent, so they are forced onto the mixnet. Response headers show the route, worker ID, and exit IP. High-sensitivity flows never fall back to clearnet; any bypass triggers a 503 fail-closed.

## 0:55–1:30
Exits are not round-robin. In P2, health-weighted selection sent 24 of 24 concurrent calls to the single fastest exit. We added a 0.4 cap on each exit's share over a 30-request window. The same 24-call workload now spreads 10, 9, 5.

## 1:30–2:05
This is the agent ops loop: watchdog checks chain state, risk compares snapshots and pool health, reporter sets the approval gate and emits AI ops context, feedback updates quotas and EWMA state. Now a kill fault: a new worker spawns within seconds while the other exits keep serving, with zero clearnet fallback.

## 2:05–2:35
One click exports the Routing Report: the four required Nym evidence items plus scheduler metrics, exit-pool failover, and the agent loop — seven sections, all source and exit IPs masked with RFC 5737 documentation addresses, ready for third-party verification.

## 2:35–3:00
Finally, the tradeoff. All-direct: p50 97 ms, zero privacy. All-mixnet: 100% privacy, p99 31.97 s. Hybrid scheduling keeps 100% high-sensitivity privacy and cuts p99 to 4.11 s. An 80-call run passed 80 of 80. The boundary is explicit: mixnet caps around 100 KB/s, so it fits low-frequency, high-sensitivity actions; concurrency and memory work lives in the scheduling layer.
