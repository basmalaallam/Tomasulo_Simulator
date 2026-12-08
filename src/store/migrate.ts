import { cloneConfig, DEFAULT_CONFIG } from '../engine/config';
import type { MemInit, SimConfig } from '../engine/types';

/**
 * Saved-settings migration (browser localStorage, key 'tomasulo-studio').
 *
 *  v1 -> v2: new configuration format; old settings are replaced by the defaults.
 *  v2 -> v3: updated clarifications - memory starts with the course values ('course' mode).
 *  v3 -> v4: the official example no longer sets its own memory. Older versions saved it
 *            with X = 1.5, 2.5, 3.5, 4.5 at addresses 0, 8, 16, 24 (and 'double' fill mode).
 *            That exact obsolete preset is removed so the course memory is used.
 *
 * Every step only changes what it has to, so custom values and other settings are kept,
 * and running the migration again on its own output changes nothing.
 */
export const PERSIST_VERSION = 4;

export interface PersistedState {
  config?: SimConfig;
  source?: string;
  activeExampleId?: string | null;
  [key: string]: unknown;
}

/** The memory the official example used to set before the updated clarifications. */
export const OBSOLETE_OFFICIAL_MEMORY: MemInit[] = [
  { address: 0, kind: 'double', value: 1.5 },
  { address: 8, kind: 'double', value: 2.5 },
  { address: 16, kind: 'double', value: 3.5 },
  { address: 24, kind: 'double', value: 4.5 },
];

/** True only if the list is exactly the old official preset (same 4 entries, in order). */
export function isObsoleteOfficialMemory(init: MemInit[] | undefined): boolean {
  if (!Array.isArray(init) || init.length !== OBSOLETE_OFFICIAL_MEMORY.length) return false;
  return OBSOLETE_OFFICIAL_MEMORY.every((o, i) => init[i]?.address === o.address && init[i]?.kind === o.kind && init[i]?.value === o.value);
}

export function migratePersisted(persisted: unknown, version: number): PersistedState {
  const p = { ...(persisted as PersistedState) };
  if (version < 2) return { ...p, config: cloneConfig(DEFAULT_CONFIG), activeExampleId: null };
  if (!p.config) return p;
  let config = p.config;
  if (version < 3) config = { ...config, randomMemory: 'course' };
  if (version < 4 && isObsoleteOfficialMemory(config.initialMemory)) {
    config = { ...config, initialMemory: [], randomMemory: 'course' };
  }
  return { ...p, config };
}
