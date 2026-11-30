import { getSupabaseClient } from "./supabase";

export const COACHINGDESK_STORAGE_BUCKET = "coachingdesk-assets";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_MATERIAL_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const ALLOWED_MATERIAL_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

function inferExtension(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (fromName && ["pdf", "png", "jpg", "jpeg", "webp", "gif"].includes(fromName)) {
    return fromName;
  }
  if (file.type === "application/pdf") return "pdf";
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/gif") return "gif";
  return "jpg";
}

/**
 * Upload a QR code image, payment screenshot, or PDF/image study material to Supabase Storage.
 */
export async function uploadCoachingAsset(
  file: File,
  folder: "upi-qr" | "payment-proof" | "study-materials",
  ownerKey: string,
): Promise<string> {
  const isMaterial = folder === "study-materials";
  const allowedTypes = isMaterial ? ALLOWED_MATERIAL_MIME_TYPES : ALLOWED_IMAGE_MIME_TYPES;
  const maxBytes = isMaterial ? MAX_MATERIAL_BYTES : MAX_IMAGE_BYTES;
  const isPdfByName = isMaterial && file.name.toLowerCase().endsWith(".pdf");

  if (!allowedTypes.has(file.type) && !isPdfByName) {
    throw new Error(
      isMaterial
        ? "Kripya sirf PDF, PNG, JPG, WEBP ya GIF file upload karein."
        : "Kripya sirf PNG, JPG, WEBP ya GIF image upload karein.",
    );
  }
  if (file.size > maxBytes) {
    throw new Error(
      isMaterial ? "File size 10 MB se kam honi chahiye." : "Image size 5 MB se kam honi chahiye.",
    );
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error("Supabase Storage configured nahi hai.");
  }

  const safeKey = ownerKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "asset";
  const ext = inferExtension(file);
  const objectPath = `${folder}/${safeKey}-${Date.now()}.${ext}`;
  const contentType = file.type || (ext === "pdf" ? "application/pdf" : "image/jpeg");

  const { error: uploadError } = await supabase.storage
    .from(COACHINGDESK_STORAGE_BUCKET)
    .upload(objectPath, file, {
      upsert: true,
      contentType,
    });

  if (uploadError) {
    throw new Error(`File upload fail hua: ${uploadError.message}`);
  }

  const { data } = supabase.storage
    .from(COACHINGDESK_STORAGE_BUCKET)
    .getPublicUrl(objectPath);

  if (!data?.publicUrl) {
    throw new Error("Uploaded image ka public URL nahi mil paya.");
  }
  return data.publicUrl;
}
