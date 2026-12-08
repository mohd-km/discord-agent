# Discord Agent Desk

A zero-dependency Node.js Discord server bridge and declarative multi-channel agent desk adapted from my daily personal workspace. All personal server IDs, owner IDs, and private endpoints were removed so anyone can provision their own private department server in one command.

Live interactive demo: [discord.mohammed-km.in](https://discord.mohammed-km.in/)

![Discord Agent Desk desktop screenshot](docs/screenshot-desktop.png)

## Why a multi-channel department model matters

Running every task through one long chat window creates context bleed: engineering logs collide with budget notes, research citations mix with workout logs, and you spend tokens re-explaining which project you mean.

Splitting work into mutually exclusive, collectively exhaustive (MECE) department channels (`#orchestrator`, `#research`, `#build`, `#network`, `#operations`, `#health`) is an **efficiency measure**:
- Each channel carries its own pinned charter, dedicated local JSONL thread store, and default coding engine or effort tier.
- Prompts sent inside `#build` stay scoped to engineering without dragging in `#health` or `#operations` history.
- Sending a message in `#orchestrator` either auto-routes to the matching department or runs a parallel `#mention` fan-out (for example, `#research #build compare local vector stores`) and returns one unified synthesis.

## Why Discord over Telegram for deep multi-stream work

I use both Telegram and Discord as front doors to the same underlying system, and each shines in a different role:

| Dimension | Telegram Agent Control Desk | Discord Agent Desk |
| --- | --- | --- |
| Primary strength | Fast single-thread mobile alerts, approvals, and quick commands | Structured multi-channel workspace for parallel workstreams |
| Context isolation | One linear chat stream (relying on quoted replies) | Dedicated department channels + threads with isolated history |
| Identity & clarity | One bot persona | Single bot driving distinct per-department webhook personas and generated PNG avatars |
| Fan-out | Sequential commands | Parallel `#mention` fan-out across departments with synthesis |

## How Discord, Telegram, and the private apps connect

In my distributed architecture, **Discord and Telegram are two front doors into the same shared brain**:
- **Telegram** handles fast mobile pings, inline Approve/Decline cards, and quick Tier-0 lookups on the go.
- **Discord** handles deeper multi-department sessions where each channel bridges directly to its corresponding private web app:
  - `#research` bridges to the **Research App** (cited reports and deep reading)
  - `#build` bridges to the **Build App** (specs, approvals, and deployments)
  - `#network` bridges to the **Network App** (contacts, circles, and meeting prep)
  - `#operations` bridges to the **Operations App** (finance ledger, recurring bills, and contracts)
  - `#health` bridges to the **Health App** (workouts, diet, sleep, and medical logs)

```mermaid
flowchart LR
  TG[Telegram Front Door\nMobile Alerts & Approvals] --> HUB[Shared Task & Memory Layer]
  DC[Discord Agent Desk\nMulti-Channel Departments] --> HUB
  DC --> R[#research -> Research App]
  DC --> B[#build -> Build App]
  DC --> N[#network -> Network App]
  DC --> O[#operations -> Operations App]
  DC --> H[#health -> Health App]
```

This repository ships 100% standalone so you can run the Discord Agent Desk directly on your own machine with any coding CLI (`claude`, `codex`, `gemini`), HTTP webhook, or OpenAI-compatible API, with zero dependency on external hubs.

## Core features

- **Declarative provisioning (`--sync-once`):** Driven by a single `departments.json` config that creates the `DEPARTMENTS` category, enforces channel order, pins versioned charters, and sets up per-channel webhooks.
- **Pure-Node PNG webhook personas:** Generates crisp 128x128 geometric PNG avatars using Node's built-in `zlib` and CRC32 with zero native image packages.
- **Zero-dependency Gateway & REST client:** Connects directly to Discord Gateway v10 WebSocket and REST API using Node 22 built-in `WebSocket` and `fetch`.
- **Owner ID lock & slash commands:** Strictly ignores any user ID other than `DISCORD_OWNER_ID`. Supports `/stop`, `/engine`, `/tier`, and `/resume`.
- **4-second burst coalescing:** Merges rapid multi-message bursts from the owner in the same channel into one coherent prompt before invoking the agent.
- **Auto-routing & parallel `#mention` fan-out:** Messages in `#orchestrator` auto-route by department keywords or fan out in parallel across tagged channels.
- **Offline `--selftest`:** Verifies PNG avatar generation, owner lock, auto-routing, fan-out, slash commands, JSONL thread isolation, and burst coalescing without needing a live Discord token.

## Quick start

```bash
git clone https://github.com/mohd-km/discord-agent.git
cd discord-agent
npm test
npm run selftest
```

To connect your own private Discord server (see [docs/server-template.md](docs/server-template.md)):

```bash
npm run setup
npm run sync
npm start
```

## Connected ecosystem

| Tool | Live Demo | Repository |
| --- | --- | --- |
| Digital Brain Architecture | [brain.mohammed-km.in](https://brain.mohammed-km.in) | Overview |
| Discord Agent Desk | [discord.mohammed-km.in](https://discord.mohammed-km.in) | [discord-agent](https://github.com/mohd-km/discord-agent) |
| Telegram Agent Control Desk | [telegram.mohammed-km.in](https://telegram.mohammed-km.in) | [telegram-agent](https://github.com/mohd-km/telegram-agent) |
| Personal Finance Tracker | [finance.mohammed-km.in](https://finance.mohammed-km.in) | [finance-tracker](https://github.com/mohd-km/finance-tracker) |
| Deep Research Report Desk | [desk.mohammed-km.in](https://desk.mohammed-km.in) | [research-desk](https://github.com/mohd-km/research-desk) |
| Software Build Pipeline | [builder.mohammed-km.in](https://builder.mohammed-km.in) | [build-pipeline](https://github.com/mohd-km/build-pipeline) |
| Health Companion | [fitness.mohammed-km.in](https://fitness.mohammed-km.in) | [health-companion](https://github.com/mohd-km/health-companion) |

## License

MIT. See [LICENSE](LICENSE).
