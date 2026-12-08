import { readCloudUser, supabase } from "@/browser/src/cloud";

export type AjudaSource = { title: string; url: string };
export type AjudaMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  technician: string;
  images: number;
  sources: AjudaSource[];
  model: string;
  created_at: string;
};
export type AjudaCase = { fault: string; fix: string; technician: string; updated_at: string };
export type AjudaImage = { mimeType: string; data: string; preview: string };

async function call<T>(body: Record<string, unknown>, timeoutMs = 120_000): Promise<T & { error?: string }> {
  const db = supabase();
  const companyId = readCloudUser()?.companyId ?? "";
  if (!db || !companyId) return { error: "A ajuda técnica precisa da oficina na nuvem (inicia sessão)." } as T & { error?: string };
  try {
    const result = await Promise.race([
      db.functions.invoke("ajuda-tecnica", { body: { ...body, company_id: companyId } }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs)),
    ]) as { data: unknown; error: unknown };
    if (result.error) return { error: "Não foi possível falar com a ajuda técnica. Confirma a internet e tenta outra vez." } as T & { error?: string };
    return (result.data ?? {}) as T & { error?: string };
  } catch {
    return { error: "A ajuda técnica demorou demasiado. Tenta outra vez." } as T & { error?: string };
  }
}

export function ajudaHistory(orderId: string) {
  return call<{ messages?: AjudaMessage[]; case?: AjudaCase | null }>({ action: "history", order_id: orderId }, 30_000);
}

export function ajudaChat(input: { orderId: string; message: string; images: AjudaImage[]; technician: string }) {
  return call<{ reply?: string; sources?: AjudaSource[]; model?: string; messages?: AjudaMessage[]; today?: number; limit?: number; quota?: boolean }>({
    action: "chat",
    order_id: input.orderId,
    message: input.message,
    technician: input.technician,
    images: input.images.map((image) => ({ mimeType: image.mimeType, data: image.data })),
  });
}

export function ajudaSaveCase(input: { orderId: string; fault: string; fix: string; technician: string }) {
  return call<{ ok?: boolean; case?: AjudaCase | null }>({ action: "save_case", order_id: input.orderId, fault: input.fault, fix: input.fix, technician: input.technician }, 30_000);
}

export function ajudaUsage() {
  return call<{ today?: number; limit?: number }>({ action: "usage" }, 30_000);
}

/** Shrinks a photo on the tablet before sending: longest side ≤ 1600 px, JPEG. */
export async function compressPhoto(file: File, maxSide = 1600, quality = 0.8): Promise<AjudaImage> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Sem canvas.");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const preview = canvas.toDataURL("image/jpeg", quality);
  return { mimeType: "image/jpeg", data: preview.slice(preview.indexOf(",") + 1), preview };
}
