const { releaseToTestflight } = require('./testflight');

function fakeGit({ branch = 'main', status = '', head = 'abc', remote = 'abc' } = {}) {
  return jest.fn((command, args) => {
    const line = [command, ...args].join(' ');
    if (line === 'git rev-parse --abbrev-ref HEAD') return { status: 0, stdout: `${branch}\n` };
    if (line === 'git status --porcelain') return { status: 0, stdout: status };
    if (line === 'git rev-parse HEAD') return { status: 0, stdout: `${head}\n` };
    if (line === 'git rev-parse origin/main') return { status: 0, stdout: `${remote}\n` };
    return { status: 0, stdout: '' };
  });
}

const commands = (run) => run.mock.calls.map(([command, args]) => [command, ...args].join(' '));
const quiet = { log: () => undefined };

describe('TestFlight release', () => {
  test('checks, then builds iOS production on EAS and submits it to TestFlight without waiting', () => {
    const run = fakeGit();
    releaseToTestflight([], { run, ...quiet });
    const ran = commands(run);
    expect(ran).toContain('git fetch origin main');
    expect(ran).toContain('npx --yes eas-cli@25.3.0 whoami');
    expect(ran).toContain('npm run lint');
    expect(ran).toContain('npx tsc --noEmit');
    expect(ran.at(-1)).toBe('npx --yes eas-cli@25.3.0 build --platform ios --profile production --non-interactive --auto-submit --no-wait');
    expect(ran.indexOf('npx jest --silent')).toBeLessThan(ran.length - 1);
  });

  test('refuses a branch other than main, a dirty tree, or a main behind origin', () => {
    expect(() => releaseToTestflight([], { run: fakeGit({ branch: 'feat/x' }), ...quiet })).toThrow(/main/);
    expect(() => releaseToTestflight([], { run: fakeGit({ status: ' M src/App.tsx\n' }), ...quiet })).toThrow(/uncommitted/);
    expect(() => releaseToTestflight([], { run: fakeGit({ remote: 'def' }), ...quiet })).toThrow(/origin\/main/);
  });

  test('allows the build number bump left by the last release', () => {
    const run = fakeGit({ status: ' M mobile/app.json\n' });
    expect(() => releaseToTestflight([], { run, ...quiet })).not.toThrow();
  });

  test('--skip-checks and --wait change only what they name; a failed step stops the release', () => {
    const run = fakeGit();
    releaseToTestflight(['--skip-checks', '--wait'], { run, ...quiet });
    const ran = commands(run);
    expect(ran).not.toContain('npm run lint');
    expect(ran.at(-1)).toBe('npx --yes eas-cli@25.3.0 build --platform ios --profile production --non-interactive --auto-submit');

    const failing = jest.fn((command, args) => (args.includes('lint') ? { status: 1, stdout: '' } : fakeGit()(command, args)));
    expect(() => releaseToTestflight([], { run: failing, ...quiet })).toThrow(/lint failed/);
    expect(commands(failing).some((line) => line.includes(' build '))).toBe(false);
    expect(() => releaseToTestflight(['--nope'], { run: fakeGit(), ...quiet })).toThrow(/Unknown option/);
  });
});
