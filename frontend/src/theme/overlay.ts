// Элементы поверх фотографий не зависят от темы: фото одинаковое и днём, и ночью

/** Кнопка или метка прямо на фото */
export const onPhoto = { color: "#fff", bgcolor: "rgba(0,0,0,0.56)", "&:hover": { bgcolor: "rgba(0,0,0,0.76)" } };

/** Затемнение фото, пока оно загружается */
export const PHOTO_DIM = "rgba(0,0,0,0.48)";

/** Подпись в просмотре фото */
export const ON_DARK_TEXT = "rgba(255,255,255,0.85)";

/** Кнопки и метки в просмотре фото на тёмном фоне */
export const onDark = {
  color: "#fff",
  bgcolor: "rgba(255,255,255,0.16)",
  borderColor: "transparent",
  "&:hover": { bgcolor: "rgba(255,255,255,0.24)", borderColor: "transparent" },
  "&.Mui-disabled": { color: "rgba(255,255,255,0.38)", bgcolor: "rgba(255,255,255,0.08)", borderColor: "transparent" },
};
