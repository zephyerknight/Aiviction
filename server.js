import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
loadEnv();
const port = Number(process.env.PORT || 3000);
const stages = [
  { id: 1, title: 'Opening Statements', brief: 'Independently analyse the user question and propose an initial answer. You have not seen other models’ responses. State assumptions and your reasoning.' },
  { id: 2, title: 'Open Discussion', brief: 'Review the other participants’ opening statements. Identify their strongest ideas, weaknesses, missing assumptions, and questions. Keep your own perspective.' },
  { id: 3, title: 'Counterarguments', brief: 'Respond to the critiques of your own opening. Defend what still holds, acknowledge valid criticism, and revise where warranted.' },
  { id: 4, title: 'Negotiation & Refinement', brief: 'Use all statements so far to offer your best refined recommendation. Seek practical common ground while preserving any genuine disagreement.' },
];
const participants = [
  { id: 'gpt', name: 'GPT', provider: 'OpenAI', key: 'OPENAI_API_KEY' },
  { id: 'gemini', name: 'Gemini', provider: 'Google', key: 'GEMINI_API_KEY' },
  { id: 'claude', name: 'Claude', provider: 'Anthropic', key: 'ANTHROPIC_API_KEY' },
];

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/api/status') {
    return json(res, 200, { mode: participants.some(p => process.env[p.key]) ? 'live' : 'demo', providers: participants.map(p => ({ id: p.id, configured: Boolean(process.env[p.key]) })) });
  }
  if (req.method === 'POST' && req.url === '/api/conference') {
    try {
      const body = await readJson(req);
      const question = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1500) : '';
      if (!question || question.length > 5000) return json(res, 400, { error: 'Enter a question up to 5,000 characters.' });
      const result = await runConference(question, note, normalizeAttachments(body.attachments));
      return json(res, 200, result);
    } catch (error) {
      return json(res, error.status || 500, { error: error.message || 'The conference could not be completed.' });
    }
  }
  if (req.method === 'POST' && req.url === '/api/chat') {
    try {
      const body = await readJson(req);
      const question = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const participant = participants.find(p => p.id === body.model);
      if (!participant) return json(res, 400, { error: 'Choose ChatGPT, Gemini, or Claude.' });
      if (!question || question.length > 5000) return json(res, 400, { error: 'Enter a message up to 5,000 characters.' });
      const history = Array.isArray(body.history) ? body.history.slice(-12).filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string').map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 3000)}`).join('\n') : '';
      const input = history ? `Recent conversation:\n${history}` : 'Answer the next user message directly.';
      const attachments = normalizeAttachments(body.attachments);
      const live = Boolean(process.env[participant.key]);
      const response = await invoke(participant, question, 'You are a helpful assistant in Aiviction single-model chat. Answer the user directly and naturally.', input, live ? null : `single:${participant.id}`, attachments);
      return json(res, 200, { ...response, mode: live ? 'live' : 'demo' });
    } catch (error) {
      return json(res, error.status || 500, { error: error.message || 'The model could not respond.' });
    }
  }
  if (req.method === 'GET') {
    const requested = req.url === '/' ? 'index.html' : decodeURIComponent(req.url.slice(1).split('?')[0]);
    const file = path.resolve(root, 'public', requested);
    if (!file.startsWith(path.resolve(root, 'public') + path.sep)) return json(res, 403, { error: 'Forbidden' });
    try {
      const contents = await readFile(file);
      res.writeHead(200, { 'Content-Type': file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8' });
      return res.end(contents);
    } catch { return json(res, 404, { error: 'Not found' }); }
  }
  json(res, 404, { error: 'Not found' });
});

async function runConference(question, note, attachments = []) {
  const live = participants.some(p => process.env[p.key]);
  // Stage 1 is deliberately isolated: all three calls run in parallel with only the user prompt.
  const openings = await Promise.all(participants.map(p => invoke(p, question, 'You are a participant in Aiviction, an AI round-table. Give a clear, independent opening statement.', stages[0].brief, live ? null : `opening:${p.id}`, attachments)));
  const record = [stageRecord(stages[0], openings)];
  const discussionContext = openings.map(x => `${x.model}: ${x.text}`).join('\n\n');
  const discussion = await Promise.all(participants.map(p => invoke(p, question, 'You are a participant in Aiviction. Be candid, constructive, and specific.', `${stages[1].brief}\n\nOpening statements:\n${discussionContext}`, live ? null : `discussion:${p.id}`, attachments)));
  record.push(stageRecord(stages[1], discussion));
  const discussionContext2 = discussion.map(x => `${x.model}: ${x.text}`).join('\n\n');
  const counters = await Promise.all(participants.map((p, i) => invoke(p, question, 'You are a participant in Aiviction. Address criticism fairly and say when you have changed your mind.', `${stages[2].brief}\n\nYour opening statement:\n${openings[i].text}\n\nDiscussion and critiques:\n${discussionContext2}${note ? `\n\nUser intervention: ${note}` : ''}`, live ? null : `counter:${p.id}`, attachments)));
  record.push(stageRecord(stages[2], counters));
  const allContext = [...openings, ...discussion, ...counters].map(x => `${x.model}: ${x.text}`).join('\n\n');
  const refined = await Promise.all(participants.map(p => invoke(p, question, 'You are a participant in Aiviction. Refine the solution without inventing agreement.', `${stages[3].brief}\n\nConference so far:\n${allContext}${note ? `\n\nUser intervention: ${note}` : ''}`, live ? null : `refine:${p.id}`, attachments)));
  record.push(stageRecord(stages[3], refined));
  const final = await synthesize(question, openings, discussion, counters, refined, note, live, attachments);
  if (!live && attachments.length) final.text += '\n\nAttached files were not analyzed in demo mode.';
  record.push(stageRecord({ id: 5, title: 'Final Verdict' }, [final]));
  return { mode: live ? 'live' : 'demo', stages: record, verdict: final.text, partial: record.flatMap(s => s.contributions).some(c => c.error) };
}

function stageRecord(stage, contributions) { return { id: stage.id, title: stage.title, contributions }; }

async function invoke(participant, question, system, instruction, demoKey, attachments = []) {
  try {
    if (demoKey) return { model: participant.name, text: mockReply(participant.id, demoKey, question) };
    const key = process.env[participant.key];
    if (!key) return { model: participant.name, text: `No ${participant.provider} API key configured. Add ${participant.key} to .env to include this participant in live conferences.`, error: true };
    const model = process.env[{ gpt: 'OPENAI_MODEL', gemini: 'GEMINI_MODEL', claude: 'ANTHROPIC_MODEL' }[participant.id]] || ({ gpt: 'gpt-4.1-mini', gemini: 'gemini-3.8-flash', claude: 'claude-haiku-4-5-20251001' })[participant.id];
    const text = participant.id === 'gpt' ? await openAI(key, model, system, `${instruction}\n\nUser question: ${question}`, attachments)
      : participant.id === 'gemini' ? await gemini(key, model, system, `${instruction}\n\nUser question: ${question}`, attachments)
      : await anthropic(key, model, system, `${instruction}\n\nUser question: ${question}`, attachments);
    return { model: participant.name, text };
  } catch (e) { return { model: participant.name, text: `This participant could not respond: ${e.message}`, error: true }; }
}

async function synthesize(question, openings, discussion, counters, refined, note, live, attachments = []) {
  const participant = participants.find(p => process.env[p.key]);
  const context = `User question: ${question}\n\nOpenings:\n${format(openings)}\n\nDiscussion:\n${format(discussion)}\n\nCounterarguments:\n${format(counters)}\n\nRefinements:\n${format(refined)}\n\nUser intervention: ${note || 'None'}`;
  if (live && participant) {
    try {
      const result = await invoke(participant, question, 'You are Aiviction’s neutral conference chair. Synthesize the deliberation faithfully. Do not pretend the models are always correct or agree.', `Write a useful final verdict with clear sections titled Recommended solution, Consensus & support, Combined features, Minority view & downsides, Limitations, and Next step. Compare the actual proposals from all three models after Stage 4. Identify which specific proposal or direction each model supports. If two or more clearly favor one direction, recommend it and state the count (for example, 2 of 3); incorporate useful features from each supporting model. Include the remaining model’s strongest concern as a downside, risk, or safeguard. If no direction has majority support, say so and present the balanced option with trade-offs. Never infer a vote when the positions are unclear.\n\n${context}`, null);
      if (!result.error) return { model: 'Aiviction synthesis', text: result.text };
    } catch { /* fall through to local synthesis */ }
  }
  return { model: 'Aiviction synthesis', text: `## Recommended solution\nFor this demo question, take a small, reversible first step and review the results before making a larger commitment.\n\n## Consensus & support\nGPT and Gemini both favor testing a practical option against clear success criteria, so this direction has support from 2 of 3 demo participants. Claude also supports defining who is affected and what success means.\n\n## Combined features\nUse GPT’s clear next steps, Gemini’s small experiment to surface trade-offs, and Claude’s success criteria and review point.\n\n## Minority view & downsides\nClaude’s emphasis on people and context is an important safeguard: a quick experiment could miss who bears the cost or whether the outcome is fair. Define constraints before proceeding.\n\n## Limitations\nThese are illustrative demo responses, not live model calls or a real vote. A real conference will base support counts and trade-offs on the models’ actual stated positions.\n\n## Next step\nAdd or revise a constraint, then run another conference.` };
}

function format(items) { return items.map(x => `${x.model}: ${x.text}`).join('\n\n'); }
async function openAI(key, model, system, input, attachments = []) {
  const content = [{ type: 'input_text', text: withTextFiles(input, attachments) }, ...attachments.filter(a => a.type === 'image').map(a => ({ type: 'input_image', image_url: `data:${a.mimeType};base64,${a.data}` })), ...attachments.filter(a => a.type === 'pdf').map(a => ({ type: 'input_file', filename: a.name, file_data: `data:${a.mimeType};base64,${a.data}` }))];
  const data = await request('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: { model, instructions: system, input: [{ role: 'user', content }], max_output_tokens: 800 } });
  return data.output?.flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('\n') || 'No text returned.';
}
async function gemini(key, model, system, input, attachments = []) {
  const parts = [{ text: withTextFiles(input, attachments) }, ...attachments.filter(a => a.type !== 'text').map(a => ({ inlineData: { mimeType: a.mimeType, data: a.data } }))];
  const data = await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key }, body: { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: 800 } } });
  return data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || 'No text returned.';
}
async function anthropic(key, model, system, input, attachments = []) {
  const content = [...attachments.filter(a => a.type === 'image').map(a => ({ type: 'image', source: { type: 'base64', media_type: a.mimeType, data: a.data } })), ...attachments.filter(a => a.type === 'pdf').map(a => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: a.data } })), { type: 'text', text: withTextFiles(input, attachments) }];
  const data = await request('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: { model, system, max_tokens: 800, messages: [{ role: 'user', content }] } });
  return data.content?.filter(c => c.type === 'text').map(c => c.text).join('\n') || 'No text returned.';
}
async function request(url, { method, headers, body }) {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || data.message || `Provider returned HTTP ${response.status}`);
  return data;
}
function withTextFiles(input, attachments) { const text = attachments.filter(a => a.type === 'text').map(a => `\n\nAttached text file (${a.name}):\n${a.text}`).join(''); return `${input}${text}`; }
function normalizeAttachments(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) { const e = new Error('Attach no more than 10 files.'); e.status = 400; throw e; }
  let total = 0;
  const result = value.map(item => {
    if (!item || !['image', 'pdf', 'text'].includes(item.type) || typeof item.name !== 'string') { const e = new Error('An attachment could not be read.'); e.status = 400; throw e; }
    const name = item.name.slice(0, 160);
    if (item.type === 'text') {
      if (typeof item.text !== 'string' || item.text.length > 250 * 1024) { const e = new Error(`${name} is too large. Text files must be under 250 KB.`); e.status = 400; throw e; }
      total += Buffer.byteLength(item.text); return { type: 'text', name, text: item.text };
    }
    if (typeof item.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data)) { const e = new Error(`${name} could not be read.`); e.status = 400; throw e; }
    total += Buffer.from(item.data, 'base64').length;
    const mimeType = item.type === 'pdf' ? 'application/pdf' : item.mimeType;
    if (item.type === 'image' && !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mimeType)) { const e = new Error(`${name} uses an unsupported image type.`); e.status = 400; throw e; }
    return { type: item.type, name, data: item.data, mimeType };
  });
  if (total > 8 * 1024 * 1024) { const e = new Error('Attachments must total 8 MB or less.'); e.status = 413; throw e; }
  return result;
}
function mockReply(id, stage, question) {
  const words = question.split(/\s+/).slice(0, 8).join(' ');
  const persona = { gpt: 'Break the problem into clear goals, compare options against evidence, and choose an actionable first step.', gemini: 'Map constraints and likely scenarios, then use a small experiment to expose trade-offs before committing.', claude: 'Clarify who is affected and what success means; prefer a careful, reversible step with a review point.' }[id];
  const key = stage.split(':')[0];
  if (key === 'single') return `Demo reply from ${participants.find(p => p.id === id).name}: ${persona} Add that provider’s API key to receive a live answer.`;
  const opening = `For “${words}…”, my initial view: ${persona}`;
  const discussions = {
    gpt: 'Gemini’s experiment is useful and Claude’s care for affected people matters. My concern is keeping the first step measurable, with a clear decision rule.',
    gemini: 'GPT’s clarity helps execution; Claude adds important human context. A small test can compare the ideas before choosing a permanent direction.',
    claude: 'GPT’s structure and Gemini’s testing are strengths. Both should state who may be affected and what would count as a harmful outcome.'
  };
  const counters = {
    gpt: 'I would retain the measurable first step, but agree that success criteria must include constraints and who bears the risk.',
    gemini: 'I still favor testing before committing. The others are right that the test needs meaningful success and harm measures.',
    claude: 'I would not let speed alone decide. A reversible test can work if affected people and safeguards are considered first.'
  };
  const refined = {
    gpt: 'Run a small, low-cost test with a target, time limit, and decision rule; expand only if it meets the target.',
    gemini: 'Compare a small experiment with alternatives, record the trade-offs, and use the result to decide whether to scale.',
    claude: 'Start with a limited, reversible trial after defining who is affected, what success means, and what would trigger a stop.'
  };
  if (key === 'opening') return opening;
  if (key === 'discussion') return discussions[id];
  if (key === 'counter') return counters[id];
  return refined[id];
}
function loadEnv() {
  try { for (const line of requireEnv(readFileSync(path.join(root, '.env'), 'utf8'))) { const i = line.indexOf('='); if (i > 0 && !process.env[line.slice(0, i).trim()]) process.env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^['"]|['"]$/g, ''); } } catch {}
}
function requireEnv(source) { return source.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#')); }
async function readJson(req) {
  let data = ''; for await (const chunk of req) { data += chunk; if (data.length > 11 * 1024 * 1024) { const e = new Error('Request too large. Attachments must total 8 MB or less.'); e.status = 413; throw e; } }
  try { return JSON.parse(data || '{}'); } catch { const e = new Error('Invalid JSON request.'); e.status = 400; throw e; }
}
function json(res, status, value) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); }

server.listen(port, () => console.log(`Aiviction is running at http://localhost:${port}`));
