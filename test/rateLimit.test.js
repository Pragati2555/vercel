const test = require('node:test');
const assert = require('node:assert/strict');
const createRateLimiter = require('../middleware/rateLimit');

const run = (limiter, ip = '1.1.1.1') => {
  const res = { headers: {}, set(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  let passed = false;
  limiter({ ip }, res, () => { passed = true; });
  return { passed, res };
};

test('allows up to max requests then returns 429 with Retry-After', () => {
  const limiter = createRateLimiter({ max: 3, windowMs: 60000 });
  for (let i = 0; i < 3; i += 1) assert.equal(run(limiter).passed, true);
  const blocked = run(limiter);
  assert.equal(blocked.passed, false);
  assert.equal(blocked.res.code, 429);
  assert.ok(blocked.res.headers['Retry-After']);
});

test('limits are tracked per client key', () => {
  const limiter = createRateLimiter({ max: 1, windowMs: 60000 });
  assert.equal(run(limiter, 'a').passed, true);
  assert.equal(run(limiter, 'b').passed, true);
  assert.equal(run(limiter, 'a').passed, false);
});

test('reset clears counters', () => {
  const limiter = createRateLimiter({ max: 1, windowMs: 60000 });
  run(limiter); assert.equal(run(limiter).passed, false);
  limiter.reset(); assert.equal(run(limiter).passed, true);
});
