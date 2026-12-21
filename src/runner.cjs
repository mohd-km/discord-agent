'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');
const { randomUUID } = require('node:crypto');

const execFileAsync = promisify(execFile);

/**
 * Pluggable agent runner supporting:
 * - cli (claude, codex, gemini)
 * - webhook (POST JSON to AGENT_WEBHOOK_URL)
 * - openai (OpenAI-compatible chat completions API)
 * - mock (deterministic local responder for --selftest and offline demos)
 */
async function runAgent({ department, prompt, history = [], engine, tier = 'fast', signal, specialists = [], scopeKey = `discord:department:${department}`, instructions }) {
  const mode = (process.env.AGENT_RUNNER || 'mock').toLowerCase();
  const chosenEngine = engine || process.env.AGENT_CLI_ENGINE || 'claude';
  const contextLines = history.slice(-6).map((h) => `${h.role}: ${h.content}`).join('\n');
  const fullPrompt = [
    `Department: #${department}`,
    `Effort tier: ${tier}`,
    typeof instructions === 'string' && instructions.trim() ? `Role instructions: ${instructions}` : '',
    contextLines ? `Recent department context:\n${contextLines}` : '',
    specialists.length ? `To hand off the project, start your reply with one active specialist mention followed by a brief: ${specialists.map(id => '@' + id).join(', ')}.` : '',
    `User request: ${prompt}`,
  ].filter(Boolean).join('\n\n');

  if (mode === 'input-engine') {
    const text = await sendInputTurn({
      messageId: randomUUID(), scopeKey, text: prompt, mode: 'chat', effort: tier,
      context: {
        source: 'discord', department, instructions,
        ...(specialists.length ? { handoff: `To hand off the project, start your reply with one active specialist mention followed by a brief: ${specialists.map(id => '@' + id).join(', ')}.` } : {}),
      },
      history: history.map(({ role, content }) => ({ role, text: content })),
    }, signal);
    return { ok: true, runner: mode, tier, text };
  }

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
      body: JSON.stringify({ department, prompt, history, engine: chosenEngine, tier, specialists, instructions, scopeKey }),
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

async function sendInputTurn(request, signal) {
  const { INPUT_ENGINE_URL: url, INPUT_ENGINE_API_TOKEN: token } = process.env;
  if (!url) throw new Error('Set INPUT_ENGINE_URL to the Input Engine chat endpoint');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(request),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error(`Input Engine returned ${response.status}`);
  const events = (await response.text()).split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
  const error = events.find(event => event.type === 'error');
  if (error) throw new Error(error.message || 'Input Engine request failed');
  const done = events.find(event => event.type === 'done');
  if (!done) throw new Error('Incomplete Input Engine response');
  return done.text ?? events.filter(event => event.type === 'delta').map(event => event.text).join('');
}

module.exports = { runAgent };
