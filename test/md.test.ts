import { JSDOM } from 'jsdom';
const w = new JSDOM('').window as any;
Object.assign(globalThis, { window: w, document: w.document });
const { renderMarkdown } = await import('../src/util');
const { referenced, markdownFor } = await import('../src/attachments');
const h = renderMarkdown('Euler: $e^{i\\pi}+1=0$\n\n$$\\int_0^1 x^2dx=\\frac13$$\n\n![pic](pbatt:abcdef12-3)\n\n[doc.pdf](pbatt:abcdef12-4)\n\n<script>alert(1)</script>');
const ok = h.includes('katex') && h.includes('katex-display') && h.includes('src="pbatt:abcdef12-3"') && h.includes('href="pbatt:abcdef12-4"') && !h.includes('<script');
const r = referenced(markdownFor({ id: 'abcdef12-3', name: 'a b.png', mime: 'image/png', size: 1 }) + '\n' + '[x](pbatt:abcdef12-4)');
if (!ok || r.length !== 2 || !r[0].image) { console.log('FAIL md', h, r); process.exit(1); }
console.log('MD PASSED');
