/**
 * Standalone web host: the Anna runtime surface the app uses, backed by the visitor's own
 * API (llm) and this browser's IndexedDB (storage). There is no server of ours.
 */
import { idbDelete, idbGet, idbSet } from './idb';
import { complete, stream } from './openrouter';

/* eslint-disable @typescript-eslint/no-explicit-any */

export function createWebRuntime() {
  return {
    llm: {
      complete,
      stream,
      async catalog() {
        return { models: [] }; // the model comes from the visitor's settings
      },
    },
    storage: {
      async get({ key }: any) {
        const value = await idbGet(key);
        return value === undefined ? { value: null, exists: false } : { value, exists: true };
      },
      async set({ key, value }: any) {
        await idbSet(key, value);
      },
      async delete({ key }: any) {
        await idbDelete(key);
      },
    },
    on() {},
  };
}
