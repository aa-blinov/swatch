import { QueryClient, keepPreviousData } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      placeholderData: keepPreviousData,
      refetchOnWindowFocus: false,
      // На 4xx повтор ничего не изменит, только дольше держит заглушку
      retry: (failures, error) => {
        const status = (error as { status?: number }).status ?? 0;
        return failures < 3 && !(status >= 400 && status < 500);
      },
    },
  },
});
