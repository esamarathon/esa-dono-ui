import client from './client';
import type { Target } from '../types';
export const getTargets = (): Promise<Target[]> => client.get('/goals').then((r) => r.data);
