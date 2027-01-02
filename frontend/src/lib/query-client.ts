import { QueryClient, type Query } from "@tanstack/react-query";

/** Прошлый список под новым фильтром держим, чтобы экран не мигал. Чужую карточку под новым номером показывать нельзя. */
const keepList = (previous: unknown, query?: Query) => {
  const key = query?.queryKey ?? [];
  const isCard = key[1] === "one" || (key.length === 2 && /^(pattern|material|project|project-media|collection)$/.test(String(key[0])));
  return isCard ? undefined : previous;
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      placeholderData: keepList as never,
      refetchOnWindowFocus: false,
      // На 4xx повтор ничего не изменит, только дольше держит заглушку
      retry: (failures, error) => {
        const status = (error as { status?: number }).status ?? 0;
        return failures < 3 && !(status >= 400 && status < 500);
      },
    },
  },
});
