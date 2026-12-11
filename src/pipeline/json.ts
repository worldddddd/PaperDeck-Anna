/** Tolerant JSON extraction from model output (code fences, chatter, trailing commas). */

export function stripFences(s: string): string {
  return s
    .replace(/<think>[\s\S]*?<\/think>/gi, '') // reasoning some models print before the answer
    .replace(/```(?:json|ndjson)?/gi, '')
    .trim();
}

/** Returns the first balanced {...} object in the text, or null. */
export function firstObject(s: string): string | null {
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

function relax(s: string): string {
  return s
    .replace(/,\s*([}\]])/g, '$1') // trailing commas
    .replace(/\t/g, ' ');
}

export function parseJsonLoose<T = unknown>(text: string): { value?: T; error?: string } {
  const cleaned = stripFences(text);
  const obj = firstObject(cleaned);
  if (!obj) return { error: 'no JSON object found' };
  try {
    return { value: JSON.parse(obj) as T };
  } catch (e1) {
    try {
      return { value: JSON.parse(relax(obj)) as T };
    } catch {
      return { error: (e1 as Error).message };
    }
  }
}

/**
 * Every object in the text, however it is laid out: one per line, pretty-printed, in an array,
 * or wrapped as {"slides":[…]}. For models that do not stick to NDJSON.
 */
export function looseObjects<T = unknown>(text: string): T[] {
  const out: T[] = [];
  let rest = stripFences(text);
  for (let obj = firstObject(rest); obj; obj = firstObject(rest)) {
    rest = rest.slice(rest.indexOf(obj) + obj.length);
    const v = parseJsonLoose<Record<string, unknown>>(obj).value;
    if (!v) continue;
    const list = Object.values(v).find((x) => Array.isArray(x) && x.length && x.every((y) => y && typeof y === 'object' && !Array.isArray(y)));
    out.push(...((list ?? [v]) as T[]));
  }
  return out;
}

/**
 * Incremental NDJSON reader for the streamed outline: feed it the full text so far,
 * it returns the objects completed since the last call.
 */
export class NdjsonReader<T = unknown> {
  private consumed = 0;
  push(full: string, final = false): T[] {
    const out: T[] = [];
    const text = full.slice(this.consumed);
    const lines = text.split('\n');
    const complete = final ? lines : lines.slice(0, -1);
    let used = 0;
    for (const line of complete) {
      used += line.length + 1;
      const t = stripFences(line).trim();
      if (!t || !t.includes('{')) continue;
      const r = parseJsonLoose<T>(t);
      if (r.value) out.push(r.value);
    }
    this.consumed += final ? text.length : used;
    return out;
  }
}
