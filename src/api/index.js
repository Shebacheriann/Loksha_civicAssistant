import { USE_MOCK } from './config';
import { realApi } from './client';
import { mockApi } from './mock';

export const api = USE_MOCK ? mockApi : realApi;
export { USE_MOCK };
export { ApiError } from './client';
