import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random opaque token, URL-safe. */
export const generateOpaqueToken = (): string => randomBytes(32).toString('base64url');

/**
 * Refresh tokens are high-entropy random values, so a fast unsalted hash is
 * sufficient (no dictionary to brute-force) and lets us look tokens up by hash.
 */
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
