/**
 * «Teste de estrada»: who is authorized to do the road test of an obra.
 *
 * Permissions are per role, but the road test is done by one person, so the chosen user id is kept in the synced
 * permissions settings blob (company_settings.permissions, a jsonb object) under the reserved key below. That blob is
 * already saved and merged key by key between devices, so no SQL migration and no new column are needed. The key
 * starts with «__», so it can never be a role id, and writing the role matrix keeps it (see writeMatrix).
 *
 * This module does not import the cloud module at load time, so the workshop logic and its tests can use it.
 */
export const ROAD_TEST_KEY = "__testeEstrada";
const MATRIX_KEY = "hyperion-oficina-permissoes";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Road-test user id kept in a permissions blob ("" when none is chosen). */
export function roadTesterIn(blob: unknown): string {
  if (!isObject(blob)) return "";
  const value = blob[ROAD_TEST_KEY];
  return typeof value === "string" ? value : "";
}

/** Permissions blob with the road-test user set (or removed with ""). Every other key is copied unchanged. */
export function withRoadTester(blob: unknown, userId: string): Record<string, unknown> {
  const next: Record<string, unknown> = isObject(blob) ? { ...blob } : {};
  if (userId) next[ROAD_TEST_KEY] = userId;
  else delete next[ROAD_TEST_KEY];
  return next;
}

function rawBlob(): unknown {
  if (typeof localStorage === "undefined") return {};
  const raw = localStorage.getItem(MATRIX_KEY) ?? "";
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

/** Id of the user authorized to do road tests, chosen in Definições › Colaboradores ("" when none). */
export function readRoadTester(): string {
  return roadTesterIn(rawBlob());
}

/** Saves the road-test user in the synced permissions blob, keeping the role matrix as it is. */
export function writeRoadTester(userId: string) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(MATRIX_KEY, JSON.stringify(withRoadTester(rawBlob(), userId)));
  if (typeof window !== "undefined") window.dispatchEvent(new Event("oficinaplan-road-test"));
  void import("@/browser/src/cloud").then((cloud) => cloud.afterLocalWrite()).catch(() => undefined);
}

/** Calls the listener when the road-test user may have changed (here, or synced from another device). */
export function subscribeRoadTester(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("oficinaplan-road-test", listener);
  window.addEventListener("oficinaplan-settings", listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener("oficinaplan-road-test", listener);
    window.removeEventListener("oficinaplan-settings", listener);
    window.removeEventListener("storage", listener);
  };
}
