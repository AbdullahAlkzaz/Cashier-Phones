import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { ApiError } from "./api";

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
function bytesToBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  if (typeof btoa === "function") {
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < arr.length; i += chunkSize) {
      const slice = arr.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }
  let out = "";
  for (let i = 0; i < arr.length; i += 3) {
    const a = arr[i] ?? 0;
    const b = arr[i + 1] ?? 0;
    const c = arr[i + 2] ?? 0;
    out += BASE64_CHARS[a >> 2];
    out += BASE64_CHARS[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < arr.length ? BASE64_CHARS[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < arr.length ? BASE64_CHARS[c & 63] : "=";
  }
  return out;
}

export async function saveAndShareXlsx(input: {
  bytes: ArrayBuffer;
  filename: string;
  dialogTitle?: string;
}): Promise<void> {
  const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!baseDir) {
    throw new ApiError(0, "FILE_SAVE_FAILED", "تعذر حفظ الملف على الجهاز");
  }
  const safeName = input.filename.replace(/[^a-zA-Z0-9._\-\u0600-\u06FF ]/g, "_") || "shortages.xlsx";
  const uri = `${baseDir}${Date.now()}-${safeName}`;
  const base64 = bytesToBase64(input.bytes);
  await FileSystem.writeAsStringAsync(uri, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });

  const available = await Sharing.isAvailableAsync();
  if (!available) {
    throw new ApiError(0, "SHARE_NOT_AVAILABLE", "المشاركة غير متاحة على هذا الجهاز");
  }

  await Sharing.shareAsync(uri, {
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    dialogTitle: input.dialogTitle ?? "مشاركة النواقص",
    UTI: "org.openxmlformats.spreadsheetml.sheet",
  });
}
