import { ask } from './hub.ts';

const listed = 'https://motty.sh/models';

// The core's mark is a registry symbol, so any copy of the SDK sets this one.
export const mark = Symbol.for('@mottyjs/core');

function read(value: unknown, key: PropertyKey): unknown {
  if (
    (typeof value !== 'object' || value === null) &&
    typeof value !== 'function'
  ) {
    return undefined;
  }
  return Reflect.get(value, key);
}

/** The base models a built motty declares. Throws when its core declares none. */
export function declaredBy(motty: unknown): readonly string[] {
  const models = read(read(read(motty, mark), 'description'), 'models');
  if (
    !Array.isArray(models) ||
    !models.every((name) => typeof name === 'string')
  ) {
    throw new Error(
      'The motty does not declare its models, so it was built with an older @mottyjs/core. Update @mottyjs/core.',
    );
  }
  return models;
}

function served(body: unknown): ReadonlySet<string> | undefined {
  const data = read(body, 'data');
  if (!Array.isArray(data)) return undefined;
  const ids = data.map((model) => read(model, 'id'));
  return ids.every((id) => typeof id === 'string') ? new Set(ids) : undefined;
}

/** Throws unless the Hub at `origin` serves every model given. */
export async function checkServed(
  models: readonly string[],
  origin: string,
): Promise<void> {
  if (models.length === 0) return;
  const known = await ask(
    { origin, path: '/v1/base-models', what: 'list of base models' },
    { method: 'GET', headers: {} },
    served,
  );
  const unserved = models.filter((name) => !known.has(name));
  if (unserved.length > 0) {
    throw new Error(
      [
        'The Hub serves no base model named',
        ...unserved.map((name) => `  ${name}`),
        `Call only the models at ${listed}`,
      ].join('\n'),
    );
  }
}
