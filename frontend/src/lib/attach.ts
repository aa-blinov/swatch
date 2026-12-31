import { uploadMedia } from "./api";
import { toast } from "./hooks";
import i18n from "./i18n";

export interface Attachment {
  file: File;
  ownerType: string;
  ownerId: string;
}

/**
 * Догружает файлы к уже созданной записи. Не бросает ошибку: запись сохранена, и повторное «Сохранить»
 * создало бы вторую. Незагруженное остаётся в сообщении с кнопкой «Повторить», фото прямо с камеры
 * больше нигде не хранится. Возвращает true, если загрузилось всё.
 */
export async function attachFiles(items: Attachment[], onRetried: () => void): Promise<boolean> {
  const failed: Attachment[] = [];
  for (const item of items) {
    await uploadMedia(item.file, item.ownerType, item.ownerId).catch(() => failed.push(item));
  }
  if (!failed.length) return true;
  toast(i18n.t("Сохранено, но файлы не загрузились: {{count}}", { count: failed.length }), {
    kind: "error",
    actionLabel: i18n.t("common.retry"),
    durationMs: 30000,
    onAction: () =>
      void attachFiles(failed, onRetried).then((ok) => {
        onRetried();
        if (ok) toast(i18n.t("Файлы загружены"));
      }),
  });
  return false;
}
