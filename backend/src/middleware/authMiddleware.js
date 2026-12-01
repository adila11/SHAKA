import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { dbStore } from '../data/dbStore.js';

export const protect = async (req, res, next) => {
  let token;
  const authHeader = req.headers.authorization;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, no token provided',
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtSecret, { algorithms: [config.jwtAlgorithm] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      const unverified = jwt.decode(token);
      if (unverified && unverified.sessionId) {
        const session = await dbStore.sessions.findBySessionId(unverified.sessionId);
        if (session && !session.revoked && new Date(session.expiresAt) > new Date()) {
          const user = await dbStore.users.findByUsername(session.username);
          return res.status(401).json({
            success: false,
            message: 'Access token expired. Refresh required.',
            tokenExpired: true,
            sessionId: unverified.sessionId,
            accessCodeEnabled: Boolean(user?.accessCodeEnabled),
          });
        }
      }
      return res.status(401).json({
        success: false,
        message: 'Session expired due to 24 hours of inactivity. Please log in again.',
        sessionExpired: true,
      });
    }

    return res.status(401).json({
      success: false,
      message: 'Not authorized, token invalid or malformed',
    });
  }

  try {
    // 1. Validate primary 24-hour session directly from sessions collection
    const session = await dbStore.sessions.findBySessionId(decoded.sessionId);
    if (!session) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized, session not found',
        sessionRevoked: true,
      });
    }

    if (session.revoked) {
      return res.status(401).json({
        success: false,
        message: 'Session has been revoked or terminated. Please log in again.',
        sessionRevoked: true,
      });
    }

    if (
      decoded.username &&
      session.username &&
      decoded.username.toLowerCase() !== session.username.toLowerCase()
    ) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized, session does not belong to authenticated user.',
        sessionRevoked: true,
      });
    }

    const userDoc = await dbStore.users.findByUsername(session.username);
    if (!userDoc) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized, user not found',
        sessionRevoked: true,
      });
    }
    const user = userDoc.toObject ? userDoc.toObject() : { ...userDoc };

    // Validate 24-hour inactivity expiration (check both expiresAt and lastActivityAt)
    const now = new Date();
    const inactivityExpired =
      session.lastActivityAt &&
      now.getTime() - new Date(session.lastActivityAt).getTime() >= config.sessionInactivityMs;

    if (new Date(session.expiresAt) <= now || inactivityExpired) {
      dbStore.sessions.revokeSession(user.username, decoded.sessionId).catch(() => {});
      return res.status(401).json({
        success: false,
        message: 'Session expired due to 24 hours of inactivity. Please log in again.',
        sessionExpired: true,
      });
    }

    // 2. Sliding 24-Hour Session Expiration: Reset 24-hour inactivity countdown
    const nextExpiresAt = new Date(now.getTime() + config.sessionInactivityMs);
    session.lastActivityAt = now;
    session.expiresAt = nextExpiresAt;
    dbStore.sessions.touchSessionActivity(user.username, decoded.sessionId).catch(() => {});

    // Synchronize token expiration: If token age > 15 minutes, issue fresh 24h token in response header
    const tokenAgeSec = Math.floor(now.getTime() / 1000) - (decoded.iat || 0);
    if (tokenAgeSec > config.tokenRefreshIntervalSec) {
      try {
        const refreshedToken = jwt.sign(
          {
            id: user._id || user.username,
            username: user.username,
            role: user.role || 'Member',
            sessionId: decoded.sessionId,
            type: 'access',
          },
          config.jwtSecret,
          { expiresIn: config.jwtAccessExpiresIn, algorithm: config.jwtAlgorithm }
        );
        res.setHeader('Authorization', `Bearer ${refreshedToken}`);
      } catch {
        // Fallback silently if header cannot be set
      }
    }

    // 3. Secondary Security: Access Code 1-Hour Application Lock Check
    const isAccessCodeEnabled = Boolean(user.accessCodeEnabled);
    const isAccessCodeUnlocked =
      session.accessCodeUnlockedUntil && new Date(session.accessCodeUnlockedUntil) > now;
    const isAccessCodeLocked = isAccessCodeEnabled && !isAccessCodeUnlocked;

    session.isAccessCodeLocked = isAccessCodeLocked;

    // Attach safe user and session to request
    const safeUser = { ...user };
    delete safeUser.password;
    delete safeUser.accessCodeHash;

    req.user = safeUser;
    req.session = session;

    // If application is locked by access code, allow only access code resolution & profile check routes
    if (isAccessCodeLocked) {
      const allowedPaths = [
        '/api/auth/me',
        '/api/auth/session-info',
        '/api/auth/verify-access-code',
        '/api/auth/logout',
        '/api/health',
      ];
      const isAllowed = allowedPaths.some(p => req.originalUrl?.startsWith(p) || req.path?.startsWith(p));
      if (!isAllowed) {
        return res.status(423).json({
          success: false,
          requiresAccessCode: true,
          accessCodeLocked: true,
          sessionId: session.sessionId,
          message: 'Access code verification required. Application is locked.',
        });
      }
    }

    next();
  } catch (error) {
    next(error);
  }
};

export const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'Admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied: Admin privileges required for this action.',
      errorCode: 'FORBIDDEN',
    });
  }
  next();
};
