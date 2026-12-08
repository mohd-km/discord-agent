# Optional Discord Server Template Guide

You do not need to create channels by hand. Running `npm run sync` (`node src/daemon.cjs --sync-once`) provisions the entire server declaratively from `departments.json`.

If you prefer to start from a fresh private Discord server before running `npm run sync`:

1. Create a new private server in Discord (e.g. `Agent Desk`).
2. Create a Discord Application in the Discord Developer Portal and add a Bot user.
3. Enable **Message Content Intent** under Bot -> Privileged Gateway Intents.
4. Invite the bot to your private server with permissions:
   - Manage Channels
   - Manage Webhooks
   - Send Messages
   - Manage Messages (for pinning charters)
   - Read Message History
   - Use Application Commands
5. Enable Developer Mode in Discord settings, copy your Server ID (`DISCORD_GUILD_ID`) and your User ID (`DISCORD_OWNER_ID`), and run:

```bash
npm run setup
npm run sync
npm start
```

`--sync-once` creates the `DEPARTMENTS` category, orders `#orchestrator`, `#research`, `#build`, `#network`, `#operations`, and `#health`, pins versioned charters, generates and uploads the geometric PNG webhook avatars, and registers `/stop`, `/engine`, `/tier`, and `/resume`.
