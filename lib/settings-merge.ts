/**
 * Three-way merge of the workshop settings blob (users, assignments, work logs, punches, internal services, prices…).
 *
 * Every device keeps a copy of this blob in localStorage and pushes it whole. Without a merge, a device that
 * had not seen a newer picagem would overwrite it with its old list. With three copies,
 *   base   = what the server had when this device last synced,
 *   local  = what this device has now,
 *   remote = what the server has now,
 * each field and each list row is taken from whoever changed it. If both changed the same thing, local wins
 * (the person who is editing right now).
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((key) => key in (b as object) && deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Rows are matched by `id`, or by `orderId` for the technician assignments (one row per obra). */
function rowKey(item: unknown): string | null {
  if (!isPlainObject(item)) return null;
  if (typeof item.id === "string" && item.id) return `id:${item.id}`;
  if (typeof item.orderId === "string" && item.orderId) return `order:${item.orderId}`;
  return null;
}

function keyedArray(value: unknown): value is Array<Record<string, unknown>> {
  return Array.isArray(value) && value.length > 0 && value.every((item) => rowKey(item) !== null);
}

function mergeRows(base: unknown[], local: Array<Record<string, unknown>>, remote: Array<Record<string, unknown>>): unknown[] {
  const baseMap = new Map(base.flatMap((item) => { const key = rowKey(item); return key ? [[key, item] as const] : []; }));
  const localMap = new Map(local.map((item) => [rowKey(item)!, item] as const));
  const remoteMap = new Map(remote.map((item) => [rowKey(item)!, item] as const));
  const out: unknown[] = [];
  const done = new Set<string>();
  const take = (key: string) => {
    done.add(key);
    const b = baseMap.get(key);
    const l = localMap.get(key);
    const r = remoteMap.get(key);
    if (l && r) {
      if (deepEqual(l, r)) return l;
      if (b !== undefined && deepEqual(l, b)) return r;
      return l;
    }
    if (l) return b !== undefined && deepEqual(l, b) ? undefined : l; // gone on the server: drop unless edited here
    if (r) return b !== undefined && deepEqual(r, b) ? undefined : r; // removed here: stay removed unless edited there
    return undefined;
  };
  for (const item of remote) {
    const key = rowKey(item)!;
    if (done.has(key)) continue;
    const row = take(key);
    if (row !== undefined) out.push(row);
  }
  for (const item of local) {
    const key = rowKey(item)!;
    if (done.has(key)) continue;
    const row = take(key);
    if (row !== undefined) out.push(row);
  }
  return out;
}

export function mergeValue(base: unknown, local: unknown, remote: unknown): unknown {
  if (deepEqual(local, remote)) return local;
  if (deepEqual(local, base)) return remote;
  if (deepEqual(remote, base)) return local;
  if (isPlainObject(local) && isPlainObject(remote)) {
    const b = isPlainObject(base) ? base : {};
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const inLocal = key in local;
      const inRemote = key in remote;
      const inBase = key in b;
      if (inLocal && inRemote) out[key] = mergeValue(b[key], local[key], remote[key]);
      else if (inLocal) { if (!inBase || !deepEqual(local[key], b[key])) out[key] = local[key]; }
      else if (inRemote) { if (!inBase || !deepEqual(remote[key], b[key])) out[key] = remote[key]; }
    }
    return out;
  }
  const baseList = Array.isArray(base) ? base : [];
  const listOk = (value: unknown) => Array.isArray(value) && (value.length === 0 || keyedArray(value));
  if (Array.isArray(local) && Array.isArray(remote) && listOk(local) && listOk(remote) && listOk(baseList)) {
    return mergeRows(baseList, local as Array<Record<string, unknown>>, remote as Array<Record<string, unknown>>);
  }
  return local;
}

export type SettingsBlob = Record<string, unknown>;

export function mergeSettings(base: SettingsBlob | null, local: SettingsBlob, remote: SettingsBlob): SettingsBlob {
  return mergeValue(base ?? {}, local, remote) as SettingsBlob;
}
