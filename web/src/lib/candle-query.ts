import {queryOptions} from '@tanstack/react-query';

export const SPOT_CHART_DEFAULT_BAR = '15m';

export function candleQuery(chain: string, address: string, bar: string) {
  return queryOptions({
    queryKey: ['token-candles', chain, address, bar],
    queryFn: async ({signal}) => {
      const params = new URLSearchParams({chain, address, bar});
      const response = await fetch('/api/trenches/candles?' + params, {signal: AbortSignal.any([signal, AbortSignal.timeout(7000)])});
      if (!response.ok) throw new Error('Chart unavailable');
      return (await response.json()).candles as string[][];
    },
    staleTime: bar === '1s' ? 800 : 5000,
    retry: false,
  });
}
