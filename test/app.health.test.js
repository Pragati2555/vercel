const assert = require('node:assert/strict');
const test = require('node:test');
const app = require('../app');

test('health endpoint responds without starting a database connection', async () => {
  const server = app.listen(0);
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, message: 'eVijay Ads API is running' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
