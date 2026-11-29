import type { Request, Response, NextFunction } from 'express';

/**
 * Sliding-window per-IP rate limiter for API abuse & DoS protection.
 */
export function createIpRateLimiter(maxRequests = 60, windowMs = 60_000) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = (hits.get(ip) || []).filter((ts) => ts > cutoff);

    if (prev.length >= maxRequests) {
      res.status(429).json({
        error: 'rate_limit_exceeded',
        message: 'Too many requests; please wait a few seconds.',
      });
      return;
    }

    prev.push(now);
    hits.set(ip, prev);

    // Opportunistic prune to keep memory bounded
    if (hits.size > 1000) {
      for (const [key, list] of hits.entries()) {
        if (list.every((ts) => ts <= cutoff)) hits.delete(key);
      }
    }

    next();
  };
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
}
