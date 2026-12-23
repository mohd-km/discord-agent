const CHANNELS = [
  {
    key: 'memory', group: 'cmd', name: 'general', color: '#111111', persona: 'Memory Desk', abbr: 'MD',
    topic: 'Ask a question here or mention an assistant to bring it into the discussion.',
    charter: 'Use this room for everyday questions. Each project keeps its own history.',
    bridgeName: 'Memory Hub', bridgeUrl: 'https://hub.mohammed-km.in/',
    keywords: [],
    seed: [
      { author: 'Owner', bot: false, color: '#374151', abbr: 'OW', time: '09:12', text: 'Can we compare two ideas for our next release?' },
      { author: 'Memory Desk', bot: true, color: '#111111', abbr: 'MD', time: '09:12', text: 'Sure. Mention the research and build assistants to get both perspectives.' },
    ],
  },
  {
    key: 'research', group: 'dept', name: 'research', color: '#1d4ed8', persona: 'Research Desk', abbr: 'RD',
    topic: 'Cited briefs, deep reading, and market synthesis.',
    charter: 'Pinned Charter [v1]: Dedicated room for deep research and cited briefs. Mirrors silently to Research App.',
    bridgeName: 'Research App', bridgeUrl: 'https://desk.mohammed-km.in/',
    keywords: ['research', 'paper', 'report', 'study', 'market', 'benchmark', 'analysis', 'brief'],
    seed: [
      { author: 'Owner', bot: false, color: '#374151', abbr: 'OW', time: '10:04', text: 'Summarize the key tradeoffs between static edge caching and dynamic SSR for portfolio demos.' },
      { author: 'Research Desk', bot: true, color: '#1d4ed8', abbr: 'RD', time: '10:04', text: 'Static edge caching serves HTML and immutable assets in under 40ms with zero cold starts and zero server spend. Dynamic SSR only pays off when pages require per-request auth or live database queries. Saved brief to Research App.' },
    ],
  },
  {
    key: 'build', group: 'dept', name: 'build', color: '#047857', persona: 'Build Desk', abbr: 'BD',
    topic: 'Engineering, specs, tests, and verified releases.',
    charter: 'Pinned Charter [v1]: Dedicated room for architecture, code, tests, and verified releases. Mirrors silently to Build App.',
    bridgeName: 'Build App', bridgeUrl: 'https://builder.mohammed-km.in/',
    keywords: ['build', 'code', 'bug', 'deploy', 'test', 'api', 'ui', 'script', 'caching'],
    seed: [
      { author: 'Owner', bot: false, color: '#374151', abbr: 'OW', time: '11:20', text: 'Run the offline selftest before tagging the v1 release.' },
      { author: 'Build Desk', bot: true, color: '#047857', abbr: 'BD', time: '11:20', text: 'Selftest passed (5/5): PNG avatar CRC32 valid, owner lock enforced, auto-router + #mention fan-out verified, 4s burst coalescer merged rapid lines. Status mirrored to Build App.' },
    ],
  },
  {
    key: 'network', group: 'dept', name: 'network', color: '#111111', persona: 'Network Desk', abbr: 'ND',
    topic: 'Relationships, circles, and warm introductions.',
    charter: 'Pinned Charter [v1]: Dedicated room for contacts, meeting prep, and warm intro paths. Mirrors silently to Network App.',
    bridgeName: 'Network App', bridgeUrl: 'https://people.mohammed-km.in/',
    keywords: ['network', 'contact', 'intro', 'meeting', 'follow-up', 'circle'],
    seed: [
      { author: 'Network Desk', bot: true, color: '#111111', abbr: 'ND', time: '12:05', text: 'Prepared 3-bullet meeting prep for your afternoon coffee chat from prior conversation notes in Network App.' },
    ],
  },
  {
    key: 'operations', group: 'dept', name: 'operations', color: '#b45309', persona: 'Operations Desk', abbr: 'OD',
    topic: 'Finance ledger, recurring bills, and admin.',
    charter: 'Pinned Charter [v1]: Dedicated room for recurring budgets, email-ingested expenses, and contracts. Mirrors silently to Operations App.',
    bridgeName: 'Operations App', bridgeUrl: 'https://finance.mohammed-km.in/',
    keywords: ['finance', 'expense', 'budget', 'invoice', 'bill', 'subscription', 'tax'],
    seed: [
      { author: 'Operations Desk', bot: true, color: '#b45309', abbr: 'OD', time: '14:15', text: 'Email ingestion matched City Electric Utility ($88) as paid and categorized 2 new card alerts with 0 LLM calls. View full 6-month charts in Operations App.' },
    ],
  },
  {
    key: 'health', group: 'dept', name: 'health', color: '#0f766e', persona: 'Health Desk', abbr: 'HD',
    topic: 'Workouts, nutrition, sleep, and medical logs.',
    charter: 'Pinned Charter [v1]: Dedicated room for daily workouts, nutrition, and sleep trends. Mirrors silently to Health App.',
    bridgeName: 'Health App', bridgeUrl: 'https://fitness.mohammed-km.in/',
    keywords: ['health', 'workout', 'diet', 'sleep', 'protein', 'run', 'gym'],
    seed: [
      { author: 'Health Desk', bot: true, color: '#0f766e', abbr: 'HD', time: '18:30', text: 'Logged 5 km evening run and 110g protein target. Ready to adjust tomorrow\'s session if your legs feel heavy — one-way reminders stay in Health App push.' },
    ],
  },
  {
    key: 'council', group: 'proj', name: 'team', color: '#6d28d9', persona: 'Team chat', abbr: 'PC',
    topic: 'Compare suggestions from several assistants.',
    charter: 'Choose an assistant or let the team decide who can help.',
    bridgeName: 'Agent Council', bridgeUrl: 'https://council.mohammed-km.in/',
    keywords: ['council', 'civilization', 'reflect', 'worldview'],
    seed: [
      { author: 'Team chat', bot: true, color: '#6d28d9', abbr: 'PC', time: '10:30', text: 'What decision would you like to discuss?' },
    ],
  },
  {
    key: 'personal-os', group: 'proj', name: 'personal-os', color: '#334155', persona: 'Project War Room', abbr: 'PO',
    topic: 'Plan the next release here.',
    charter: 'This room keeps the notes and decisions for one project.',
    bridgeName: 'Personal OS', bridgeUrl: 'https://brain.mohammed-km.in/',
    keywords: ['project', 'roadmap', 'release'],
    seed: [
      { author: 'Project War Room', bot: true, color: '#334155', abbr: 'PO', time: '11:05', text: 'Ready to review the next release.' },
    ],
  },
];

let activeKey = 'memory';
const prefs = Object.fromEntries(CHANNELS.map((c) => [c.key, { engine: 'claude', tier: 'fast' }]));
const threads = Object.fromEntries(CHANNELS.map((c) => [c.key, [...c.seed]]));

const $ = (id) => document.getElementById(id);
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function nowStr() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderSidebar() {
  const makeBtn = (c) => `
    <button class="chan-btn ${c.key === activeKey ? 'active' : ''}" data-chan="${c.key}">
      <span class="chan-left"><span class="chan-dot" style="background:${c.color}"></span>#${c.name}</span>
    </button>
  `;
  $('cmd-list').innerHTML = CHANNELS.filter((c) => c.group === 'cmd').map(makeBtn).join('');
  $('dept-list').innerHTML = CHANNELS.filter((c) => c.group === 'dept').map(makeBtn).join('');
  if ($('proj-list')) $('proj-list').innerHTML = CHANNELS.filter((c) => c.group === 'proj').map(makeBtn).join('');
  document.querySelectorAll('[data-chan]').forEach((b) => {
    b.addEventListener('click', () => {
      activeKey = b.getAttribute('data-chan');
      renderAll();
    });
  });
}

function renderChat() {
  const ch = CHANNELS.find((c) => c.key === activeKey);
  const p = prefs[activeKey];
  $('active-name').textContent = ch.name;
  $('active-topic').textContent = ch.topic;
  $('pref-badge').textContent = `${p.engine} · ${p.tier}`;
  $('bridge-link').textContent = `Bridges to ${ch.bridgeName}`;
  $('bridge-link').href = ch.bridgeUrl;
  $('charter-bar').textContent = ch.charter;
  $('msg-input').placeholder = `Message #${ch.name} or run /engine, /tier, /resume, /stop...`;

  const list = threads[activeKey];
  $('messages').innerHTML = list.map((m) => `
    <div class="msg">
      <div class="avatar" style="background:${m.color}">${esc(m.abbr)}</div>
      <div class="msg-body">
        <div class="msg-meta">
          <span class="msg-author">${esc(m.author)}</span>
          ${m.bot ? '<span class="webhook-tag">WEBHOOK</span>' : ''}
          <span class="msg-time">${esc(m.time)}</span>
        </div>
        <div class="msg-text">${esc(m.text)}</div>
      </div>
    </div>
  `).join('');
  $('messages').scrollTop = $('messages').scrollHeight;
}

function renderAll() {
  renderSidebar();
  renderChat();
}

function handleInput(raw) {
  const text = raw.trim();
  if (!text) return;
  const ch = CHANNELS.find((c) => c.key === activeKey);
  const p = prefs[activeKey];

  threads[activeKey].push({ author: 'Owner', bot: false, color: '#374151', abbr: 'OW', time: nowStr(), text });

  if (text.startsWith('/')) {
    const [cmd, arg] = text.slice(1).split(/\s+/);
    let reply = '';
    if (cmd === 'engine') {
      p.engine = (arg || 'codex').toLowerCase();
      reply = `Updated #${ch.name} engine to ${p.engine}. Future turns in this channel will run on ${p.engine} without affecting other departments.`;
    } else if (cmd === 'tier') {
      p.tier = arg === 'think' ? 'think' : 'fast';
      reply = `Updated #${ch.name} effort tier to ${p.tier}.`;
    } else if (cmd === 'stop') {
      reply = `Cancelled any in-flight agent process in #${ch.name}.`;
    } else if (cmd === 'resume') {
      reply = `Loaded last ${threads[activeKey].length - 1} turns from local room store (rooms.db :: #${ch.name}).`;
    } else {
      reply = `Supported commands: /engine <claude|codex|gemini>, /tier <fast|think>, /resume, /stop.`;
    }
    threads[activeKey].push({ author: ch.persona, bot: true, color: ch.color, abbr: ch.abbr, time: nowStr(), text: reply });
    renderAll();
    return;
  }

  // Check Reply continuity
  if (/^reply:/i.test(text)) {
    const cleanReply = text.replace(/^reply:\s*/i, '');
    threads[activeKey].push({
      author: ch.persona,
      bot: true,
      color: ch.color,
      abbr: ch.abbr,
      time: nowStr(),
      text: `[Reply Continuity · thread #${ch.name}] Attached parent turn context, executed "${cleanReply}", and mirrored state silently to ${ch.bridgeName} (0 completion pings sent).`,
    });
    renderAll();
    return;
  }

  // Check @mention or #mention specialist handoff (active-agent gated, 3-hop cap)
  const mentioned = CHANNELS.filter((c) => c.group === 'dept' && new RegExp(`[@#]${c.key}\\b`, 'i').test(text));
  if (mentioned.length > 0) {
    const hops = Math.min(mentioned.length + 1, 3);
    const lines = mentioned.map((m, idx) => `Hop ${idx + 1}/3 · @${m.name} (active agent verified · ${prefs[m.key].engine}/${prefs[m.key].tier}): Scoped handoff completed -> silent mirror to ${m.bridgeName}.`);
    threads[activeKey].push({
      author: 'Desk Coordinator',
      bot: true,
      color: '#111111',
      abbr: 'DC',
      time: nowStr(),
      text: `Active-agent gated @mention handoff (${hops}/3 hops used, 3-hop cap enforced):\n${lines.join('\n')}\n\nCoordinator synthesized reply in room #${ch.name} and mirrored silently to Memory Hub.`,
    });
    renderAll();
    return;
  }

  // Auto-route from #general if keyword matches
  let target = ch;
  if (activeKey === 'memory') {
    const lower = text.toLowerCase();
    const match = CHANNELS.find((c) => c.keywords.some((kw) => lower.includes(kw)));
    if (match) target = match;
  }

  const tp = prefs[target.key];
  const note = target.key !== activeKey ? `(Auto-routed from #general to #${target.name}) ` : '';
  threads[activeKey].push({
    author: target.persona,
    bot: true,
    color: target.color,
    abbr: target.abbr,
    time: nowStr(),
    text: `${note}[${tp.engine} · ${tp.tier}] Handled inside isolated #${target.name} context and bridged to ${target.bridgeName}: "${text}"`,
  });
  renderAll();
}

$('msg-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const val = $('msg-input').value;
  $('msg-input').value = '';
  handleInput(val);
});

document.querySelectorAll('.q-chip').forEach((btn) => {
  btn.addEventListener('click', () => handleInput(btn.getAttribute('data-cmd')));
});

renderAll();
