import { current } from './context.ts';

/**
 * How a request named its model: this motty, with or without a variant after
 * a colon, or another model as the caller wrote it.
 */
export type Addressed =
  | { readonly self: true; readonly variant?: string }
  | { readonly self: false; readonly model: string };

// The Hub's shape for a name, its length limits left to the Hub.
const variantName = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * Tells how the running request named its model, against the address the host
 * serves the motty under, or its own name. It throws outside a request.
 *
 * @example
 * ```ts
 * const asked = addressed();
 * if (asked.self && asked.variant === "fast") return luna.complete(prompt);
 * ```
 */
export function addressed(): Addressed {
  const { addressing } = current();
  if (addressing === undefined) {
    throw new Error('Called outside a motty: no motty was asked for here');
  }
  const { model, address } = addressing;
  if (model === address) return { self: true };
  const variant = model.startsWith(`${address}:`)
    ? model.slice(address.length + 1)
    : '';
  return variantName.test(variant)
    ? { self: true, variant }
    : { self: false, model };
}
