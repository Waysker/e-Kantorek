// Profile photos (Partytura → Avatar, Profile photo): RPCs of migration 039;
// files in the private Storage bucket "avatars" (040) under
// "<user id>/<random>.jpg", shown through signed URLs.
import { supabaseAuthClient } from "../auth/supabaseAuthClient";

const BUCKET = "avatars";
const SIGNED_URL_SECONDS = 60 * 60;
export const AVATAR_SIDE = 256;
const MAX_BYTES = 1024 * 1024;

function client() {
  if (!supabaseAuthClient) {
    throw new Error("Brak połączenia z serwerem.");
  }
  return supabaseAuthClient;
}

function randomId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

/** Signed URLs for photo paths; missing or failed ones are left out. */
export async function signAvatarPaths(paths: Array<string | null | undefined>): Promise<Map<string, string>> {
  const unique = Array.from(new Set(paths.filter((path): path is string => Boolean(path))));
  if (unique.length === 0 || !supabaseAuthClient) {
    return new Map();
  }
  const { data, error } = await supabaseAuthClient.storage.from(BUCKET).createSignedUrls(unique, SIGNED_URL_SECONDS);
  if (error || !data) {
    console.warn("[avatar] signed urls", error);
    return new Map();
  }
  return new Map(
    data
      .filter((entry) => entry.path && entry.signedUrl && !entry.error)
      .map((entry) => [entry.path as string, entry.signedUrl]),
  );
}

/** The signed-in member's photo, or null (also before migration 039). */
export async function getMyAvatarUrl(): Promise<string | null> {
  const { data, error } = await client().rpc("get_my_avatar");
  if (error) {
    console.warn("[avatar] get", error);
    return null;
  }
  const path = typeof data === "string" ? data : null;
  return path ? ((await signAvatarPaths([path])).get(path) ?? null) : null;
}

/** Uploads a prepared photo, makes it the member's, removes the previous file. */
export async function setMyAvatar(blob: Blob): Promise<string | null> {
  const supabase = client();
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) {
    throw new Error("Zaloguj się ponownie.");
  }
  const path = `${uid}/${randomId()}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (uploadError) {
    console.warn("[avatar] upload", uploadError);
    throw new Error("Nie udało się zapisać zdjęcia.");
  }
  const { data: previous, error } = await supabase.rpc("set_my_avatar", { p_path: path });
  if (error) {
    console.warn("[avatar] set", error);
    await supabase.storage.from(BUCKET).remove([path]);
    throw new Error("Nie udało się zapisać zdjęcia.");
  }
  if (typeof previous === "string" && previous) {
    await supabase.storage.from(BUCKET).remove([previous]);
  }
  return (await signAvatarPaths([path])).get(path) ?? null;
}

export async function clearMyAvatar(): Promise<void> {
  const supabase = client();
  const { data: removed, error } = await supabase.rpc("clear_my_avatar");
  if (error) {
    console.warn("[avatar] clear", error);
    throw new Error("Nie udało się usunąć zdjęcia.");
  }
  if (typeof removed === "string" && removed) {
    await supabase.storage.from(BUCKET).remove([removed]);
  }
}

// ---------------------------------------------------------------- picking (web)

/** The square side and offsets that cut the centre square of an image. */
export function centreSquare(width: number, height: number) {
  const side = Math.min(width, height);
  return { side, x: Math.round((width - side) / 2), y: Math.round((height - side) / 2) };
}

function readImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image"));
    };
    image.src = url;
  });
}

/** Cuts the centre square and shrinks it to AVATAR_SIDE px JPEG. */
export async function prepareAvatar(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Wybierz zdjęcie (JPEG, PNG lub WebP).");
  }
  let image: HTMLImageElement;
  try {
    image = await readImage(file);
  } catch {
    throw new Error("Nie udało się odczytać zdjęcia.");
  }
  const { side, x, y } = centreSquare(image.naturalWidth, image.naturalHeight);
  const target = Math.min(AVATAR_SIDE, side);
  const canvas = document.createElement("canvas");
  canvas.width = target;
  canvas.height = target;
  const context = canvas.getContext("2d");
  if (!context || side === 0) {
    throw new Error("Nie udało się odczytać zdjęcia.");
  }
  context.drawImage(image, x, y, side, side, 0, 0, target, target);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob || blob.size > MAX_BYTES) {
    throw new Error("Nie udało się przygotować zdjęcia.");
  }
  return blob;
}

/** Opens the browser's picker for one image (web only); null when cancelled. */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp,image/heic,image/*";
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}
