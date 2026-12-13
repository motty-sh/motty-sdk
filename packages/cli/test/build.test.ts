import { afterAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { baseModels, cleanUp, folder, motty, starter } from './project.ts';

// Stands in for the Hub's list of base models, which serves one of the
// starter's two.
const hub = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === '/v1/base-models'
      ? baseModels(['openai/gpt-6-luna'])
      : new Response(null, { status: 404 }),
});

afterAll(async () => {
  hub.stop(true);
  await cleanUp();
});

test.each([
  ['a default export that is not a motty', 'export default 42;\n'],
  ['no default export', 'export const answer = 42;\n'],
])('a source with %s fails the build', async (_case, source) => {
  const project = await folder();
  await Bun.write(join(project, 'src/motty.ts'), source);

  const { code, err } = await motty(['build'], project);

  expect([code, err]).toEqual([
    1,
    'src/motty.ts has no default export that is a motty. Export one with export default motty({ name }).\n',
  ]);
});

test('a source that does not bundle fails with what the bundler says', async () => {
  const project = await folder();
  await Bun.write(join(project, 'src/motty.ts'), 'import "./gone.ts";\n');

  const { code, err } = await motty(['build'], project);

  expect(code).toBe(1);
  expect(err).toStartWith('Could not bundle src/motty.ts.\n');
  expect(err).toContain('./gone.ts');
});

test('a motty bundled past the 5 MiB the Hub takes is built with a warning', async () => {
  const project = await starter();
  await Bun.write(
    join(project, 'src/motty.ts'),
    `import { motty } from "@mottyjs/core";
const padding = "${'x'.repeat(5 * 1024 * 1024)}";
export default motty({ name: padding.length > 0 ? "big" : "small" });
`,
  );

  const { code, out, err } = await motty(['build'], project);

  expect([code, out, err]).toEqual([
    0,
    expect.stringMatching(
      /^Built dist\/motty\.js, 5\.\d MiB\nIt declares no models\n$/,
    ),
    'dist/motty.js is over the 5.0 MiB the Hub takes, so a deploy will be refused.\n',
  ]);
});

test('a motty built by a core that declares no models fails the build, and the author is told to update it', async () => {
  const project = await folder();
  await Bun.write(
    join(project, 'src/motty.ts'),
    `export default {
  [Symbol.for("@mottyjs/core")]: {
    version: 2,
    description: { sdk: "0.4.0", name: "old", plugins: [] },
    run() {},
  },
};
`,
  );

  const { code, err } = await motty(['build'], project);

  expect([code, err]).toEqual([
    1,
    'The motty does not declare its models, so it was built with an older @mottyjs/core. Update @mottyjs/core.\n',
  ]);
});

test('a motty that declares a model the Hub does not serve fails the build, naming it', async () => {
  const project = await starter();

  const { code, out, err } = await motty(
    ['build', '--api', hub.url.origin],
    project,
  );

  expect([code, out, err]).toEqual([
    1,
    expect.stringContaining(
      'It declares openai/gpt-6-luna, openai/gpt-6.1-sol\n',
    ),
    'The Hub serves no base model named\n  openai/gpt-6.1-sol\nCall only the models at https://motty.sh/models\n',
  ]);
});

test('a motty that declares models fails the build when the Hub cannot be reached', async () => {
  const project = await starter();

  const { code, err } = await motty(['build'], project, {
    MOTTY_API_ORIGIN: 'http://127.0.0.1:1',
  });

  expect([code, err]).toEqual([
    1,
    expect.stringContaining('Could not reach the Hub at http://127.0.0.1:1: '),
  ]);
});
