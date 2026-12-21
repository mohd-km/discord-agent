'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

/**
 * Pluggable agent runner supporting:
 * - cli (claude, codex, gemini)
 * - webhook (POST JSON to AGENT_WEBHOOK_URL)
 * - openai (OpenAI-compatible chat completions API)
 * - mock (deterministic local responder for --selftest and offline demos)
 */
async function runAgent({ department, prompt, history = [], engine, tier = 'fast', signal, specialists = [] }) {
  const mode = (process.env.AGENT_RUNNER || 'mock').toLowerCase();
  const chosenEngine = engine || process.env.AGENT_CLI_ENGINE || 'claude';
  const contextLines = history.slice(-6).map((h) => `${h.role}: ${h.content}`).join('\n');
  const fullPrompt = [
    `Department: #${department}`,
    `Effort tier: ${tier}`,
    contextLines ? `Recent department context:\n${contextLines}` : '',
    specialists.length ? `To hand off the project, start your reply with one active specialist mention followed by a brief: ${specialists.map(id => '@' + id).join(', ')}.` : '',
    `User request: ${prompt}`,
  ].filter(Boolean).join('\n\n');

  if (mode === 'mock') {
    return {
      ok: true,
      runner: 'mock',
      engine: chosenEngine,
      tier,
      text: `[#${department} · ${chosenEngine}/${tier}] Handled in isolated department context: "${prompt.slice(0, 120)}"`,
    };
  }

  if (mode === 'cli') {
    const args = chosenEngine === 'codex' ? ['exec', fullPrompt] :
      ['claude', 'gemini', 'agy'].includes(chosenEngine) ? ['-p', fullPrompt] : [fullPrompt];
    const { stdout } = await execFileAsync(chosenEngine, args, { timeout: 120000, signal });
    return { ok: true, runner: 'cli', engine: chosenEngine, tier, text: stdout.trim() };
  }

  if (mode === 'webhook' && process.env.AGENT_WEBHOOK_URL) {
    const res = await fetch(process.env.AGENT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ department, prompt, history, engine: chosenEngine, tier, specialists }),
      signal: signal || AbortSignal.timeout(60000),
    });
    const data = await res.json();
    return { ok: res.ok, runner: 'webhook', engine: chosenEngine, tier, text: data.reply || data.text || JSON.stringify(data), handoff: data.handoff };
  }

  if (mode === 'openai' && process.env.OPENAI_API_KEY) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: `You are the ${department} department agent. Keep replies crisp and structured.` },
          { role: 'user', content: fullPrompt },
        ],
      }),
      signal: signal || AbortSignal.timeout(45000),
    });
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content?.trim() || 'No response';
    return { ok: res.ok, runner: 'openai', engine: chosenEngine, tier, text };
  }

  throw new Error(`Unsupported or unconfigured AGENT_RUNNER: ${mode}`);
}

module.exports = { runAgent };
