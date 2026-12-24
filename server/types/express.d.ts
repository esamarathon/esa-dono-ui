import type { Donor } from '@prisma/client';
import type { RequestCredential } from '../lib/authHeader.js';

declare global {
  namespace Express {
    interface Request {
      donor?: Donor;
      /** The verified credential of this request (ADR-0016); set by the auth middlewares. */
      credential?: RequestCredential;
    }
  }
}

export {};
