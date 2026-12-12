// Attachments for notes and diary entries.
// The file bytes live in this browser (IndexedDB). In the note text they are plain Markdown links with a
// `pbatt:<id>` address, e.g. ![photo](pbatt:...) or [slides.pdf](pbatt:...), so they sync inside the normal note
// text and the Android app never loses them. With a Penguin Brain account the bytes also go to the server
// (chunked) so other devices can open them. GitHub-repository sync keeps attachments on this device only.
import { getState } from './store';
import { uuid } from './util';

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const CHUNK = 700 * 1024;

export interface AttachmentInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
}
interface Rec extends AttachmentInfo {
  blob: Blob;
  synced: boolean;
}

// ---------- local storage (falls back to memory when IndexedDB is blocked) ----------
const mem = new Map<string, Rec>();
let dbp: Promise<IDBDatabase> | null = null;
const open = () =>
  (dbp ??= new Promise((resolve, reject) => {
    try {
      const r = indexedDB.open('penguinbrain-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    } catch (e) {
      reject(e);
    }
  }));
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const d = await open();
    return await new Promise<T>((resolve, reject) => {
      const req = fn(d.transaction('files', mode).objectStore('files'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}
const putRec = async (r: Rec) => {
  mem.set(r.id, r);
  await idb('readwrite', (s) => s.put(r));
};
const getRec = async (id: string): Promise<Rec | undefined> => mem.get(id) ?? ((await idb<Rec>('readonly', (s) => s.get(id))) || undefined);
const allRecs = async (): Promise<Rec[]> => {
  const l = (await idb<Rec[]>('readonly', (s) => s.getAll())) ?? [];
  for (const r of mem.values()) if (!l.some((x) => x.id === r.id)) l.push(r);
  return l;
};

// ---------- helpers ----------
const EXT_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm' };
export function mimeOf(name: string, type: string) {
  if (type) return type;
  return EXT_MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}
export const isImage = (mime: string) => mime.startsWith('image/') && mime !== 'image/svg+xml';
export const kindOf = (mime: string): 'image' | 'pdf' | 'text' | 'audio' | 'video' | 'file' =>
  isImage(mime) ? 'image' : mime === 'application/pdf' ? 'pdf' : mime.startsWith('text/') || mime === 'application/json' ? 'text' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : 'file';
export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const safeName = (n: string) => n.replace(/[[\]()\n\r]/g, ' ').replace(/\s+/g, ' ').trim() || 'file';
export const markdownFor = (a: AttachmentInfo) => (isImage(a.mime) ? `![${safeName(a.name)}](pbatt:${a.id})` : `[${safeName(a.name)}](pbatt:${a.id})`);

/** Attachments referenced from a note/diary text. */
export function referenced(content: string): { id: string; name: string; image: boolean; markdown: string }[] {
  const out: { id: string; name: string; image: boolean; markdown: string }[] = [];
  const re = /(!?)\[([^\]]*)\]\(pbatt:([A-Za-z0-9-]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content || ''))) if (!out.some((o) => o.id === m![3])) out.push({ id: m[3], name: m[2], image: m[1] === '!', markdown: m[0] });
  return out;
}

// ---------- server (account sync) ----------
function server() {
  const { token, owner } = getState().settings.sync;
  if (!token || !/^https?:\/\//i.test(owner)) return null;
  return { base: owner.replace(/\/+$/, ''), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } };
}
const toB64 = (buf: ArrayBuffer) => {
  let s = '';
  const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function upload(r: Rec) {
  const sv = server();
  if (!sv) return false;
  const total = Math.max(1, Math.ceil(r.size / CHUNK));
  for (let i = 0; i < total; i++) {
    const data = toB64(await r.blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer());
    const res = await fetch(`${sv.base}/api/blobs/${r.id}/${i}`, { method: 'PUT', headers: sv.headers, body: JSON.stringify({ total, size: r.size, name: r.name, mime: r.mime, data }) });
    if (!res.ok) return false;
  }
  return true;
}

let uploading = false;
/** Upload attachments that are only on this device yet (account sync only). Safe to call any time. */
export async function uploadPending() {
  if (uploading || !server()) return;
  uploading = true;
  try {
    for (const r of await allRecs()) {
      if (r.synced) continue;
      try {
        if (await upload(r)) await putRec({ ...r, synced: true });
      } catch {
        return; // offline: try again after the next sync
      }
    }
  } finally {
    uploading = false;
  }
}

async function download(id: string): Promise<Rec | undefined> {
  const sv = server();
  if (!sv) return undefined;
  try {
    const head = await fetch(`${sv.base}/api/blobs/${id}`, { headers: sv.headers });
    if (!head.ok) return undefined;
    const meta = (await head.json()) as { total: number; name: string; mime: string; size: number };
    const parts: Uint8Array[] = [];
    for (let i = 0; i < meta.total; i++) {
      const res = await fetch(`${sv.base}/api/blobs/${id}/${i}`, { headers: sv.headers });
      if (!res.ok) return undefined;
      parts.push(fromB64(((await res.json()) as { data: string }).data));
    }
    const rec: Rec = { id, name: meta.name, mime: meta.mime, size: meta.size, blob: new Blob(parts as BlobPart[], { type: meta.mime }), synced: true };
    await putRec(rec);
    return rec;
  } catch {
    return undefined;
  }
}

// ---------- public API ----------
export async function addAttachment(file: File): Promise<AttachmentInfo> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name || 'File'} is ${fmtSize(file.size)}; the limit is ${fmtSize(MAX_ATTACHMENT_BYTES)}`);
  const name = file.name || `pasted-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${(file.type.split('/')[1] || 'bin').replace('jpeg', 'jpg')}`;
  const mime = mimeOf(name, file.type);
  const rec: Rec = { id: uuid(), name, mime, size: file.size, blob: file.slice(0, file.size, mime), synced: false };
  await putRec(rec);
  void uploadPending();
  return { id: rec.id, name, mime, size: rec.size };
}

const urls = new Map<string, string>();
export async function attachmentRecord(id: string): Promise<AttachmentInfo | undefined> {
  const r = (await getRec(id)) ?? (await download(id));
  return r && { id: r.id, name: r.name, mime: r.mime, size: r.size };
}
export async function attachmentUrl(id: string): Promise<string | undefined> {
  const cached = urls.get(id);
  if (cached) return cached;
  const r = (await getRec(id)) ?? (await download(id));
  if (!r) return undefined;
  const u = URL.createObjectURL(r.blob);
  urls.set(id, u);
  return u;
}
export async function attachmentText(id: string): Promise<string | undefined> {
  const r = (await getRec(id)) ?? (await download(id));
  return r ? (await r.blob.slice(0, 200_000).text()) : undefined;
}
export async function removeAttachment(id: string) {
  mem.delete(id);
  await idb('readwrite', (s) => s.delete(id));
  const u = urls.get(id);
  if (u) URL.revokeObjectURL(u), urls.delete(id);
  const sv = server();
  if (sv) fetch(`${sv.base}/api/blobs/${id}`, { method: 'DELETE', headers: sv.headers }).catch(() => undefined);
}
