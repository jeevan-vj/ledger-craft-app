#!/usr/bin/env node
/**
 * Builds the iOS production app from the latest main on EAS and submits it to TestFlight.
 *
 *   npm run release:ios                 # checks, bump + push build number, queue build + submit
 *   npm run release:ios -- --wait       # stay attached until the build finishes
 *   npm run release:ios -- --skip-checks
 *
 * The build number is raised in mobile/app.json, committed and pushed to main *before* EAS
 * builds, so git always matches what is in TestFlight. EAS must not bump it again, so the
 * production profile in eas.json auto-increments Android only.
 *
 * Production iOS builds must pin an Xcode 27 or later EAS image (eas.json build.production.ios.image),
 * because App Store Connect requires the iOS 27 SDK from April 2027.
 *
 * Needs `eas login` once. Signing and the App Store Connect key are stored on EAS,
 * and the production API URL comes from the EAS "production" environment, not .env.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const EAS = ['--yes', 'eas-cli@25.3.0'];
const OPTIONS = new Set(['--skip-checks', '--wait', '--help']);
const MIN_XCODE = 27;

/** Xcode major version named in an EAS image such as macos-tahoe-26.6-xcode-27.1; 0 for aliases like latest or sdk-58. */
function xcodeMajor(image) {
  const match = /-xcode-(\d+)(?:\.\d+)*$/.exec(image ?? '');
  return match ? Number(match[1]) : 0;
}

function defaultRun(command, args, { cwd, capture }) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
  return { status: result.error ? null : result.status, stdout: result.stdout ?? '' };
}

function diskFiles(cwd) {
  return {
    read: (name) => fs.readFileSync(path.join(cwd, name), 'utf8'),
    write: (name, text) => fs.writeFileSync(path.join(cwd, name), text),
  };
}

function releaseToTestflight(args, { run = defaultRun, cwd = path.resolve(__dirname, '..'), files = diskFiles(cwd), log = console.log } = {}) {
  for (const arg of args) if (!OPTIONS.has(arg)) throw new Error(`Unknown option ${arg}. Use --skip-checks, --wait or --help.`);
  if (args.includes('--help')) {
    log('Usage: npm run release:ios [-- --wait] [-- --skip-checks]');
    return;
  }
  const step = (label, command, commandArgs, capture = false, note = 'Nothing was submitted.') => {
    const result = run(command, commandArgs, { cwd, capture });
    if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status ?? 'unavailable'}). ${note}`);
    return result.stdout;
  };
  const read = (label, command, commandArgs) => step(label, command, commandArgs, true).trim();

  log('1/5 Checking the checkout is the latest main');
  const production = JSON.parse(files.read('eas.json')).build?.production ?? {};
  if (production.autoIncrement || production.ios?.autoIncrement) {
    throw new Error('eas.json production has autoIncrement, so EAS would bump the build number again after this script. Remove it first.');
  }
  if (xcodeMajor(production.ios?.image) < MIN_XCODE) {
    throw new Error(`eas.json production ios.image must pin an Xcode ${MIN_XCODE} or later EAS image, such as macos-tahoe-26.6-xcode-27.1. App Store Connect requires the iOS ${MIN_XCODE} SDK from April 2027 (ITMS-90725).`);
  }
  const branch = read('Reading the branch', 'git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== 'main') throw new Error(`Release from main, not ${branch}. Run: git switch main && git pull --ff-only`);
  const dirty = step('Reading git status', 'git', ['status', '--porcelain'], true).split('\n').filter(Boolean).map((line) => line.slice(3));
  if (dirty.length > 0) throw new Error(`There are uncommitted changes: ${dirty.join(', ')}. Commit or set them aside first.`);
  step('git fetch', 'git', ['fetch', 'origin', 'main']);
  if (read('Reading HEAD', 'git', ['rev-parse', 'HEAD']) !== read('Reading origin/main', 'git', ['rev-parse', 'origin/main'])) {
    throw new Error('Local main differs from origin/main. Run: git pull --ff-only');
  }

  log('2/5 Checking the EAS login');
  step('eas whoami (run `npx eas-cli login` once)', 'npx', [...EAS, 'whoami']);

  if (args.includes('--skip-checks')) {
    log('3/5 Skipping lint, typecheck and tests (--skip-checks)');
  } else {
    log('3/5 Lint, typecheck and tests');
    step('lint', 'npm', ['run', 'lint']);
    step('typecheck', 'npx', ['tsc', '--noEmit']);
    step('tests', 'npx', ['jest', '--silent']);
  }

  const app = JSON.parse(files.read('app.json'));
  const current = Number.parseInt(app.expo?.ios?.buildNumber ?? '', 10);
  if (!Number.isInteger(current) || current < 1) throw new Error('app.json expo.ios.buildNumber is not a whole number.');
  const next = String(current + 1);
  log(`4/5 Bumping the iOS build number ${current} -> ${next} and pushing it to main`);
  app.expo.ios.buildNumber = next;
  files.write('app.json', `${JSON.stringify(app, null, 2)}\n`);
  step('git add', 'git', ['add', 'app.json']);
  step('git commit', 'git', ['commit', '-m', `Bump iOS build number to ${next}`]);
  step('git push', 'git', ['push', 'origin', 'main'], false,
    'The bump is a local commit on main; nothing was built. Fix the push and run `git push origin main`, or drop it with `git reset --hard origin/main`.');

  log(`5/5 Building iOS ${app.expo.version} (${next}) on EAS and submitting it to TestFlight`);
  const build = ['build', '--platform', 'ios', '--profile', 'production', '--non-interactive', '--auto-submit'];
  step('EAS build', 'npx', [...EAS, ...build, ...(args.includes('--wait') ? [] : ['--no-wait'])], false,
    `Build number ${next} is already pushed; the next run uses ${current + 2}.`);
  log('Queued. EAS emails when the build is processed; TestFlight testers get it after Apple processing (about 10-30 min).');
}

module.exports = { releaseToTestflight };

if (require.main === module) {
  try {
    releaseToTestflight(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
