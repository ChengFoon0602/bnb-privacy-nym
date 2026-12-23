# Routing Report: Nym-shielded BSC RPC (Enterprise Multi-Agent Gateway)

Node v22.23.3. Verified: 2026-12-23T14:10:39.761Z. RPC: https://bsc-dataseed.bnbchain.org. Verified by worker: w2

## 1. Outbound flows

| Flow | Route | Reason for clearnet |
|---|---|---|
| viem eth_blockNumber | mixnet | |
| viem eth_getBalance (WBNB) | mixnet | |
| viem eth_getCode (WBNB) | mixnet | |
| viem eth_call WBNB.totalSupply() | mixnet | |
| nym-api topology and entry gateway | clearnet | The tunnel itself: the client must reach the mixnet. |
| bsc-dataseed.bnbchain.org (policy-authorized direct pool) | clearnet | Low-sensitivity public methods (eth_chainId, net_version, web3_clientVersion) classified by policy p1.0. |
| bsc-dataseed.bnbchain.org and icanhazip.com (direct baseline) | clearnet | Direct baseline for source-IP and latency comparison only; app flows never use it. |

## 2. Source IP seen by echo service (https://icanhazip.com)

| Path | IP |
|---|---|
| Mixnet | 198.51.100.24 |
| Direct | 203.0.113.7 |

Result: PASS, the IPs differ

## 3. Bypass check

| Host | Phase |
|---|---|
| validator.nymtech.net | setup |
| nym-exit.ch-8.spectredao.net | setup |

Result: PASS, no new TCP connection to a host other than the tunnel hosts
Limits: the tunnel hosts are allowed after setup; reused sockets, UDP and other threads do not show.

## 4. Latency (median of 3 runs, ms)

| Flow | Mixnet ms | Direct ms |
|---|---|---|
| viem eth_blockNumber | 5216 | 283 |
| viem eth_getBalance (WBNB) | 7647 | 303 |
| viem eth_getCode (WBNB) | 1174 | 110 |
| viem eth_call WBNB.totalSupply() | 927 | 103 |

## 5. Scheduling & resource metrics (P1)

| Item | Value |
|---|---|
| Policy | p1.0; public methods: eth_chainId, net_version, web3_clientVersion |
| Concurrency limit / max queue | 64 / 128 |
| Outcomes | {"ok":14} |
| Latency p50 / p95 / p99 ms | 1190 / 15940 / 15940 (n=14) |
| Peak queue depth | 0 |
| Process RSS | 162 MB |

## 6. Exit pool & failover (P2)

| Item | Value |
|---|---|
| Pool size / ready | 3 / 3 |
| Distinct exit IPs (masked) | 3: 198.51.100.10, 198.51.100.11, 198.51.100.12 |
| Recent 20 successful flow exit IPs (masked) | 198.51.100.10, 198.51.100.11, 198.51.100.10, 198.51.100.11, 198.51.100.12, 198.51.100.11, 198.51.100.10, 198.51.100.11, 198.51.100.10, 198.51.100.12, 198.51.100.11, 198.51.100.10, 198.51.100.10 |
| Worker distribution | w0:2 req (198.51.100.10, score=0.843) · w1:3 req (198.51.100.11, score=0.795) · w2:2 req (198.51.100.12, score=0.103) |
| Failover events (last 20) | worker_exit@w0, worker_start_timeout@w1, worker_exit@w0, worker_exit@w1, worker_exit@w1, worker_exit@w1, worker_exit@w0, worker_exit@w1, worker_exit@w1, worker_exit@w0 |

Control-plane clearnet: nym-api topology discovery (validator.nymtech.net) and loopback routing to local tunnel workers (127.0.0.1:8788..). No app query is sent clearnet by the high-sensitivity pool.

## 7. Agent ops loop & exit quota (P3)

| Item | Value |
|---|---|
| Max exit share quota | 0.4 (window=30) |
| Share30 per worker | w0=0.43 · w1=0.36 · w2=0.21 |
| Last agent run | n/a · approvalRequired=n/a · n/a |

