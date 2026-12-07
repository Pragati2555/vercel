// Small dependency-free in-memory rate limiter (per IP + route key). Suitable for a single
// instance; use a shared store (e.g. Redis) when running several API instances.
const createRateLimiter = ({ windowMs = 15 * 60 * 1000, max = 10, message = 'Too many attempts. Please try again later.', keyFn } = {}) => {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, Math.min(windowMs, 60 * 1000));
  sweep.unref();

  const limiter = (req, res, next) => {
    const now = Date.now();
    const key = keyFn ? keyFn(req) : (req.ip || req.socket?.remoteAddress || 'unknown');
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ success: false, message });
    }
    next();
  };
  limiter.reset = () => hits.clear();
  return limiter;
};

module.exports = createRateLimiter;
