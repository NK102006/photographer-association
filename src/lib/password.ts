import { randomInt } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

// Argon2id with the parameters OWASP recommends (19 MiB, 2 passes).
const options = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string) => hash(password, options);

let dummyHash: Promise<string> | undefined;

/** With no stored hash it does the same amount of work, so timing does not reveal who is registered. */
export async function verifyPassword(stored: string | undefined, password: string) {
  if (stored) return verify(stored, password);
  await verify(await (dummyHash ??= hashPassword("no-such-user")), password);
  return false;
}

/** How long a temporary password works. */
export const temporaryPasswordExpiry = () => new Date(Date.now() + 72 * 3_600_000);

/** Twelve characters without look-alikes such as 0/O and 1/l. */
export function temporaryPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
}
