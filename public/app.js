const $ = selector => document.querySelector(selector);
const promptInput = $('#prompt');
const startButton = $('#start-btn');
const storageKey = 'aiviction-chat-history-v1';
const maxAttachments = 8 * 1024 * 1024;
let selectedMode = 'conference';
let selectedFiles = [];
let threads = loadThreads();
let activeThreadId = null;
let busy = false;

promptInput.addEventListener('input', () => { $('#char-count').textContent = `${promptInput.value.length.toLocaleString()} / 5,000`; });
startButton.addEventListener('click', sendMessage);
promptInput.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') sendMessage(); });
$('#mode-select').addEventListener('change', event => selectMode(event.target.value));
$('#new-chat').addEventListener('click', newChat);
$('#add-files').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', event => addFiles(event.target.files));
$('#attachment-list').addEventListener('click', event => {
  const index = Number(event.target.closest('[data-remove-file]')?.dataset.removeFile);
  if (Number.isInteger(index)) { selectedFiles.splice(index, 1); renderAttachments(); }
});
$('#exit-conference').addEventListener('click', closeConference);
$('#history-list').addEventListener('click', event => {
  const button = event.target.closest('[data-thread-id]');
  if (button) openThread(button.dataset.threadId);
});
$('#message-list').addEventListener('click', event => {
  const button = event.target.closest('[data-open-conference]');
  if (!button) return;
  const message = findActiveThread()?.messages[Number(button.dataset.openConference)];
  if (message?.conference) openRecordedConference(message.conference.question, message.conference.result);
});

renderHistory(); selectMode('conference'); loadStatus();

function selectMode(mode) {
  selectedMode = mode;
  $('#mode-select').value = mode;
  const conference = mode === 'conference';
  $('#constraint-entry').classList.toggle('hidden', !conference);
  startButton.innerHTML = `<span>${conference ? 'Start the conference' : `Send to ${{ gpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude' }[mode]}`}</span><span class="arrow">${conference ? '↗' : '↑'}</span>`;
  promptInput.placeholder = conference ? 'Ask a question for all three models to discuss…' : `Message ${{ gpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude' }[mode]}…`;
}

async function loadStatus() {
  try { const status = await fetch('/api/status').then(r => r.json()); setBadge(status.mode); } catch {}
}
function setBadge(mode) {
  const badge = $('#mode-badge'); badge.className = `mode-badge ${mode}`;
  badge.innerHTML = `<i></i> ${mode === 'live' ? 'LIVE PROVIDERS' : 'DEMO MODE'}`;
}

async function addFiles(fileList) {
  for (const file of fileList) {
    const kind = fileKind(file);
    if (!kind) { alert(`${file.name}: choose an image, PDF, or text file.`); continue; }
    if (file.size > 4 * 1024 * 1024) { alert(`${file.name}: each file must be 4 MB or smaller.`); continue; }
    if (selectedFiles.reduce((total, item) => total + item.file.size, file.size) > maxAttachments) { alert('Keep the total attachments under 8 MB.'); break; }
    if (kind === 'text' && file.size > 250 * 1024) { alert(`${file.name}: text files must be 250 KB or smaller.`); continue; }
    selectedFiles.push({ file, kind });
  }
  $('#file-input').value = ''; renderAttachments();
}
function fileKind(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) return 'image';
  if (file.type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (file.type.startsWith('text/') || ['txt', 'md', 'csv', 'json'].includes(ext)) return 'text';
  return null;
}
function renderAttachments() {
  $('#attachment-list').innerHTML = selectedFiles.map((item, index) => `<span class="file-chip">${item.kind === 'image' ? '▧' : item.kind === 'pdf' ? 'PDF' : 'TXT'} &nbsp;${escapeHtml(item.file.name)}<button type="button" data-remove-file="${index}" aria-label="Remove ${escapeHtml(item.file.name)}">×</button></span>`).join('');
}
async function attachmentsPayload() {
  return Promise.all(selectedFiles.map(async ({ file, kind }) => {
    if (kind === 'text') return { name: file.name, type: kind, text: await file.text() };
    const dataUrl = await fileToDataUrl(file);
    return { name: file.name, type: kind, mimeType: file.type || (kind === 'pdf' ? 'application/pdf' : 'image/png'), data: dataUrl.split(',')[1] };
  }));
}
function fileToDataUrl(file) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error(`Could not read ${file.name}`)); reader.readAsDataURL(file); }); }

async function sendMessage() {
  if (busy) return;
  const prompt = promptInput.value.trim();
  if (!prompt && selectedFiles.length === 0) { promptInput.focus(); promptInput.setCustomValidity('Enter a message or attach a file.'); promptInput.reportValidity(); promptInput.setCustomValidity(''); return; }
  if (selectedMode === 'conference') return startConference(prompt || 'Please review the attached files and help me understand them.');
  return sendSingle(prompt || 'Please review the attached files and help me understand them.');
}

async function sendSingle(prompt) {
  const modelNames = { gpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude' };
  busy = true; setBusy(true, `Waiting for ${modelNames[selectedMode]}`);
  $('#chat-empty').classList.add('hidden'); $('#single-thread').classList.remove('hidden');
  const thread = ensureThread(prompt, selectedMode);
  const history = thread.messages.filter(m => m.role === 'user' || m.role === 'assistant').slice(-12).map(m => ({ role: m.role, content: m.content }));
  const attachments = await attachmentsPayload();
  const names = selectedFiles.map(x => x.file.name);
  thread.messages.push({ role: 'user', content: prompt, files: names });
  persistThreads(); renderThread();
  const pending = addMessage({ role: 'assistant', content: 'Thinking…', pending: true, model: modelNames[selectedMode] });
  promptInput.value = ''; clearAttachments(); $('#char-count').textContent = '0 / 5,000';
  try {
    const response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: selectedMode, prompt, history, attachments }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The model could not respond.');
    const answer = data.text + (data.mode === 'demo' && names.length ? '\n\nDemo mode does not inspect attached files. Add this model’s API key for live file analysis.' : '');
    thread.messages.push({ role: 'assistant', content: answer, model: modelNames[selectedMode] });
    pending.remove(); persistThreads(); renderThread(); setBadge(data.mode);
  } catch (error) {
    pending.classList.remove('pending'); pending.classList.add('error'); pending.querySelector('.message-text').textContent = error.message;
  } finally { busy = false; setBusy(false); }
}

async function startConference(prompt) {
  busy = true; setBusy(true, 'The table is thinking');
  const overlay = $('#conference'); overlay.classList.remove('hidden'); overlay.classList.add('conference-open'); document.body.classList.add('modal-open');
  $('#conference-question').textContent = prompt;
  $('#stage-list').innerHTML = '<div class="loading-panel">The three participants are working through the five stages<span class="loading-dots"></span></div>';
  $('#verdict-wrap').classList.add('hidden'); $('#verdict-wrap').innerHTML = ''; $('#progress-label').textContent = 'IN SESSION'; overlay.scrollTop = 0;
  const note = $('#user-note').value.trim();
  try {
    const attachments = await attachmentsPayload();
    const fileNames = selectedFiles.map(item => item.file.name);
    const response = await fetch('/api/conference', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, note, attachments }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The conference could not start.');
    $('#stage-list').innerHTML = '';
    data.stages.filter(stage => stage.id !== 5).forEach(stage => $('#stage-list').insertAdjacentHTML('beforeend', renderStage(stage)));
    $('#verdict-wrap').innerHTML = renderVerdict(data.verdict); $('#verdict-wrap').classList.remove('hidden');
    $('#progress-label').textContent = data.partial ? 'COMPLETE · SOME PROVIDERS UNAVAILABLE' : 'ALL FIVE STAGES COMPLETE'; setBadge(data.mode);
    const thread = ensureThread(prompt, 'conference');
    thread.messages.push({ role: 'user', content: prompt, files: fileNames });
    thread.messages.push({ role: 'assistant', content: data.verdict, model: 'Aiviction', conference: { question: prompt, result: data } });
    persistThreads(); renderHistory(); clearAttachments(); promptInput.value = ''; $('#char-count').textContent = '0 / 5,000';
  } catch (error) {
    $('#progress-label').textContent = 'COULD NOT COMPLETE'; $('#stage-list').innerHTML = `<div class="stage-section"><div class="contribution"><p>${escapeHtml(error.message)}</p></div></div>`;
  } finally { busy = false; setBusy(false); }
}

function openRecordedConference(question, result) {
  const overlay = $('#conference'); overlay.classList.remove('hidden'); overlay.classList.add('conference-open'); document.body.classList.add('modal-open');
  $('#conference-question').textContent = question; $('#stage-list').innerHTML = '';
  result.stages.filter(stage => stage.id !== 5).forEach(stage => $('#stage-list').insertAdjacentHTML('beforeend', renderStage(stage)));
  $('#verdict-wrap').innerHTML = renderVerdict(result.verdict); $('#verdict-wrap').classList.remove('hidden');
  $('#progress-label').textContent = result.partial ? 'COMPLETE · SOME PROVIDERS UNAVAILABLE' : 'ALL FIVE STAGES COMPLETE'; setBadge(result.mode);
}
function closeConference() { $('#conference').classList.add('hidden'); $('#conference').classList.remove('conference-open'); document.body.classList.remove('modal-open'); }

function addMessage(message) {
  const article = document.createElement('article'); article.className = `chat-message ${message.role} ${message.pending ? 'pending' : ''} ${message.error ? 'error' : ''}`;
  const speaker = document.createElement('div'); speaker.className = 'chat-speaker'; speaker.textContent = message.role === 'user' ? 'You' : (message.model || 'Aiviction');
  const body = document.createElement('p'); body.className = 'message-text'; body.textContent = message.content;
  article.append(speaker, body);
  if (message.files?.length) { const files = document.createElement('div'); files.className = 'message-files'; files.textContent = `Attachments: ${message.files.join(', ')}`; article.append(files); }
  if (message.conference) { const button = document.createElement('button'); button.className = 'view-conference-btn'; button.textContent = 'Open five-stage conference'; button.dataset.openConference = String(message.index); article.append(button); }
  $('#message-list').append(article); article.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return article;
}
function renderThread() {
  const thread = findActiveThread(); const list = $('#message-list'); list.innerHTML = '';
  if (!thread || !thread.messages.length) { $('#single-thread').classList.add('hidden'); $('#chat-empty').classList.remove('hidden'); return; }
  $('#chat-empty').classList.add('hidden'); $('#single-thread').classList.remove('hidden');
  thread.messages.forEach((message, index) => addMessage({ ...message, index }));
  renderHistory();
}
function ensureThread(prompt, mode) {
  let thread = findActiveThread();
  if (!thread) { thread = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, title: prompt.slice(0, 56), mode, updated: Date.now(), messages: [] }; threads.unshift(thread); activeThreadId = thread.id; }
  thread.updated = Date.now(); thread.mode = mode; return thread;
}
function findActiveThread() { return threads.find(thread => thread.id === activeThreadId); }
function openThread(id) {
  activeThreadId = id; const thread = findActiveThread(); if (!thread) return;
  selectMode(thread.mode || 'conference'); renderThread(); closeConference();
}
function newChat() {
  activeThreadId = null; promptInput.value = ''; clearAttachments(); closeConference();
  $('#message-list').innerHTML = ''; $('#single-thread').classList.add('hidden'); $('#chat-empty').classList.remove('hidden');
  $('#char-count').textContent = '0 / 5,000'; renderHistory(); promptInput.focus();
}
function renderHistory() {
  const list = $('#history-list'); list.innerHTML = '';
  threads.sort((a, b) => b.updated - a.updated).forEach(thread => {
    const button = document.createElement('button'); button.type = 'button'; button.className = `history-item ${thread.id === activeThreadId ? 'active' : ''}`; button.dataset.threadId = thread.id;
    button.textContent = thread.title || 'New chat'; list.append(button);
  });
}
function loadThreads() { try { const parsed = JSON.parse(localStorage.getItem(storageKey) || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; } }
function persistThreads() { try { localStorage.setItem(storageKey, JSON.stringify(threads.slice(0, 50))); } catch {} renderHistory(); }
function clearAttachments() { selectedFiles = []; renderAttachments(); }
function setBusy(value, label = '') {
  startButton.disabled = value;
  startButton.innerHTML = value ? `<span class="loading-dots">${label}</span><span class="arrow">◌</span>` : `<span>${selectedMode === 'conference' ? 'Start the conference' : `Send to ${{ gpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude' }[selectedMode]}`}</span><span class="arrow">${selectedMode === 'conference' ? '↗' : '↑'}</span>`;
}
function renderStage(stage) {
  const cards = stage.contributions.map(c => `<article class="contribution ${c.error ? 'error' : ''}"><div class="contribution-head">${escapeHtml(c.model)}${c.error ? ' · CHECK CONNECTION' : ''}</div><p>${escapeHtml(c.text)}</p></article>`).join('');
  return `<section class="stage-section"><div class="stage-title"><span class="stage-number">${String(stage.id).padStart(2, '0')}</span><h3>${escapeHtml(stage.title)}</h3></div><div class="contribution-grid">${cards}</div></section>`;
}
function renderVerdict(text) {
  const formatted = escapeHtml(text).replace(/^## (.+)$/gm, '<strong class="verdict-heading">$1</strong>');
  return `<article class="verdict-card"><div class="verdict-top"><span class="verdict-icon">✓</span><h3>Aiviction’s Recommended Solution</h3></div><div class="verdict-content">${formatted}</div></article>`;
}
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
