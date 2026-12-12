import { useEffect, useRef, useState } from 'react';
import { addAttachment, markdownFor, referenced, removeAttachment, attachmentRecord, attachmentText, attachmentUrl, fmtSize, kindOf, type AttachmentInfo } from './attachments';
import { Icon, Modal } from './ui';
import { renderMarkdown } from './util';

/** Renders Markdown + LaTeX; pbatt: images are loaded from the attachment store and pbatt: links open a preview. */
export function Markdown({ text, empty, onDoubleClick }: { text: string; empty?: string; onDoubleClick?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const html = renderMarkdown(text) || (empty ? `<p class="muted">${empty}</p>` : '');
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let alive = true;
    root.querySelectorAll<HTMLImageElement>('img[src^="pbatt:"]').forEach((img) => {
      const id = img.getAttribute('src')!.slice(6);
      img.removeAttribute('src');
      img.alt = img.alt || 'attachment';
      void attachmentUrl(id).then((u) => {
        if (!alive) return;
        if (u) img.src = u;
        else img.replaceWith(Object.assign(document.createElement('em'), { textContent: `[attachment not available on this device: ${img.alt}]`, className: 'muted' }));
      });
    });
    root.querySelectorAll<HTMLAnchorElement>('a[href^="pbatt:"]').forEach((a) => {
      a.classList.add('att-link');
      a.removeAttribute('target');
    });
    return () => {
      alive = false;
    };
  }, [html]);
  return (
    <>
      <div
        ref={ref}
        className="markdown"
        onDoubleClick={onDoubleClick}
        onClick={(e) => {
          const a = (e.target as HTMLElement).closest('a[href^="pbatt:"]');
          if (a) {
            e.preventDefault();
            setPreview(a.getAttribute('href')!.slice(6));
          }
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <PreviewModal id={preview} onClose={() => setPreview(null)} />
    </>
  );
}

export function PreviewModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const [info, setInfo] = useState<AttachmentInfo | null | undefined>(undefined);
  const [url, setUrl] = useState('');
  const [txt, setTxt] = useState('');
  useEffect(() => {
    setInfo(undefined);
    setUrl('');
    setTxt('');
    if (!id) return;
    let alive = true;
    void (async () => {
      const i = await attachmentRecord(id);
      if (!alive) return;
      if (!i) return setInfo(null);
      setInfo(i);
      if (kindOf(i.mime) === 'text') setTxt((await attachmentText(id)) ?? '');
      else setUrl((await attachmentUrl(id)) ?? '');
    })();
    return () => {
      alive = false;
    };
  }, [id]);
  if (!id) return null;
  const k = info ? kindOf(info.mime) : 'file';
  return (
    <Modal open onClose={onClose} title={info ? info.name : 'Attachment'} wide footer={<>{info && url && <a className="btn" href={url} download={info.name}>Download</a>}<button className="btn primary" onClick={onClose}>Close</button></>}>
      {info === undefined && <p className="muted">Loading…</p>}
      {info === null && <p className="muted">This attachment is not on this device yet. Sign in with your Penguin Brain account and sync on the device that added it.</p>}
      {info && (
        <div className="att-preview">
          <p className="muted small">{info.mime} · {fmtSize(info.size)}</p>
          {k === 'image' && url && <img src={url} alt={info.name} />}
          {k === 'pdf' && url && <iframe src={url} title={info.name} />}
          {k === 'audio' && url && <audio controls src={url} />}
          {k === 'video' && url && <video controls src={url} />}
          {k === 'text' && <pre>{txt}</pre>}
          {k === 'file' && <p><Icon name="attach" /> No preview for this file type. Use Download.</p>}
        </div>
      )}
    </Modal>
  );
}

/** Attach button + list of attachments of the text; adds a Markdown link into the text. */
export function AttachBar({ content, onChange, toast }: { content: string; onChange: (c: string) => void; toast: (m: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = referenced(content);
  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    let next = content;
    for (const f of files) {
      try {
        const a = await addAttachment(f);
        next += (next && !next.endsWith('\n') ? '\n\n' : '') + markdownFor(a) + '\n';
      } catch (e) {
        toast((e as Error).message);
      }
    }
    setBusy(false);
    onChange(next);
  };
  useEffect(() => {
    const on = (e: ClipboardEvent) => {
      const fs = [...(e.clipboardData?.files ?? [])];
      if (fs.length && document.activeElement?.tagName === 'TEXTAREA') {
        e.preventDefault();
        void addFiles(fs);
      }
    };
    window.addEventListener('paste', on);
    return () => window.removeEventListener('paste', on);
  });
  return (
    <div className="att-bar">
      <input ref={input} type="file" multiple hidden onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <button className="btn" disabled={busy} onClick={() => input.current?.click()}>
        <Icon name="attach" size={18} /> {busy ? 'Adding…' : 'Attach file'}
      </button>
      {list.map((a) => (
        <span key={a.id} className="att-chip">
          <button className="att-open" onClick={() => setView(a.id)} title="Preview">{a.name || 'file'}</button>
          <button className="att-x" aria-label={`Remove ${a.name}`} title="Remove" onClick={() => { onChange(content.split(a.markdown).join('').replace(/\n{3,}/g, '\n\n')); void removeAttachment(a.id); }}>×</button>
        </span>
      ))}
      <PreviewModal id={view} onClose={() => setView(null)} />
    </div>
  );
}
