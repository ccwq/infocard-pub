---
name: infocard-preview-delivery
description: Use when delivering infocard preview URL to user.
version: 2.1.0
author: Hermes Agent
license: MIT
metadata:
  hermes:
    tags: [infocard, preview, tailscale, wireguard, private-network, delivery]
    related_skills: [infocard-creation-preview-standards, webpage-vision-inspect-skill]
---

# Infocard Preview Delivery

## Core Rule (2026-11-15 revised)

**When the user needs to visually review or approve an infocard, you MUST provide a reachable URL over a private overlay network (Tailscale or WireGuard) before the next step.** This is a hard gate, not optional.

`localhost:4173` is not valid delivery. Static build checks are not visual review. **Public tunnels (cloudflared / trycloudflare) are forbidden for preview** — previews carry unapproved candidate content and must not leave the user's private network.

## Standard Sequence

```
1. Discover private addresses dynamically (Tailscale / WireGuard, per-run, never hardcoded)
2. One preview instance per address, each on its own port, bound ONLY to that address
3. Serve only the candidate's necessary resources; record the candidate hash at serve time
4. curl -sI http://<addr>:<port>/... → HTTP 200 for each address (this proves serving and local binding only — see reachability note below)
5. Send the URLs to user (report honestly any address that is unavailable)
6. Wait for confirmation
7. Only then: proceed to next step
8. After publish / closeout: close ONLY this session's recorded services and verify closed
```

## Address Discovery (dynamic, per-run — never hardcode)

```bash
# Tailscale (IPv4)
TS_ADDR=$(tailscale ip -4 2>/dev/null | head -1)
# fallback discovery: ip -4 addr show tailscale0

# WireGuard (IPv4): list all interfaces, then inspect the selected interface's addresses
wg show interfaces
ip -4 -br addr
```

Select the interface for the actual preview network; never assume its name is `wg0`. If multiple interfaces match and the target is unclear, report the ambiguity.

- Empty result → **report honestly** ("no Tailscale/WireGuard address available"). Do NOT fall back to a public tunnel, do NOT substitute localhost.
- Reuse an existing WG interface; do not create an interface or modify its configuration.
- Do NOT modify VPN or firewall configuration to make preview reachable.

## Instance Rules

- One address = one independent server instance + one dedicated port (e.g. TS:41731, WG:41732). Independent lifecycles, recorded separately, so closing one never touches the other.
- Bind only to the specific address — **never 0.0.0.0**. Use the project standard `live-server` (not `python http.server` — see `infocard-creation-preview-standards`):

```bash
cd <candidate-dir>
live-server --host=<ADDR> --port=<PORT> --no-browser . &
echo $!   # record PID
```

- `live-server` may silently fall back to another port if the requested one is busy. After start, confirm the actual bound address:port via `ss -ltn | grep -F "<ADDR>"`, and record the **actual** port in the ledger — never the assumed one.
- Hash discipline: record `sha256` of the **candidate file on disk** at serve time. Do NOT byte-compare the served HTTP body against the file hash — `live-server` injects its livereload `<script>` into HTML responses, so served bytes legitimately differ. Verify delivery with `curl` HTTP 200 + the candidate's identity marker (e.g. `<meta name="slug">` or a known content marker) instead.

- Serve **only the candidate's necessary resources** (the current card's candidate dir / its docs+assets), not a repo-wide tree and not unrelated services.
- **Bind the current hash**: record the candidate/build hash at serve time. Any HTML change invalidates earlier captures — re-serve and re-verify under the new hash.
- WG unavailable (no usable address): run the TS instance only and say so.

## Reachability evidence limit (2026-11-15)

A local `curl` to `<ADDR>:<PORT>` only proves the instance is serving and bound to that address on this host. It does **not** prove the user's device can reach the address over the Tailscale/WireGuard tunnel — the agent has no peer-side vantage point and cannot self-verify this. Always state this limitation explicitly when delivering URLs: "本机已验证 HTTP 200 与绑定，但设备端可达性需你在你的设备上打开确认". The gate in "Standard Sequence" step 6 (wait for user confirmation) is the only reachability evidence.

## Service Ledger & Closeout

Before serving, record for each instance: `pid, port, address, started_at, hash`. After publish (or when the session closes the preview), **kill only those recorded PIDs**, then verify closure:

```bash
kill <PID>
ss -ltn | grep -F ":<PORT> "   # must return nothing; curl to the URL must fail
```

Never kill by process name or port scan — shared hosts may run other people's services on adjacent ports.

## Environment (2026-11-15, discovered live — re-discover each run)

| Item | Value |
|---|---|
| Tailscale | `tailscale ip -4` → e.g. `100.x.y.z` (dynamic, do not hardcode) |
| WireGuard | Discover interfaces and addresses dynamically; report unavailable or ambiguous results |
| Preview ports | one dedicated ephemeral high port per address |
| cloudflared | removed from flow — forbidden for preview |

## What NOT to Do

- ❌ Deliver a `localhost:` URL
- ❌ Use cloudflared / trycloudflare / any public tunnel for preview
- ❌ Listen on 0.0.0.0 — bind each instance to its exact private address
- ❌ Modify VPN or firewall configuration
- ❌ Configure WireGuard yourself without a user-provided peer config
- ❌ Claim an address is empty without reporting it honestly
- ❌ Kill services by name or port pattern — only recorded PIDs from this session
- ❌ Send URLs without curl-verifying HTTP 200 first

## Public release proof (2026-08-15)

A preview URL and a final published URL are different evidence classes. When proving a public release or repair, reopen the exact public URL with a cache-busting query, verify page identity and current structural/theme markers, capture the rendered page at the required viewport(s), and send the real PNG path. A localhost screenshot, stale browser tab, or virtual supervisor screenshot path is not proof of online publication. Any HTML/CSS change invalidates earlier screenshots and requires fresh public captures after push and Pages propagation. (This applies to the published Pages URL only — previews stay on the private network above.)

## Relationship

- `infocard-creation-preview-standards` — local preview surface (`live-server` + port 5588)
- `webpage-vision-inspect-skill` — structured multi-shot visual inspection after URL delivery

## Deprecated compatibility entry

此旧入口仅作兼容转发，替代入口为 `infocard-publish-pipeline#preview`。preview 不得产生公开发布副作用，并必须保留质量警告。
