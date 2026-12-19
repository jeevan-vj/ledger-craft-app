const { releaseToTestflight } = require('./testflight');

function fakeGit({ branch = 'main', status = '', head = 'abc', remote = 'abc', fail = () => false } = {}) {
  return jest.fn((command, args) => {
    const line = [command, ...args].join(' ');
    if (fail(line)) return { status: 1, stdout: '' };
    if (line === 'git rev-parse --abbrev-ref HEAD') return { status: 0, stdout: `${branch}\n` };
    if (line === 'git status --porcelain') return { status: 0, stdout: status };
    if (line === 'git rev-parse HEAD') return { status: 0, stdout: `${head}\n` };
    if (line === 'git rev-parse origin/main') return { status: 0, stdout: `${remote}\n` };
    return { status: 0, stdout: '' };
  });
}

/** In-memory app.json and eas.json, recording each write in the same timeline as commands. */
function fakeFiles({ buildNumber = '14', autoIncrement = false, image = 'macos-tahoe-26.6-xcode-27.1' } = {}, timeline = []) {
  const files = {
    'app.json': `${JSON.stringify({ expo: { version: '1.0.0', ios: { bundleIdentifier: 'com.easybizinvoice.app', buildNumber } } }, null, 2)}\n`,
    'eas.json': JSON.stringify({ build: { production: {
      channel: 'production',
      android: { autoIncrement: true },
      ...(image ? { ios: { image } } : {}),
      ...(autoIncrement ? { [autoIncrement]: { ...(autoIncrement === 'ios' && image ? { image } : {}), autoIncrement: true } } : {}),
    } } }),
  };
  return {
    files,
    read: (name) => files[name],
    write: (name, text) => { files[name] = text; timeline.push(`write ${name}`); },
  };
}

function release(args = [], { git = fakeGit(), files } = {}) {
  const timeline = [];
  const run = jest.fn((command, commandArgs, options) => {
    timeline.push([command, ...commandArgs].join(' '));
    return git(command, commandArgs, options);
  });
  const fs = files ?? fakeFiles({}, timeline);
  releaseToTestflight(args, { run, files: fs, log: () => undefined });
  return { timeline, fs };
}

const BUILD = 'npx --yes eas-cli@25.3.0 build --platform ios --profile production --non-interactive --auto-submit --no-wait';

describe('TestFlight release', () => {
  test('checks, then bumps, commits and pushes the build number, and only then builds', () => {
    const { timeline, fs } = release();
    expect(JSON.parse(fs.files['app.json']).expo.ios.buildNumber).toBe('15');
    const at = (line) => timeline.indexOf(line);
    expect(at('npx jest --silent')).toBeGreaterThan(-1);
    expect(at('npx jest --silent')).toBeLessThan(at('write app.json'));
    expect(at('write app.json')).toBeLessThan(at('git add app.json'));
    expect(at('git add app.json')).toBeLessThan(at('git commit -m Bump iOS build number to 15'));
    expect(at('git commit -m Bump iOS build number to 15')).toBeLessThan(at('git push origin main'));
    expect(at('git push origin main')).toBeLessThan(at(BUILD));
    expect(timeline.at(-1)).toBe(BUILD);
  });

  test('keeps the rest of app.json and its formatting', () => {
    const { fs } = release();
    expect(fs.files['app.json']).toBe(`${JSON.stringify({ expo: { version: '1.0.0', ios: { bundleIdentifier: 'com.easybizinvoice.app', buildNumber: '15' } } }, null, 2)}\n`);
  });

  test('refuses when EAS would bump the number a second time', () => {
    const timeline = [];
    expect(() => release([], { files: fakeFiles({ autoIncrement: 'ios' }, timeline) })).toThrow(/autoIncrement/);
    const profile = fakeFiles({}, timeline);
    profile.files['eas.json'] = JSON.stringify({ build: { production: { autoIncrement: true } } });
    expect(() => release([], { files: profile })).toThrow(/autoIncrement/);
    expect(timeline).not.toContain('write app.json');
  });

  test('refuses unless production iOS builds pin an Xcode 27 or later image', () => {
    for (const image of [null, 'latest', 'auto', 'sdk-58', 'macos-sequoia-15.6-xcode-26.0', 'macos-tahoe-26.5-xcode-26.6']) {
      const timeline = [];
      const files = fakeFiles({ image }, timeline);
      expect(() => release([], { files })).toThrow(/Xcode 27/);
      expect(timeline).toEqual([]);
    }
    for (const image of ['macos-tahoe-26.6-xcode-27.0', 'macos-tahoe-26.6-xcode-27.2', 'macos-tahoe-27.1-xcode-28.0']) {
      expect(() => release([], { files: fakeFiles({ image }) })).not.toThrow();
    }
  });

  test('refuses a branch other than main, any uncommitted change, or a main behind origin', () => {
    expect(() => release([], { git: fakeGit({ branch: 'feat/x' }) })).toThrow(/main/);
    expect(() => release([], { git: fakeGit({ status: ' M src/App.tsx\n' }) })).toThrow(/uncommitted/);
    expect(() => release([], { git: fakeGit({ status: ' M mobile/app.json\n' }) })).toThrow(/uncommitted/);
    expect(() => release([], { git: fakeGit({ remote: 'def' }) })).toThrow(/origin\/main/);
  });

  test('a failed check spends no build number; a failed push builds nothing', () => {
    const lintFails = fakeGit({ fail: (line) => line === 'npm run lint' });
    const timeline = [];
    const files = fakeFiles({}, timeline);
    expect(() => release([], { git: lintFails, files })).toThrow(/lint failed/);
    expect(timeline).not.toContain('write app.json');
    expect(JSON.parse(files.files['app.json']).expo.ios.buildNumber).toBe('14');

    const pushFails = fakeGit({ fail: (line) => line === 'git push origin main' });
    let caught;
    try { release([], { git: pushFails }); } catch (error) { caught = error; }
    expect(caught.message).toMatch(/push failed/);
    expect(caught.message).toMatch(/local commit/);
  });

  test('--skip-checks and --wait change only what they name; unknown options are refused', () => {
    const { timeline } = release(['--skip-checks', '--wait']);
    expect(timeline).not.toContain('npm run lint');
    expect(timeline).toContain('git push origin main');
    expect(timeline.at(-1)).toBe(BUILD.replace(' --no-wait', ''));
    expect(() => release(['--nope'])).toThrow(/Unknown option/);
  });
});
