/** Столько хранит сервер (MAX_FULL_EDGE в services/media.py), больше отправлять незачем. */
const MAX_EDGE = 1920;
const SKIP_BYTES = 700 * 1024;
const shrunk = new WeakMap<File, Promise<File>>();

async function shrink(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
    canvas.width = 0; // Safari сам отдаёт память холста не сразу
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file; // браузер не смог открыть: пусть решает сервер
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Снимок с телефона весит 3-15 МБ, а 48-мегапиксельный сервер и вовсе не примет.
 * Уменьшаем на месте: уходит в разы меньше, и место съёмки телефон не покидает.
 * PNG не трогаем: у него бывает прозрачность.
 */
export function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|webp|heic|heif)$/.test(file.type) || file.size < SKIP_BYTES) return Promise.resolve(file);
  const known = shrunk.get(file);
  if (known) return known;
  const task = shrink(file);
  shrunk.set(file, task);
  return task;
}
