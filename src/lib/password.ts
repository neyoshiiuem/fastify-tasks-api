import argon2 from 'argon2';

export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  verify(hash: string, plain: string): Promise<boolean>;
}

export interface Argon2Cost {
  memoryCost?: number;
  timeCost?: number;
}

/**
 * argon2id hasher. The library defaults (64 MiB, 3 passes) are used in
 * production; tests pass a lower cost to stay fast while exercising the same code.
 */
export function createArgon2Hasher(cost: Argon2Cost = {}): PasswordHasher {
  return {
    hash: (plain) => argon2.hash(plain, { type: argon2.argon2id, ...cost }),
    verify: async (hash, plain) => {
      try {
        return await argon2.verify(hash, plain);
      } catch {
        // Malformed hash: treat as a failed match rather than a 500.
        return false;
      }
    },
  };
}
