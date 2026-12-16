import type { ViewerAdapter, ViewerFormat } from '../../shared/types';

export function selectAdapter(
  format: ViewerFormat,
  adapters: readonly ViewerAdapter[]
): ViewerAdapter | null {
  return adapters.find((adapter) => adapter.format === format) ?? null;
}
