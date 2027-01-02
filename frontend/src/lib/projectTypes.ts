export const DEFAULT_PROJECT_TYPES = [
  "Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Костюм", "Форма", "Шторы", "Ремонт", "Аксессуары", "Прочее",
];

/** Тип по названию: «Юбка в пол» это «Юбка», «Подшить брюки» это «Ремонт». Не узнали, значит «Прочее», а не первое «Платье». */
const HINTS: [RegExp, string][] = [
  [/^(подши|ушить|ушив|укорот|удлин|замен|почин|штоп|ремонт|перешить|зашить|расшить)/, "Ремонт"],
  [/^(штор|тюл|портьер|гардин|ламбрекен)/, "Шторы"],
  [/^(кител|халат|фартук|униформ|форм)/, "Форма"],
];

export function guessProjectType(types: string[], text: string): string {
  for (const word of text.toLocaleLowerCase().split(/[^\p{L}]+/u)) {
    const hint = HINTS.find(([re, type]) => re.test(word) && types.includes(type));
    if (hint) return hint[1];
    // Без окончания, чтобы «юбку» нашла «Юбка»
    const hit = types.find((x) => x.length > 2 && word.startsWith(x.toLocaleLowerCase().slice(0, Math.max(3, x.length - 2))));
    if (hit) return hit;
  }
  return types.find((x) => /^(прочее|другое|other)$/i.test(x)) || types[types.length - 1] || "Прочее";
}

/** Цена с наценкой, крупные суммы округляем вверх до сотни. */
export function clientPrice(cost: number, markup: number): number {
  const raw = Math.round(cost * (100 + Math.max(0, markup))) / 100;
  return raw >= 10_000 ? Math.ceil(raw / 100) * 100 : Math.ceil(raw);
}
