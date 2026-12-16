import type { ViewerAdapter } from '../../shared/types';
import { pdfAdapter } from './pdf-adapter';
import { jsonAdapter } from './json-adapter';
import { imageAdapter } from './image-adapter';
import { markdownAdapter } from './markdown-adapter';

export const DEFAULT_ADAPTERS: ViewerAdapter[] = [
  pdfAdapter,
  jsonAdapter,
  imageAdapter,
  markdownAdapter,
];
