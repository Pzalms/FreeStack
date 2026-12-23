import type { PickerIndexPayload } from '../compare/pickerSchema.ts';

let cachedPickerIndexPromise: Promise<PickerIndexPayload> | null = null;

function isValidPickerPayload(value: unknown): value is PickerIndexPayload {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.version === 1 && Array.isArray(record.rows);
}

async function fetchPickerEndpoint(url: string): Promise<PickerIndexPayload | null> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType && !contentType.toLowerCase().includes('json')) {
      return null;
    }
    const parsed: unknown = await res.json();
    return isValidPickerPayload(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Lazy browser loader for the compact compare/alternatives picker index.
 * Tries the static Cloudflare Pages artifact first, then falls back to the
 * Express dev/prod API endpoint. Never import this module from `HomePage.tsx`.
 */
export function loadPickerIndex(): Promise<PickerIndexPayload> {
  if (!cachedPickerIndexPromise) {
    cachedPickerIndexPromise = (async () => {
      const staticPayload = await fetchPickerEndpoint('/_data/picker-index.json');
      if (staticPayload) return staticPayload;

      const apiPayload = await fetchPickerEndpoint('/api/picker-index');
      if (apiPayload) return apiPayload;

      cachedPickerIndexPromise = null;
      throw new Error('Failed to load picker index from static artifact or API');
    })();
  }
  return cachedPickerIndexPromise;
}

export function resetPickerIndexCache(): void {
  cachedPickerIndexPromise = null;
}
