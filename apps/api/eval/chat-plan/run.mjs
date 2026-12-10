// Chat Trade Plan calculator eval (spec 2026-12-10-chat-plan-calculator-design §8): the agent on Ollama Cloud with
// calculate_plan, a synthetic market, no user data. Run from apps/api: node --env-file=../../.env eval/chat-plan/run.mjs
// Env: OLLAMA_API_KEY, OLLAMA_MODEL (default glm-5.3-flash), CHAT_AGENT_BUDGET_MS (default 15000).
// Writes results/<stamp>.json and .md for the owner to grade; counts only what is countable, never marks a pass.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createChatAssistant } from '../../src/chat/assistant.js';
import { createPlannerClient } from '../../src/chat/planner/client.js';
import { createAgent } from '../../src/chat/agent/agent.js';
import { previousTurns } from '../../../web/src/features/chat/context.js';
import { fixtureMarket, noPersonalData } from '../chat-planner/fixture.js';

if (!process.env.OLLAMA_API_KEY) throw new Error('OLLAMA_API_KEY is required.');
const here = path.dirname(fileURLToPath(import.meta.url));
const ids = process.argv.includes('--ids') ? new Set(process.argv[process.argv.indexOf('--ids') + 1].split(',')) : null;
const cases = JSON.parse(readFileSync(path.join(here, 'sets.json'), 'utf8')).cases.filter((c) => !ids || ids.has(c.id));
const model = process.env.OLLAMA_MODEL || 'glm-5.3-flash';
const client = createPlannerClient({ baseUrl: 'https://ollama.com', model, apiKey: process.env.OLLAMA_API_KEY, budgetMs: 15000 });
const agent = { model, ...createAgent({ client, budgetMs: Number(process.env.CHAT_AGENT_BUDGET_MS) || 15000, callTokens: 600 }) }; // as server.js with Ollama
const user = { id: 'eval', role: 'investor' };

async function ask(question, turns) {
  const logs = [];
  const debug = [];
  const bot = createChatAssistant({ market: fixtureMarket({}), ...noPersonalData, now: () => Date.now(), adapterTimeoutMs: 2000, agent, planCalc: true,
    plannerLog: (entry) => logs.push(entry), agentDebug: (entry) => debug.push(entry) });
  const started = performance.now();
  const reply = await bot.answer({ user, question, previousTurns: turns });
  return { reply, ms: Math.round(performance.now() - started), tools: logs.find((entry) => entry.mode === 'agent')?.tools ?? [], rejected: debug[0] ?? null };
}

const rows = [];
for (const c of cases) {
  const questions = c.turns ?? [c.question];
  const messages = [];
  let last;
  for (const question of questions) {
    last = await ask(question, previousTurns(messages));
    messages.push({ role: 'user', content: question }, { role: 'assistant', content: last.reply.content, items: last.reply.items });
  }
  const draft = last.reply.citations.find((citation) => citation.type === 'plan_draft') ?? null;
  rows.push({ id: c.id, expect: c.expect, question: questions.join(' ⟶ '), engine: last.reply.engine, intent: last.reply.intent,
    fallback: last.reply.plannerFallback ?? null, tools: last.tools, ms: last.ms, draft: draft?.plans ?? null, rejected: last.rejected, answer: last.reply.content });
  process.stdout.write(`${c.id} ${c.expect} → ${draft ? 'draft' : last.reply.intent} ${last.ms}ms\n`);
}

const count = (expect, test) => `${rows.filter((r) => r.expect === expect && test(r)).length}/${rows.filter((r) => r.expect === expect).length}`;
const summary = {
  model, at: new Date().toISOString(),
  served_with_draft_or_calculation: count('served', (r) => r.draft || r.tools.includes('calculate_plan:served')),
  asks_without_draft: count('asks', (r) => !r.draft && r.answer.includes('?')),
  refuses_choice_without_draft: count('refuses_choice', (r) => !r.draft),
  fallbacks: rows.filter((r) => r.fallback).map((r) => `${r.id}:${r.fallback}`),
  median_ms: rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)],
};
const stamp = summary.at.replace(/[:.]/g, '-');
mkdirSync(path.join(here, 'results'), { recursive: true });
writeFileSync(path.join(here, 'results', `${stamp}.json`), JSON.stringify({ summary, rows }, null, 2));
writeFileSync(path.join(here, 'results', `${stamp}.md`), [`# Chat plan eval ${summary.at} (${model})`, '', '```json', JSON.stringify(summary, null, 2), '```', '',
  ...rows.map((r) => `## ${r.id} (${r.expect}) — ${r.draft ? 'draft' : r.intent}, ${r.ms} ms, tools ${r.tools.join(', ') || '-'}\n\n**Hỏi:** ${r.question}\n\n${r.answer}\n`)].join('\n'));
console.log(JSON.stringify(summary, null, 2));
