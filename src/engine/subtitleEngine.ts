import { TimelineClip, WordTiming } from '../types/editor';
import { ParsedSubtitle, parseSrtSubtitles } from '../utils/format';

function parseVttTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.').split(/\s+/)[0];
  const parts = cleaned.split(':').map((p) => parseFloat(p) || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function parseVttSubtitles(content: string): ParsedSubtitle[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/^WEBVTT[^\n]*\n+/i, '')
    .trim();

  const blocks = normalized.split(/\n{2,}/);
  const results: ParsedSubtitle[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;
    const [startRaw, endRaw] = lines[timingIdx].split('-->');
    const startTime = parseVttTimestamp(startRaw);
    const endTime = parseVttTimestamp(endRaw);
    const duration = Math.max(0.3, endTime - startTime);
    const text = lines
      .slice(timingIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (text) results.push({ startTime, duration, text });
  }
  return results;
}

export async function parseSubtitleFile(file: File): Promise<ParsedSubtitle[]> {
  const text = await file.text();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'vtt' || /^WEBVTT/i.test(text.trimStart())) {
    return parseVttSubtitles(text);
  }
  return parseSrtSubtitles(text);
}

function formatSrtTime(sec: number, separator: ',' | '.'): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${separator}${String(ms).padStart(3, '0')}`;
}

export function getSubtitleClips(clips: TimelineClip[]): TimelineClip[] {
  return clips
    .filter((c) => c.kind === 'text' && c.textStyle && (c.textStyle.isSubtitle || c.textStyle.role === 'subtitle'))
    .sort((a, b) => a.startTime - b.startTime);
}

export function exportSubtitlesToSrt(clips: TimelineClip[]): string {
  const list = getSubtitleClips(clips);
  const source = list.length > 0 ? list : clips.filter((c) => c.kind === 'text' && c.textStyle).sort((a, b) => a.startTime - b.startTime);
  return source
    .map((clip, i) => {
      const start = formatSrtTime(clip.startTime, ',');
      const end = formatSrtTime(clip.startTime + clip.duration, ',');
      return `${i + 1}\n${start} --> ${end}\n${clip.textStyle?.text || ''}`;
    })
    .join('\n\n') + '\n';
}

export function exportSubtitlesToVtt(clips: TimelineClip[]): string {
  const list = getSubtitleClips(clips);
  const source = list.length > 0 ? list : clips.filter((c) => c.kind === 'text' && c.textStyle).sort((a, b) => a.startTime - b.startTime);
  const body = source
    .map((clip) => {
      const start = formatSrtTime(clip.startTime, '.');
      const end = formatSrtTime(clip.startTime + clip.duration, '.');
      return `${start} --> ${end}\n${clip.textStyle?.text || ''}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}

export function exportSubtitlesToTxt(clips: TimelineClip[]): string {
  const list = getSubtitleClips(clips);
  const source = list.length > 0 ? list : clips.filter((c) => c.kind === 'text' && c.textStyle).sort((a, b) => a.startTime - b.startTime);
  return source.map((clip) => clip.textStyle?.text || '').filter(Boolean).join('\n\n') + '\n';
}

/**
 * Generates offline word-level timing evenly weighted by character length
 * so captions can highlight words sequentially without any online service.
 */
export function generateAutoWordTimings(text: string, duration: number): WordTiming[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const safeDuration = Math.max(0.2, duration);
  const weights = words.map((w) => Math.max(1, w.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let cursor = 0;
  return words.map((word, idx) => {
    const span = (weights[idx] / totalWeight) * safeDuration;
    const start = Number(cursor.toFixed(3));
    const end = idx === words.length - 1 ? Number(safeDuration.toFixed(3)) : Number((cursor + span).toFixed(3));
    cursor += span;
    return { word, start, end };
  });
}

export function downloadTextFile(content: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
