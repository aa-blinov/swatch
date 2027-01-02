export const DEFAULT_PROJECT_TYPES = [
  "Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Костюм", "Форма", "Шторы", "Ремонт", "Аксессуары", "Прочее",
];

/** Тип по названию: «Подшить брюки» это «Брюки». Не узнали, значит «Прочее», а не первое «Платье». */
export function guessProjectType(types: string[], text: string): string {
  const low = text.toLocaleLowerCase();
  // Без окончания, чтобы «юбку» нашла «Юбка»
  const hit = types.find((x) => x.length > 2 && low.includes(x.toLocaleLowerCase().slice(0, Math.max(3, x.length - 2))));
  return hit || types.find((x) => /^(прочее|другое|other)$/i.test(x)) || types[types.length - 1] || "Прочее";
}

/** Цена с наценкой, крупные суммы округляем вверх до сотни. */
export function clientPrice(cost: number, markup: number): number {
  const raw = Math.round(cost * (100 + Math.max(0, markup))) / 100;
  return raw >= 10_000 ? Math.ceil(raw / 100) * 100 : Math.ceil(raw);
}
