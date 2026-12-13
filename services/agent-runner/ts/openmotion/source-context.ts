import { parseHTMLContent } from '@hyperframes/core/compiler';
import { decodeAuthoredAttribute, scanHtmlOpeningTags } from '@hyperframes/parsers';
import { open, readFile, stat } from 'node:fs/promises';
import type { SourceFile, WorkspaceStore } from './workspace.ts';

const maxText = 8 * 1024 * 1024;

type ElementTarget = { path: string; id?: string; hfId?: string; className?: string };

// Match the authored tag, never another occurrence in a script, comment or sibling scene.
export async function readElement(filename: string, target: ElementTarget) {
  if (!target.path.endsWith('.html') || (await stat(filename)).size > maxText) throw new Error('UNSUPPORTED_ELEMENT_SOURCE');
  const source = await readFile(filename, 'utf8');
  const matches = scanHtmlOpeningTags(source).filter(tag => {
    if (!tag.closed || ['script', 'style', 'link', 'meta', 'template'].includes(tag.name)) return false;
    const attr = (name: string) => {
      const field = tag.attributes.find(a => a.name === name);
      return field?.kind === 'value' ? decodeAuthoredAttribute(field.value) : undefined;
    };
    if (target.hfId || target.id) return (!target.hfId || target.hfId === attr('data-hf-id')) && (!target.id || target.id === attr('id'));
    return !!target.className && attr('class')?.split(/\s+/).includes(target.className);
  });
  if (matches.length !== 1) throw new Error('ELEMENT_NOT_UNIQUE: select a unique source element again');
  const matchOffset = Buffer.byteLength(source.slice(0, matches[0].start));
  const data = Buffer.from(source);
  let offset = Math.max(0, matchOffset - 512);
  while ((data[offset] & 0xc0) === 0x80) offset++;
  let end = Math.min(data.length, offset + 4096);
  while (end < data.length && (data[end] & 0xc0) === 0x80) end--;
  return { path: target.path, offset, matchOffset, bytes: end - offset, totalBytes: data.length,
    nextOffset: end < data.length ? end : null, content: data.toString('utf8', offset, end) };
}

export async function readWindow(filename: string, input: { path: string; offset?: number; length?: number; find?: string }) {
  const handle = await open(filename, 'r');
  try {
    const size = (await handle.stat()).size, length = input.length ?? 65536;
    let offset = input.offset ?? 0;
    if (offset > size) throw new Error('INVALID_FILE_OFFSET');
    let matchOffset: number | undefined;
    if (input.find) {
      if (size > maxText) throw new Error('FIND_TOO_LARGE: read by byte offset instead');
      const source = await handle.readFile();
      matchOffset = source.indexOf(input.find, offset, 'utf8');
      if (matchOffset < 0) throw new Error('TEXT_NOT_FOUND');
      offset = Math.max(offset, matchOffset - Math.floor(length / 4));
      while (offset < matchOffset && (source[offset] & 0xc0) === 0x80) offset++;
    }
    const data = Buffer.alloc(Math.min(length + 4, size - offset));
    const { bytesRead } = await handle.read(data, 0, data.length, offset);
    if (bytesRead && (data[0] & 0xc0) === 0x80) throw new Error('INVALID_UTF8_OFFSET');
    let end = Math.min(length, bytesRead);
    while (end < bytesRead && end > 0 && (data[end] & 0xc0) === 0x80) end--;
    if (!end && bytesRead) throw new Error('READ_WINDOW_TOO_SMALL');
    return { path: input.path, content: new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, end)),
      offset, matchOffset, bytes: end, totalBytes: size, nextOffset: offset + end < size ? offset + end : null };
  } finally { await handle.close(); }
}

export async function applyReplacements(filename: string, replacements: { oldText: string; newText: string }[]) {
  if ((await stat(filename)).size > maxText) throw new Error('SOURCE_BATCH_TOO_LARGE');
  let source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(filename));
  for (const [i, { oldText, newText }] of replacements.entries()) {
    const start = source.indexOf(oldText);
    if (start < 0 || source.indexOf(oldText, start + 1) !== -1) throw new Error('REPLACEMENT_NOT_UNIQUE: oldText at index ' + i + ' must match exactly once');
    source = source.slice(0, start) + newText + source.slice(start + oldText.length);
    if (Buffer.byteLength(source) > maxText) throw new Error('SOURCE_BATCH_TOO_LARGE');
  }
  return source;
}

// Only the root file is parsed. Nested timelines and dynamic JS remain in the source.
export async function timelineContext(store: WorkspaceStore, files: SourceFile[]) {
  const entry = files.find(f => f.path === 'index.html');
  if (!entry || entry.size > maxText) return {};
  const document = parseHTMLContent(await readFile(await store.safePath(entry.path), 'utf8'));
  const root = document.querySelector('[data-root="true"]') ?? document.querySelector('[data-composition-id]');
  if (!root) return {};
  const attr = (element: Element, key: string) => element.getAttribute('data-' + key)?.slice(0, 240);
  const canvas = { width: attr(root, 'width'), height: attr(root, 'height'), duration: attr(root, 'duration'), fps: attr(root, 'fps') };
  const timeline = Array.from(root.querySelectorAll('[data-start], [data-composition-src]'), node => ({
    id: node.id?.slice(0, 100) || attr(node, 'composition-id'), start: attr(node, 'start'), duration: attr(node, 'duration'),
    track: attr(node, 'track-index'), src: attr(node, 'composition-src') || node.getAttribute('src')?.slice(0, 240),
  }));
  return { canvas, timeline };
}
