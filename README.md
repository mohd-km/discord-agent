# Discord Agent Desk

A zero-dependency Node.js Discord server bridge and declarative multi-channel agent desk for running a private workspace with configurable function channels and project rooms.

Live interactive demo: [discord.mohammed-km.in](https://discord.mohammed-km.in/)

![Discord Agent Desk desktop screenshot](docs/screenshot-desktop.png)

## Why a multi-channel department model matters

Running every task through one long chat window creates context bleed: engineering logs collide with budget notes, research citations mix with workout logs, and you spend tokens re-explaining which project you mean.

Splitting work into a top-level `#memory` front door (renamed from `#mkm`, preserving `mkm`/`memory`/`orchestrator` internal aliases), **5 mutually exclusive specialist departments** (`#research`, `#build`, `#operations`, `#network`, `#health`; `#orchestrator` retired), and **`#council` pinned at position 0 atop `projects`** ahead of `#<project-slug>` war rooms is an **efficiency measure**:
- Each channel carries its own pinned charter, dedicated local JSONL thread store, and default coding engine or effort tier.
- **Two-way conversation-only standard across all 6 persona channels** (`#memory`, `#research`, `#build`, `#operations`, `#network`, `#health`): persona channels are strictly for back-and-forth dialogue with intelligent assistants; one-way reminders and status pings route to app push notifications instead.
- **Fail-open Memory <-> Council mirroring:** `#council` sits pinned at position 0 atop `projects` (protected as a reserved slug) and mirrors fail-open with the docked Personal Council in [Memory Hub](https://hub.mohammed-km.in) and [Agent Council](https://council.mohammed-km.in).
- Sending a message in `#memory` either auto-routes to the matching specialist department or runs a parallel `#mention` fan-out (for example, `#research #build compare local vector stores`) and returns one unified synthesis.

## Core features

- **Declarative provisioning (`--sync-once`):** Driven by a single `departments.json` config that creates the `DEPARTMENTS` category, enforces channel order, pins versioned charters, and sets up per-channel webhooks.
- **Pure-Node PNG webhook personas:** Generates crisp 128x128 geometric PNG avatars using Node's built-in `zlib` and CRC32 with zero native image packages.
- **Zero-dependency Gateway & REST client:** Connects directly to Discord Gateway v10 WebSocket and REST API using Node 22 built-in `WebSocket` and `fetch`.
- **Owner ID lock & slash commands:** Strictly ignores any user ID other than `DISCORD_OWNER_ID`. Supports `/stop`, `/engine`, `/tier`, and `/resume`.
- **4-second burst coalescing:** Merges rapid multi-message bursts from the owner in the same channel into one coherent prompt before invoking the agent.
- **Auto-routing & parallel `#mention` fan-out:** Messages in `#memory` (preserving `mkm`/`memory`/`orchestrator` aliases) auto-route by department keywords or fan out in parallel across tagged channels.
- **Offline `--selftest`:** Verifies PNG avatar generation, owner lock, auto-routing, fan-out, slash commands, JSONL thread isolation, and burst coalescing without needing a live Discord token.
- **Unified I/O channel adapters (`channels.example.json` + `src/io-channels.cjs`):** Defines active, inbound-only, disabled, and retired channels in one registry with fail-closed validation, sender verification, message chunking, and formatting rules.
- **Zero-token cross-channel approval clearing (`ApprovalClearingBus`):** Tracks pending approval cards across surfaces (such as Discord and a web console). Once you act on a card from another surface, the bus marks it settled locally and clears stale Discord cards and sidecar files with zero model calls.

## Unified channel adapter & approval clearing

Copy `channels.example.json` to configure which channels are active, disabled, or retired. Every channel follows the same inbound normalization, outbound formatting, and card-clearing contract:

```js
const { loadChannelRegistry, normalizeInbound, formatOutbound, ApprovalClearingBus } = require('./src/io-channels.cjs');

const registry = loadChannelRegistry('./channels.example.json');
const inbound = normalizeInbound(registry, 'discord', { subchannel: 'ops', sender_id: 'owner-1', text: 'status' }, { ownerId: 'owner-1' });
const outbound = formatOutbound(registry, 'discord', { text: 'Build ready. Pass rate 98.6%.' });

const bus = new ApprovalClearingBus({ registry, ledgerPath: './data/waiting-refs.json', approvalsDir: './data/approvals' });
bus.registerPendingCard({ itemId: 'card_42', channel: 'discord', ref: { channel_id: '100', message_id: '200' } });
await bus.clearPendingCard({
  itemId: 'card_42',
  sourceChannel: 'web_app',
  decision: 'approved',
  onDeleteCard: async ({ channel_id, message_id }) => ({ ok: true }),
});
```

Retired channels fail closed for inbound messages and point callers to their replacement channel (`shim_to: "discord"`). Dry runs (`dryRun: true`) return the exact clearing receipt without deleting sidecar files or invoking delete callbacks.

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
| Agent Council | [council.mohammed-km.in](https://council.mohammed-km.in) | [agent-council](https://github.com/mohd-km/agent-council) |
| Personal Agent Memory Hub | [hub.mohammed-km.in](https://hub.mohammed-km.in) | [memory-hub](https://github.com/mohd-km/memory-hub) |
| Discord Agent Desk | [discord.mohammed-km.in](https://discord.mohammed-km.in) | [discord-agent](https://github.com/mohd-km/discord-agent) |
| Telegram Agent Control Desk | [telegram.mohammed-km.in](https://telegram.mohammed-km.in) | [telegram-agent](https://github.com/mohd-km/telegram-agent) |
| Personal Finance Tracker | [finance.mohammed-km.in](https://finance.mohammed-km.in) | [finance-tracker](https://github.com/mohd-km/finance-tracker) |
| Deep Research Report Desk | [desk.mohammed-km.in](https://desk.mohammed-km.in) | [research-desk](https://github.com/mohd-km/research-desk) |
| Software Build Pipeline | [builder.mohammed-km.in](https://builder.mohammed-km.in) | [build-pipeline](https://github.com/mohd-km/build-pipeline) |
| Health Companion | [fitness.mohammed-km.in](https://fitness.mohammed-km.in) | [health-companion](https://github.com/mohd-km/health-companion) |

## License

MIT. See [LICENSE](LICENSE).

## Project rooms

Project rooms are opt-in. Add a `projects` array to your `departments.json` or point `DISCORD_CONFIG` to your private config file.

```json
[
  {
    "function": "build",
    "project": "sample",
    "enabled": true,
    "coordinator": "coordinator",
    "agents": { "reviewer": { "active": true, "engine": "codex", "instructions": "Review test coverage and failure handling." } }
  }
]
```

The first `/project sample Check the build` message in the function channel, or the first app mirror, creates the Discord thread. Set `channelId` to use an existing dedicated text channel, or `threadId` to bind an existing thread. Give the bot access to that channel. An agent entry can set `instructions` and an effort `tier`; the CLI runner also honors its `engine`. The function/project pair and project turn history are stored in `data/projects.sqlite`. Start an ordinary message in the thread to reach its coordinator, start with `@reviewer` to select the active specialist, or use Discord Reply to bring a specific saved turn into scope. A runner can request another active specialist by starting its output with `@name`. Each chain permits up to three handoffs and skips agents already visited. Inside a bound room, `/resume` reads only that project history and `/stop` cancels runs in that room. Set project runner preferences in its config.

Give the bot permission to create public threads and send messages in threads within your private server. After `npm run sync`, a trusted app can mirror a status without triggering a run or notifying channel members:

```sh
node src/daemon.cjs --mirror build sample "Build checks passed"
```

The CLI and daemon share the same channel cache and `DISCORD_DATA_DIR`. If Discord creates the thread but the local binding has not been saved, configure the existing thread ID explicitly before retrying.

## Connecting with sibling tools

- To send Discord turns through [Input Engine](https://github.com/mohd-km/input-engine), set `AGENT_RUNNER=input-engine`, point `INPUT_ENGINE_URL` to its `/api/chat` endpoint, and match `INPUT_ENGINE_API_TOKEN` when the endpoint requires it. Input Engine chooses its configured backend. Discord continues to own channel routing, project history and specialist handoffs. Add a link to a department’s `charter` only if you want that link pinned in its Discord channel.

- [Memory Hub](https://github.com/mohd-km/memory-hub) can mirror selected job progress by calling `node src/daemon.cjs --mirror build sample "$summary"` from its trusted task hook. From a Discord-side runner, use `hub-track context-handoff cli "<context-id>" "<instruction>"` to open an authorized continuation.
- Use [Agent Engine](https://github.com/mohd-km/agent-engine) as a runner via `AGENT_RUNNER=cli`. Point `AGENT_CLI_ENGINE` at a local executable script whose body is `exec agent-mesh run -- "$1"`.
- [Inbound Email Agent](https://github.com/mohd-km/inbound-email-agent) can use the same `--mirror` command as its `createIntake({ resultSink })` hook. Pass an explicitly selected result summary as the final argument.
- A [People Network](https://github.com/mohd-km/people-network) host can mirror a selected meeting-prep or warm-path update with `node src/daemon.cjs --mirror network sample "$summary"` after enabling `sample` for the network function. Keep contact records inside the source app.
