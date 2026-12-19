#!/usr/bin/env node
/**
 * Builds the iOS production app from the latest main on EAS and submits it to TestFlight.
 *
 *   npm run release:ios                 # checks, then queue build + submit, return at once
 *   npm run release:ios -- --wait       # stay attached until the build finishes
 *   npm run release:ios -- --skip-checks
 *
 * Needs `eas login` once. Signing and the App Store Connect key are stored on EAS,
 * and the production API URL comes from the EAS "production" environment, not .env.
 * EAS bumps ios.buildNumber in mobile/app.json; commit that bump in a pull request.
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const EAS = ['--yes', 'eas-cli@25.3.0'];
const OPTIONS = new Set(['--skip-checks', '--wait', '--help']);
// The previous release's build number bump may still be waiting for its pull request.
const ALLOWED_DIRTY = new Set(['mobile/app.json', 'app.json']);

function defaultRun(command, args, { cwd, capture }) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
  return { status: result.error ? null : result.status, stdout: result.stdout ?? '' };
}

function releaseToTestflight(args, { run = defaultRun, cwd = path.resolve(__dirname, '..'), log = console.log } = {}) {
  for (const arg of args) if (!OPTIONS.has(arg)) throw new Error(`Unknown option ${arg}. Use --skip-checks, --wait or --help.`);
  if (args.includes('--help')) {
    log('Usage: npm run release:ios [-- --wait] [-- --skip-checks]');
    return;
  }
  const step = (label, command, commandArgs, capture = false) => {
    const result = run(command, commandArgs, { cwd, capture });
    if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status ?? 'unavailable'}). Nothing was submitted.`);
    return result.stdout;
  };
  const read = (label, command, commandArgs) => step(label, command, commandArgs, true).trim();

  log('1/4 Checking the checkout is the latest main');
  const branch = read('Reading the branch', 'git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== 'main') throw new Error(`Release from main, not ${branch}. Run: git switch main && git pull --ff-only`);
  const dirty = step('Reading git status', 'git', ['status', '--porcelain'], true)
    .split('\n').filter(Boolean).map((line) => line.slice(3)).filter((file) => !ALLOWED_DIRTY.has(file));
  if (dirty.length > 0) throw new Error(`There are uncommitted changes: ${dirty.join(', ')}. Commit or set them aside first.`);
  step('git fetch', 'git', ['fetch', 'origin', 'main']);
  if (read('Reading HEAD', 'git', ['rev-parse', 'HEAD']) !== read('Reading origin/main', 'git', ['rev-parse', 'origin/main'])) {
    throw new Error('Local main differs from origin/main. Run: git pull --ff-only');
  }

  log('2/4 Checking the EAS login');
  step('eas whoami (run `npx eas-cli login` once)', 'npx', [...EAS, 'whoami']);

  if (args.includes('--skip-checks')) {
    log('3/4 Skipping lint, typecheck and tests (--skip-checks)');
  } else {
    log('3/4 Lint, typecheck and tests');
    step('lint', 'npm', ['run', 'lint']);
    step('typecheck', 'npx', ['tsc', '--noEmit']);
    step('tests', 'npx', ['jest', '--silent']);
  }

  log('4/4 Building iOS production on EAS and submitting it to TestFlight');
  const build = ['build', '--platform', 'ios', '--profile', 'production', '--non-interactive', '--auto-submit'];
  step('EAS build', 'npx', [...EAS, ...build, ...(args.includes('--wait') ? [] : ['--no-wait'])]);
  log('Queued. EAS emails when the build is processed; TestFlight testers get it after Apple processing (about 10-30 min).');
  log('Commit the ios.buildNumber bump in mobile/app.json in a pull request.');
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
