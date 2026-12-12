import { actions, getState } from '../src/store';
import { runChat } from '../src/ai';
let step = 0; const seen: any[] = [];
(globalThis as any).fetch = async (url: string, init: any) => {
  const body = JSON.parse(init.body); seen.push({ url, body });
  step++;
  const msg = step === 1
    ? { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'createTask', arguments: JSON.stringify({ title: 'Revise logic', priority: 'high', dueDate: '2026-10-01 18:00' }) } }] }
    : { content: 'Added the task.' };
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: msg }] }) };
};
actions.updateSettings({ ai: { provider: 'openai', keys: { openai: 'k' }, models: {}, urls: {}, tools: true } });
const r = await runChat([{ role: 'user', content: 'add a task' }], () => {});
const t = getState().tasks[0];
if (!(r.content === 'Added the task.' && t.title === 'Revise logic' && t.priority === 2 && new Date(t.dueDate).getHours() === 18)) { console.log('FAIL', r, t); process.exit(1); }
if (!(seen[0].url === 'https://api.openai.com/v1/chat/completions' && seen[0].body.model === 'gpt-5.4' && seen[0].body.tools.length > 10 && seen[1].body.messages.at(-1).role === 'tool')) { console.log('FAIL req'); process.exit(1); }
console.log('AI PASSED');
// ---- DeepSeek + calendar/folder tools ----
{
  const seen2: any[] = []; let st = 0;
  (globalThis as any).fetch = async (url: string, init: any) => {
    const body = JSON.parse(init.body); seen2.push({ url, body }); st++;
    const calls = [
      ['createNoteFolder', { name: 'School' }],
      ['createEvent', { title: 'Lab', start: '2026-11-02 10:00', end: '2026-11-02 12:00', repeat: 'weekly', repeatUntil: '2026-11-28', reminderMinutes: 15 }],
      ['searchEvents', { from: '2026-11-01 00:00', to: '2026-11-30 00:00' }],
    ];
    const msg = st === 1
      ? { content: null, tool_calls: calls.map(([n, a], i) => ({ id: 'c' + i, type: 'function', function: { name: n, arguments: JSON.stringify(a) } })) }
      : { content: 'done' };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: msg }] }) };
  };
  actions.updateSettings({ ai: { provider: 'deepseek', keys: { deepseek: 'k' }, models: {}, urls: {}, tools: true } });
  const r2 = await runChat([{ role: 'user', content: 'plan' }], () => {});
  const s = getState();
  const ev = s.events[0];
  const res = r2.tools!.find((t) => t.name === 'searchEvents')!.result as any[];
  const ok = seen2[0].url === 'https://api.deepseek.com/chat/completions' && seen2[0].body.model === 'deepseek-flash' && seen2[0].body.thinking.type === 'disabled'
    && s.noteFolders.some((f) => f.name === 'School') && ev.title === 'Lab' && /FREQ=WEEKLY/.test(ev.rrule) && /UNTIL/.test(ev.rrule) && ev.reminders[0] === 15
    && res.length === 4; // 2, 9, 16, 23 Nov
  if (!ok) { console.log('FAIL deepseek', JSON.stringify(res), ev); process.exit(1); }
  console.log('DEEPSEEK PASSED');
}
