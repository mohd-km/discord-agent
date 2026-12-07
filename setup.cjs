'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
const { stdin: input, stdout: output } = require('process');

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\nDiscord Agent Desk Setup\n');
    const token = (await rl.question('Discord Bot Token (leave blank for offline selftest): ')).trim();
    const guildId = (await rl.question('Discord Server (Guild) ID: ')).trim();
    const ownerId = (await rl.question('Your Discord User ID (owner lock): ')).trim();
    const runner = (await rl.question('Agent runner (cli / webhook / openai / mock) [cli]: ')).trim() || 'cli';
    const engine = (await rl.question('Default CLI engine (claude / codex / gemini) [claude]: ')).trim() || 'claude';

    const root = __dirname;
    if (!fs.existsSync(path.join(root, 'departments.json'))) {
      fs.copyFileSync(path.join(root, 'departments.example.json'), path.join(root, 'departments.json'));
    }
    const env = [
      `DISCORD_BOT_TOKEN=${token}`,
      `DISCORD_GUILD_ID=${guildId}`,
      `DISCORD_OWNER_ID=${ownerId}`,
      `AGENT_RUNNER=${runner}`,
      `AGENT_CLI_ENGINE=${engine}`,
      'AGENT_DEFAULT_TIER=fast',
      'DISCORD_BURST_MS=4000',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(root, '.env'), env, 'utf8');
    console.log('\nSaved .env and departments.json.');
    console.log('Run `npm test` to verify offline, `npm run sync` to provision channels, and `npm start` to connect.\n');
  } finally {
    rl.close();
  }
}

main();
