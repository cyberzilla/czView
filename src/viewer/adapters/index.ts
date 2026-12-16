import type { ViewerAdapter } from '../../shared/types';
import { pdfAdapter } from './pdf-adapter';

export const DEFAULT_ADAPTERS: ViewerAdapter[] = [pdfAdapter];
