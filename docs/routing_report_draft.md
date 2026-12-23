# Routing Report: bsc-rpc (draft)

Node v22.23.3. Tunnel ready after 9004 ms. RPC: https://bsc-dataseed.bnbchain.org

## 1. Outbound flows

| Flow | Route | Reason for clearnet |
|---|---|---|
| viem eth_blockNumber | mixnet | |
| viem eth_getBalance (WBNB) | mixnet | |
| viem eth_getCode (WBNB) | mixnet | |
| viem eth_call WBNB.totalSupply() | mixnet | |
| nym-api topology and entry gateway | clearnet | The tunnel itself: the client must reach the mixnet. |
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
| nym-exit-3.openstake.net | setup |

Result: PASS, no new TCP connection to a host other than the tunnel hosts
Limits: the tunnel hosts are allowed after setup; reused sockets, UDP and other threads do not show.

## 4. Latency (median of 3 runs, ms)

| Flow | Mixnet ms | Direct ms |
|---|---|---|
| viem eth_blockNumber | 1175 | 97 |
| viem eth_getBalance (WBNB) | 1527 | 99 |
| viem eth_getCode (WBNB) | 1760 | 102 |
| viem eth_call WBNB.totalSupply() | 1277 | 94 |
