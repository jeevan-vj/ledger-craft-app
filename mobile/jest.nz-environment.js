// Runs a test file in New Zealand time. CI runs in UTC, where the local day and the UTC day are
// always the same, so a form that defaults to the UTC day passes there. Use it with a docblock:
// @jest-environment ./jest.nz-environment.js
const { TestEnvironment } = require('jest-environment-node');

module.exports = class NzEnvironment extends TestEnvironment {
  async setup() {
    this.originalTimezone = process.env.TZ;
    process.env.TZ = 'Pacific/Auckland';
    await super.setup();
  }

  async teardown() {
    await super.teardown();
    if (this.originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = this.originalTimezone;
  }
};
