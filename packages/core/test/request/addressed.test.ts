import { expect, test } from 'bun:test';
import { motty } from '../../src/chain/motty.ts';
import { contractOf } from '../../src/chain/run.ts';
import { type Addressed, addressed } from '../../src/request/addressed.ts';
import { answer } from '../../src/request/answer.ts';
import { stubHost } from '../stub-host.ts';

// Read from a part, which cannot see the root it is used under.
async function addressedAs(model: string, address?: string) {
  let seen: Addressed | undefined;
  const asked = motty({ name: 'asked' }).handle(() => {
    seen = addressed();
    return answer('Hi');
  });
  const fleet = motty({ name: 'fleet' }).route(() => 'asked', { asked });
  const request = {
    id: 'req_1',
    model,
    messages: [{ role: 'user' as const, text: 'Read orders.ts' }],
    tools: [],
    options: {},
    headers: new Headers(),
  };
  const host = stubHost({}, address === undefined ? {} : { address });
  await Array.fromAsync(contractOf(fleet).run(request, host));
  return seen;
}

test.each<[string, string | undefined, Addressed]>([
  ['acme/fleet', 'acme/fleet', { self: true }],
  ['acme/fleet:fast', 'acme/fleet', { self: true, variant: 'fast' }],
  ['acme/fleet:fast-2', 'acme/fleet', { self: true, variant: 'fast-2' }],
  ['fleet', undefined, { self: true }],
  ['fleet:fast', undefined, { self: true, variant: 'fast' }],
])('%s under the address %s names the motty', async (model, address, told) => {
  expect(await addressedAs(model, address)).toEqual(told);
});

test.each([
  ['claude-opus-5-5', 'acme/fleet'],
  ['fleet', 'acme/fleet'],
  ['other/fleet', 'acme/fleet'],
  ['acme/fleet-x', 'acme/fleet'],
  ['acme/fleet:', 'acme/fleet'],
  ['acme/fleet:Fast', 'acme/fleet'],
  ['acme/fleet:2x', 'acme/fleet'],
  ['acme/fleet:fast-', 'acme/fleet'],
  ['acme/fleet:a--b', 'acme/fleet'],
  ['acme/fleet:fast:max', 'acme/fleet'],
  ['acme/fleet', undefined],
])(
  '%s under the address %s names another model, as written',
  async (model, address) => {
    expect(await addressedAs(model, address)).toEqual({ self: false, model });
  },
);
