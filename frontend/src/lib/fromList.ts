import type { QueryClient } from "@tanstack/react-query";
import type { AnyRec } from "./api";

/** Запись из уже загруженного списка: показываем карточку сразу, пока едет полный ответ. */
export function fromList(qc: QueryClient, list: string, id: string): AnyRec | undefined {
  for (const [, data] of qc.getQueriesData<AnyRec>({ queryKey: [list] })) {
    const pages: AnyRec[] = data?.pages ?? (data ? [data] : []);
    const found = pages.flatMap((pg) => (Array.isArray(pg) ? pg : Array.isArray(pg.items) ? pg.items : [])).find((x: AnyRec) => x.id === id);
    if (found) return found;
  }
  return undefined;
}
