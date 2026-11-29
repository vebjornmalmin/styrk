export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, path: string, data?: unknown, raw?: Blob): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: {
        "X-Styrk": "1",
        ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(raw ? { "Content-Type": raw.type } : {}),
      },
      body: raw ?? (data !== undefined ? JSON.stringify(data) : undefined),
    });
  } catch {
    throw new ApiError(0, "Fikk ikke kontakt. Sjekk nettet og prøv igjen.");
  }
  // Logged out somewhere else, or the person was removed: back to the login screen.
  if (res.status === 401 && path !== "/me") {
    location.reload();
    throw new ApiError(401, "Du må logge inn på nytt.");
  }
  if (res.redirected || !(res.headers.get("Content-Type") || "").includes("json")) {
    if (res.ok && res.headers.get("Content-Type")?.startsWith("image/")) return res as unknown as T;
    throw new ApiError(401, "Du må logge inn på nytt.");
  }
  const body = (await res.json()) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error || "Noe gikk galt");
  return body as T;
}

export const api = {
  get: <T>(p: string) => call<T>("GET", p),
  post: <T>(p: string, d: unknown = {}) => call<T>("POST", p, d),
  put: <T>(p: string, d: unknown) => call<T>("PUT", p, d),
  del: <T>(p: string) => call<T>("DELETE", p),
  upload: (blob: Blob) => call<{ id: number }>("POST", "/photos", undefined, blob),
};

/** Shrinks a photo on the phone before upload. Re-encoding through a canvas also drops EXIF, GPS included. */
export async function preparePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const max = 1600;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const q of [0.8, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size < 1_400_000) return blob;
  }
  throw new Error("Bildet er for stort");
}

export async function uploadPhoto(file: File): Promise<number> {
  return (await api.upload(await preparePhoto(file))).id;
}

export const photoUrl = (id: number) => `/api/photos/${id}`;
