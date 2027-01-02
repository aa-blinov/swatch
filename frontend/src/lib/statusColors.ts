import type { Theme } from "@mui/material/styles";

/** Цвета статуса изделия, одни и те же в списке и в карточке */
export function statusColors({ md3 }: Theme, status: string) {
  const [bgcolor, color] =
    status === "completed"
      ? [md3.successContainer, md3.onSuccessContainer]
      : status === "in_progress"
        ? [md3.primaryContainer, md3.onPrimaryContainer]
        : [md3.surfaceContainer, md3.onSurface];
  return { bgcolor, color, fontWeight: 600, "&:hover": { bgcolor } };
}
