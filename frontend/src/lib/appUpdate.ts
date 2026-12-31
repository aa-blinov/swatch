import { hasDraft } from "./draftGuard";
import { toast } from "./hooks";
import i18n from "./i18n";

/** Новая версия скачана: предлагаем поставить сразу, иначе ставим сами, когда приложение свернут. */
export function offerUpdate(install: () => void) {
  let done = false;
  const apply = () => {
    if (done) return;
    done = true;
    document.removeEventListener("visibilitychange", applyWhenHidden);
    install();
  };
  const applyWhenHidden = () => {
    if (document.hidden && !hasDraft()) apply();
  };
  document.addEventListener("visibilitychange", applyWhenHidden);
  applyWhenHidden();
  if (done) return;

  toast(i18n.t("Вышло обновление"), {
    kind: "info",
    durationMs: 15_000,
    actionLabel: i18n.t("Обновить"),
    onAction: () => {
      if (!hasDraft()) return apply();
      toast(i18n.t("Есть несохранённое, при обновлении оно может пропасть"), {
        kind: "info",
        durationMs: 15_000,
        actionLabel: i18n.t("Всё равно обновить"),
        onAction: apply,
      });
    },
  });
}
