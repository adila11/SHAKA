import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { config } from '../config/index.js';
import { dbStore } from '../data/dbStore.js';

// Helper: SHA-256 hash for storing refresh tokens securely
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// 1. Normal Login (Username & Password)
export const login = async (req, res, next) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required',
      });
    }

    const trimmedUser = username.trim();
    const user = await dbStore.users.findByUsername(trimmedUser);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid username or password',
      });
    }

    // Check bcrypt hash — no plaintext fallbacks
    const isMatch = await bcrypt.compare(password, user.password).catch(() => false);

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid username or password',
      });
    }

    // Create unique Session ID for this authenticated session
    const sessionId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.sessionInactivityMs); // Primary 24-hour sliding session

    // Generate 24-hour Access Token
    const token = jwt.sign(
      {
        id: user._id || user.username,
        username: user.username,
        role: user.role || 'Member',
        sessionId,
        type: 'access',
      },
      config.jwtSecret,
      { expiresIn: config.jwtAccessExpiresIn, algorithm: config.jwtAlgorithm }
    );

    // Generate 24-hour Refresh Token
    const refreshToken = jwt.sign(
      {
        id: user._id || user.username,
        username: user.username,
        role: user.role || 'Member',
        sessionId,
        type: 'refresh',
      },
      config.jwtRefreshSecret,
      { expiresIn: config.jwtRefreshExpiresIn, algorithm: config.jwtAlgorithm }
    );

    // Secondary Security: Access Code 1-Hour Lock determination
    const isAccessCodeEnabled = Boolean(user.accessCodeEnabled);
    // Upon fresh login with username/password, if access code security is enabled,
    // the user must enter their 4-digit access code to unlock the application.
    const isAccessCodeLocked = isAccessCodeEnabled;
    const authStatus = isAccessCodeLocked ? 'ACCESS_CODE_REQUIRED' : 'AUTHENTICATED';

    // Store session with hashed refresh token
    const refreshTokenHash = hashToken(refreshToken);
    const sessionData = {
      sessionId,
      refreshTokenHash,
      createdAt: now,
      lastActivityAt: now,
      expiresAt,
      revoked: false,
      deviceInfo: req.headers?.['user-agent'] || 'Web Browser',
      accessCodeUnlockedUntil: new Date(0),
    };

    await dbStore.sessions.addSession(user.username, sessionData);

    // Cleanup old expired/revoked sessions (fire-and-forget, non-blocking)
    dbStore.sessions.cleanupExpiredSessions(user.username).catch(() => {});

    // Set HttpOnly refresh token cookie
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: config.nodeEnv === 'production' ? 'none' : 'lax',
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });

    res.status(200).json({
      success: true,
      message: 'Login successful',
      token,
      sessionId,
      sessionExpiresAt: expiresAt,
      accessCodeEnabled: isAccessCodeEnabled,
      accessCodeLocked: isAccessCodeLocked,
      authStatus,
      user: {
        name: user.name || user.username,
        username: user.username,
        email: user.email || `${user.username}@shaka`,
        role: user.role || 'Member',
        profileImage: user.profileImage || user.avatar || 'profile1',
        avatar: user.profileImage || user.avatar || 'profile1',
        accessCodeEnabled: isAccessCodeEnabled,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 1b. Signup / Registration
export const signup = async (req, res, next) => {
  try {
    const { name, username, email, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required',
      });
    }

    const trimmedUser = String(username).trim().toLowerCase();
    if (trimmedUser.length < 3 || trimmedUser.length > 30) {
      return res.status(400).json({
        success: false,
        message: 'Username must be between 3 and 30 characters long',
      });
    }

    if (!/^[a-z0-9_]+$/.test(trimmedUser)) {
      return res.status(400).json({
        success: false,
        message: 'Username may only contain lowercase letters, numbers, and underscores',
      });
    }

    const trimmedEmail = email ? String(email).trim().toLowerCase() : '';
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+$/.test(trimmedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address format',
      });
    }

    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long',
      });
    }

    // Check if username already exists
    const existingUser = await dbStore.users.findByUsername(trimmedUser);
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this username already exists',
        errorCode: 'DUPLICATE_RESOURCE',
      });
    }

    // Check if email already exists
    if (trimmedEmail) {
      const existingEmail = await dbStore.users.findByEmail(trimmedEmail);
      if (existingEmail) {
        return res.status(409).json({
          success: false,
          message: 'An account with this email address already exists',
          errorCode: 'DUPLICATE_RESOURCE',
        });
      }
    }

    // Hash password securely with bcrypt
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const trimmedName = name ? String(name).trim() : trimmedUser;

    const newUser = await dbStore.users.createUser({
      name: trimmedName,
      username: trimmedUser,
      email: trimmedEmail || `${trimmedUser}@shaka`,
      password: hashedPassword,
      role: 'Member',
      avatar: 'profile1',
      profileImage: 'profile1',
      accessCodeEnabled: false,
    });

    // Create session and tokens for instant login upon signup
    const sessionId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24-hour sliding session

    const token = jwt.sign(
      {
        id: newUser._id || newUser.username,
        username: newUser.username,
        role: newUser.role || 'Member',
        sessionId,
        type: 'access',
      },
      config.jwtSecret,
      { expiresIn: '24h', algorithm: config.jwtAlgorithm }
    );

    const refreshToken = jwt.sign(
      {
        id: newUser._id || newUser.username,
        username: newUser.username,
        role: newUser.role || 'Member',
        sessionId,
        type: 'refresh',
      },
      config.jwtRefreshSecret,
      { expiresIn: '24h', algorithm: config.jwtAlgorithm }
    );

    const refreshTokenHash = hashToken(refreshToken);
    const sessionData = {
      sessionId,
      refreshTokenHash,
      createdAt: now,
      lastActivityAt: now,
      expiresAt,
      revoked: false,
      deviceInfo: req.headers?.['user-agent'] || 'Web Browser',
      accessCodeUnlockedUntil: new Date(0),
    };

    await dbStore.sessions.addSession(newUser.username, sessionData);

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: config.nodeEnv === 'production' ? 'none' : 'lax',
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });

    return res.status(201).json({
      success: true,
      message: 'Account created successfully',
      token,
      sessionId,
      sessionExpiresAt: expiresAt,
      accessCodeEnabled: false,
      accessCodeLocked: false,
      authStatus: 'AUTHENTICATED',
      user: {
        name: newUser.name || newUser.username,
        username: newUser.username,
        email: newUser.email,
        role: newUser.role || 'Member',
        profileImage: newUser.profileImage || 'profile1',
        avatar: newUser.avatar || 'profile1',
        accessCodeEnabled: false,
        createdAt: newUser.createdAt,
        updatedAt: newUser.updatedAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 2. Token Refresh
export const refresh = async (req, res, next) => {
  try {
    const rawRefresh = req.body?.refreshToken || req.cookies?.refreshToken;
    const sessionId = req.body?.sessionId || req.headers['x-session-id'];

    if (!rawRefresh || !sessionId) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token and session ID are required',
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(rawRefresh, config.jwtRefreshSecret, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh token. Please log in again.',
        sessionExpired: true,
      });
    }

    const user = await dbStore.users.findByUsername(decoded.username);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User not found. Please log in again.',
      });
    }

    const session = await dbStore.sessions.findBySessionId(decoded.sessionId);
    if (!session || session.username.toLowerCase() !== user.username.toLowerCase()) {
      return res.status(401).json({
        success: false,
        message: 'Session not found. Please log in again.',
      });
    }

    // Verify 24-hour inactivity window
    if (new Date(session.expiresAt) <= new Date()) {
      await dbStore.sessions.revokeSession(user.username, session.sessionId);
      return res.status(401).json({
        success: false,
        message: 'Session expired due to 24 hours of inactivity. Please log in again.',
        sessionExpired: true,
      });
    }

    if (session.revoked) {
      return res.status(401).json({
        success: false,
        message: 'Session has been revoked. Please log in again.',
        sessionRevoked: true,
      });
    }

    // Verify refresh token hash
    const providedHash = hashToken(rawRefresh);
    if (session.refreshTokenHash !== providedHash) {
      await dbStore.sessions.revokeSession(user.username, session.sessionId);
      return res.status(401).json({
        success: false,
        message: 'Refresh token invalid or reuse detected. Session revoked.',
        sessionRevoked: true,
      });
    }

    // Check 1-hour access code lock status
    const now = new Date();
    const isAccessCodeUnlocked =
      session.accessCodeUnlockedUntil && new Date(session.accessCodeUnlockedUntil) > now;
    const isAccessCodeLocked = Boolean(user.accessCodeEnabled) && !isAccessCodeUnlocked;

    if (isAccessCodeLocked) {
      return res.status(200).json({
        success: false,
        requiresAccessCode: true,
        accessCodeLocked: true,
        authStatus: 'ACCESS_CODE_REQUIRED',
        sessionId: session.sessionId,
        message: 'Access code verification required. Application is locked.',
      });
    }

    // Rotate refresh token and slide 24-hour session
    const newAccessToken = jwt.sign(
      {
        id: user._id || user.username,
        username: user.username,
        sessionId: session.sessionId,
        type: 'access',
      },
      config.jwtSecret,
      { expiresIn: '24h', algorithm: config.jwtAlgorithm || 'HS256' }
    );

    const newRefreshToken = jwt.sign(
      {
        id: user._id || user.username,
        username: user.username,
        sessionId: session.sessionId,
        type: 'refresh',
      },
      config.jwtRefreshSecret,
      { expiresIn: '24h', algorithm: config.jwtAlgorithm || 'HS256' }
    );

    const newHash = hashToken(newRefreshToken);
    await dbStore.sessions.updateSession(user.username, session.sessionId, {
      refreshTokenHash: newHash,
    });

    const { expiresAt } = await dbStore.sessions.touchSessionActivity(
      user.username,
      session.sessionId
    );

    res.cookie('refreshToken', newRefreshToken, {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: config.nodeEnv === 'production' ? 'none' : 'lax',
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });

    res.status(200).json({
      success: true,
      token: newAccessToken,
      refreshToken: newRefreshToken,
      sessionId: session.sessionId,
      sessionExpiresAt: expiresAt,
      accessCodeLocked: false,
      authStatus: 'AUTHENTICATED',
    });
  } catch (error) {
    next(error);
  }
};

// 3. Access Code Reauthentication Within an Active Session (1-Hour Unlock)
export const verifyAccessCode = async (req, res, next) => {
  try {
    const { accessCode } = req.body;
    let sessionId = req.body?.sessionId || req.headers['x-session-id'];

    if (!sessionId && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      try {
        const decoded = jwt.decode(req.headers.authorization.split(' ')[1]);
        if (decoded?.sessionId) sessionId = decoded.sessionId;
      } catch {}
    }

    if (!accessCode || !sessionId) {
      return res.status(400).json({
        success: false,
        message: 'Access code and session ID are required',
      });
    }

    // Lookup session directly from sessions collection, then load user
    const session = await dbStore.sessions.findBySessionId(sessionId);
    if (!session) {
      return res.status(401).json({
        success: false,
        message: 'No valid authenticated session found. Please log in with password.',
        sessionNotFound: true,
      });
    }

    const user = await dbStore.users.findByUsername(session.username);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'No valid authenticated session found. Please log in with password.',
        sessionNotFound: true,
      });
    }

    // Primary 24-hour session validation: Must not be expired
    if (new Date(session.expiresAt) <= new Date()) {
      await dbStore.sessions.revokeSession(user.username, sessionId);
      return res.status(401).json({
        success: false,
        message: 'Primary session expired due to 24 hours of inactivity. Access code cannot restore expired sessions. Please log in with username and password.',
        sessionExpired: true,
      });
    }

    if (session.revoked) {
      return res.status(401).json({
        success: false,
        message: 'Session has been revoked. Please log in with password.',
        sessionRevoked: true,
      });
    }

    // Check if access code is configured for this account
    if (!user.accessCodeEnabled || !user.accessCodeHash) {
      return res.status(400).json({
        success: false,
        message: 'Access code is not enabled for this account.',
      });
    }

    // Rate Limiting & Lockout Check (Max 5 attempts, 15m lockout)
    if (user.accessCodeLockoutUntil && new Date(user.accessCodeLockoutUntil) > new Date()) {
      const remainingMins = Math.ceil(
        (new Date(user.accessCodeLockoutUntil).getTime() - Date.now()) / 60000
      );
      return res.status(423).json({
        success: false,
        message: `Account temporarily locked out due to multiple failed access code attempts. Please try again in ${remainingMins} minute(s) or log in with your password.`,
        lockedOut: true,
        remainingMinutes: remainingMins,
      });
    }

    const trimmedCode = String(accessCode || '').trim();
    if (!/^\d{4}$/.test(trimmedCode)) {
      return res.status(400).json({
        success: false,
        message: 'Access code must be a 4-digit number.',
      });
    }

    // Compare access code using bcrypt
    const isMatch = await bcrypt.compare(trimmedCode, user.accessCodeHash);

    if (!isMatch) {
      const { attempts, lockoutUntil } = await dbStore.users.recordFailedAccessCodeAttempt(user.username);
      if (attempts >= 5) {
        return res.status(423).json({
          success: false,
          message: 'Maximum failed access code attempts reached. Account temporarily locked out for 15 minutes.',
          lockedOut: true,
        });
      }

      const remaining = 5 - attempts;
      return res.status(401).json({
        success: false,
        message: `Invalid access code. ${remaining} attempt(s) remaining before temporary lockout.`,
        remainingAttempts: remaining,
      });
    }

    // On Success: Reset lockout attempts
    await dbStore.users.resetFailedAccessCodeAttempts(user.username);

    // CRITICAL: Unlock application for 1 hour.
    // The access code must NOT extend or refresh the primary 24-hour authentication session!
    const accessCodeUnlockedUntil = new Date(Date.now() + 60 * 60 * 1000); // Exactly 1 hour
    await dbStore.sessions.setSessionAccessCodeUnlock(user.username, sessionId, accessCodeUnlockedUntil);

    // Generate a fresh 24h access token for subsequent API calls
    const newAccessToken = jwt.sign(
      {
        id: user._id || user.username,
        username: user.username,
        role: user.role || 'Member',
        sessionId,
        type: 'access',
      },
      config.jwtSecret,
      { expiresIn: '24h', algorithm: config.jwtAlgorithm || 'HS256' }
    );

    res.status(200).json({
      success: true,
      message: 'Access code verified successfully. Application unlocked for 1 hour.',
      token: newAccessToken,
      sessionId,
      sessionExpiresAt: session.expiresAt, // Unchanged 24-hour expiration
      accessCodeUnlockedUntil,
      accessCodeLocked: false,
      authStatus: 'AUTHENTICATED',
      user: {
        username: user.username,
        accessCodeEnabled: true,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 4. Enable Access Code (Protected)
export const enableAccessCode = async (req, res, next) => {
  try {
    const { accessCode } = req.body;
    const trimmed = String(accessCode || '').trim();

    if (!/^\d{4}$/.test(trimmed)) {
      return res.status(400).json({
        success: false,
        message: 'Access code must be a 4-digit number.',
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedCode = await bcrypt.hash(trimmed, salt);

    await dbStore.users.updateAccessCode(req.user.username, {
      accessCodeEnabled: true,
      accessCodeHash: hashedCode,
    });

    const unlockUntil = new Date(Date.now() + 60 * 60 * 1000);
    const sessionId = req.session?.sessionId;
    if (sessionId) {
      await dbStore.sessions.setSessionAccessCodeUnlock(req.user.username, sessionId, unlockUntil);
    }

    res.status(200).json({
      success: true,
      message: 'Access code security successfully enabled for your account.',
      accessCodeEnabled: true,
      accessCodeLocked: false,
      accessCodeUnlockedUntil: unlockUntil,
      authStatus: 'AUTHENTICATED',
    });
  } catch (error) {
    next(error);
  }
};

// 5. Change Access Code (Protected)
export const changeAccessCode = async (req, res, next) => {
  try {
    const { currentAccessCode, newAccessCode } = req.body;
    const trimmedCurrent = String(currentAccessCode || '').trim();
    const trimmedNew = String(newAccessCode || '').trim();

    if (!trimmedCurrent || !trimmedNew) {
      return res.status(400).json({
        success: false,
        message: 'Current access code and new access code are required.',
      });
    }

    if (!/^\d{4}$/.test(trimmedCurrent) || !/^\d{4}$/.test(trimmedNew)) {
      return res.status(400).json({
        success: false,
        message: 'Access code must be a 4-digit number.',
      });
    }

    const user = await dbStore.users.findByUsername(req.user.username);
    if (!user || !user.accessCodeHash) {
      return res.status(400).json({
        success: false,
        message: 'Access code is not currently enabled. Please enable it first.',
      });
    }

    const isMatch = await bcrypt.compare(trimmedCurrent, user.accessCodeHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Current access code is incorrect.',
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedCode = await bcrypt.hash(trimmedNew, salt);

    await dbStore.users.updateAccessCode(req.user.username, {
      accessCodeEnabled: true,
      accessCodeHash: hashedCode,
    });

    const unlockUntil = new Date(Date.now() + 60 * 60 * 1000);
    const sessionId = req.session?.sessionId;
    if (sessionId) {
      await dbStore.sessions.setSessionAccessCodeUnlock(req.user.username, sessionId, unlockUntil);
    }

    res.status(200).json({
      success: true,
      message: 'Access code successfully updated.',
      accessCodeEnabled: true,
      accessCodeLocked: false,
      accessCodeUnlockedUntil: unlockUntil,
      authStatus: 'AUTHENTICATED',
    });
  } catch (error) {
    next(error);
  }
};

// 6. Disable Access Code (Protected)
export const disableAccessCode = async (req, res, next) => {
  try {
    const { accessCode, password } = req.body;
    const user = await dbStore.users.findByUsername(req.user.username);

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    let isAuthorized = false;

    // Verify using access code if provided
    if (accessCode && user.accessCodeHash) {
      isAuthorized = await bcrypt.compare(String(accessCode).trim(), user.accessCodeHash);
    }

    // Fallback: verify using account password if provided
    if (!isAuthorized && password) {
      isAuthorized = await bcrypt.compare(password, user.password).catch(() => false);
    }

    if (!isAuthorized) {
      return res.status(401).json({
        success: false,
        message: 'Verification failed. Provide your current access code or account password to disable.',
      });
    }

    await dbStore.users.updateAccessCode(req.user.username, {
      accessCodeEnabled: false,
      accessCodeHash: null,
    });

    const sessionId = req.session?.sessionId;
    if (sessionId) {
      await dbStore.sessions.setSessionAccessCodeUnlock(req.user.username, sessionId, new Date(0));
    }

    res.status(200).json({
      success: true,
      message: 'Access code security successfully disabled.',
      accessCodeEnabled: false,
      accessCodeLocked: false,
      authStatus: 'AUTHENTICATED',
    });
  } catch (error) {
    next(error);
  }
};

// 7. Reset Access Code (Protected - requires password verification)
export const resetAccessCode = async (req, res, next) => {
  try {
    const { password, newAccessCode } = req.body;

    if (!password || !newAccessCode) {
      return res.status(400).json({
        success: false,
        message: 'Account password and new access code are required to reset.',
      });
    }

    const trimmedNew = String(newAccessCode || '').trim();
    if (!/^\d{4}$/.test(trimmedNew)) {
      return res.status(400).json({
        success: false,
        message: 'New access code must be a 4-digit number.',
      });
    }

    const user = await dbStore.users.findByUsername(req.user.username);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const isPasswordMatch = await bcrypt.compare(password, user.password).catch(() => false);

    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid account password. Could not reset access code.',
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedCode = await bcrypt.hash(String(newAccessCode).trim(), salt);

    await dbStore.users.updateAccessCode(req.user.username, {
      accessCodeEnabled: true,
      accessCodeHash: hashedCode,
    });

    const unlockUntil = new Date(Date.now() + 60 * 60 * 1000);
    const sessionId = req.session?.sessionId;
    if (sessionId) {
      await dbStore.sessions.setSessionAccessCodeUnlock(req.user.username, sessionId, unlockUntil);
    }

    res.status(200).json({
      success: true,
      message: 'Access code has been reset and enabled successfully.',
      accessCodeEnabled: true,
      accessCodeLocked: false,
      accessCodeUnlockedUntil: unlockUntil,
      authStatus: 'AUTHENTICATED',
    });
  } catch (error) {
    next(error);
  }
};

// 8. Session Information (Protected)
export const getSessionInfo = async (req, res, next) => {
  try {
    const session = req.session;
    if (!session) {
      return res.status(404).json({ success: false, message: 'Active session not found' });
    }

    const now = new Date();
    const remainingMs = Math.max(0, new Date(session.expiresAt).getTime() - now.getTime());
    const remainingHours = Number((remainingMs / (1000 * 60 * 60)).toFixed(1));

    const isAccessCodeEnabled = Boolean(req.user.accessCodeEnabled);
    const accessCodeUnlockedUntil = session.accessCodeUnlockedUntil ? new Date(session.accessCodeUnlockedUntil) : null;
    const isAccessCodeUnlocked = accessCodeUnlockedUntil && accessCodeUnlockedUntil > now;
    const isAccessCodeLocked = isAccessCodeEnabled && !isAccessCodeUnlocked;
    const accessCodeRemainingMs = isAccessCodeUnlocked ? Math.max(0, accessCodeUnlockedUntil.getTime() - now.getTime()) : 0;

    res.status(200).json({
      success: true,
      data: {
        sessionId: session.sessionId,
        createdAt: session.createdAt,
        lastActivityAt: session.lastActivityAt,
        expiresAt: session.expiresAt,
        remainingMs,
        remainingHours,
        accessCodeEnabled: isAccessCodeEnabled,
        accessCodeLocked: isAccessCodeLocked,
        accessCodeUnlockedUntil: isAccessCodeUnlocked ? accessCodeUnlockedUntil : null,
        accessCodeRemainingMs,
        authStatus: isAccessCodeLocked ? 'ACCESS_CODE_REQUIRED' : 'AUTHENTICATED',
        username: req.user.username,
        deviceInfo: session.deviceInfo,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 9. Logout and Revoke Current Session
export const logout = async (req, res, next) => {
  try {
    const sessionId = req.session?.sessionId || req.body?.sessionId || req.headers['x-session-id'];
    const username = req.user?.username || req.body?.username;

    if (username && sessionId) {
      await dbStore.sessions.revokeSession(username, sessionId);
    }

    res.clearCookie('refreshToken', {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: config.nodeEnv === 'production' ? 'none' : 'lax',
      path: '/',
    });

    res.status(200).json({
      success: true,
      message: 'Logged out successfully. Session revoked.',
    });
  } catch (error) {
    next(error);
  }
};

// 10. Get Profile / Current User
export const getMe = async (req, res, next) => {
  try {
    const username = req.user?.username;
    if (!username) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please log in.',
        errorCode: 'UNAUTHORIZED',
      });
    }

    const user = req.user || (await dbStore.users.findByUsername(username));

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Authenticated user account not found or has been deactivated.',
        errorCode: 'UNAUTHORIZED',
      });
    }

    const session = req.session;
    const now = new Date();
    const isAccessCodeEnabled = Boolean(user.accessCodeEnabled);
    const isAccessCodeUnlocked = session?.accessCodeUnlockedUntil && new Date(session.accessCodeUnlockedUntil) > now;
    const isAccessCodeLocked = isAccessCodeEnabled && !isAccessCodeUnlocked;
    const authStatus = isAccessCodeLocked ? 'ACCESS_CODE_REQUIRED' : 'AUTHENTICATED';

    res.status(200).json({
      success: true,
      authStatus,
      accessCodeLocked: isAccessCodeLocked,
      accessCodeUnlockedUntil: isAccessCodeUnlocked ? session?.accessCodeUnlockedUntil : null,
      sessionExpiresAt: session?.expiresAt || null,
      sessionId: session?.sessionId || null,
      user: {
        name: user.name || user.username,
        username: user.username,
        email: user.email || `${user.username}@shaka`,
        role: user.role || 'Member',
        profileImage: user.profileImage || user.avatar || 'profile1',
        avatar: user.profileImage || user.avatar || 'profile1',
        accessCodeEnabled: isAccessCodeEnabled,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const forgotPassword = (req, res) => {
  const { email, username } = req.body;
  const target = username || email || 'user';
  res.status(200).json({
    success: true,
    message: `Password reset verification initiated for ${target}`,
  });
};

export const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, oldPassword, newPassword } = req.body;
    const providedOldPassword = currentPassword || oldPassword;

    if (!providedOldPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password is required.',
      });
    }

    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters long.',
      });
    }

    if (!/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return res.status(400).json({
        success: false,
        message: 'New password must include at least one uppercase letter and one number.',
      });
    }

    const username = req.user?.username;
    if (!username) {
      return res.status(401).json({
        success: false,
        message: 'Unauthenticated user.',
      });
    }

    const user = await dbStore.users.findByUsername(username);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User account not found.',
      });
    }

    let isMatch = false;
    if (user.password) {
      isMatch = await bcrypt.compare(providedOldPassword, user.password).catch(() => false);
    }

    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Incorrect current password.',
      });
    }

    if (providedOldPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password cannot be identical to the current password.',
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(newPassword, salt);

    await dbStore.users.updatePassword(username, hashed);

    res.status(200).json({
      success: true,
      message: 'Password successfully updated.',
    });
  } catch (error) {
    next(error);
  }
};

// 11. Update Profile (Name, Username & Profile Picture)
export const updateProfile = async (req, res, next) => {
  try {
    const { name, username: newUsername, profileImage, avatar } = req.body;
    const currentUsername = req.user.username;

    const selectedImage = profileImage !== undefined ? profileImage : avatar;

    if (name === undefined && !newUsername && selectedImage === undefined) {
      return res.status(400).json({
        success: false,
        message: 'No profile updates provided',
      });
    }

    // Strictly validate predefined profile picture identifier: only "profile1" or "profile2"
    if (selectedImage !== undefined) {
      if (selectedImage !== 'profile1' && selectedImage !== 'profile2') {
        return res.status(400).json({
          success: false,
          message: 'Invalid profile picture. Only "profile1" and "profile2" are allowed.',
        });
      }
    }

    const trimmedUsername = newUsername ? String(newUsername).trim() : currentUsername;
    if (newUsername && trimmedUsername.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Username must be at least 3 characters long',
      });
    }

    // Check if new username is already taken by another user
    if (trimmedUsername.toLowerCase() !== currentUsername.toLowerCase()) {
      const existing = await dbStore.users.findByUsername(trimmedUsername);
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'Username is already taken by another account',
          errorCode: 'DUPLICATE_RESOURCE',
        });
      }
    }

    const trimmedName = name !== undefined ? String(name).trim() : undefined;

    const updatedUser = await dbStore.users.updateProfile(currentUsername, {
      name: trimmedName,
      newUsername: newUsername ? trimmedUsername : undefined,
      profileImage: selectedImage,
      avatar: selectedImage,
    });

    // Re-issue JWT token if username changed
    let token = undefined;
    if (trimmedUsername.toLowerCase() !== currentUsername.toLowerCase()) {
      token = jwt.sign(
        {
          id: req.user.id || trimmedUsername,
          username: trimmedUsername,
          sessionId: req.session?.sessionId,
          type: 'access',
        },
        config.jwtSecret,
        { expiresIn: '15m', algorithm: config.jwtAlgorithm || 'HS256' }
      );
    }

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      token,
      user: {
        name: updatedUser.name || updatedUser.username,
        username: updatedUser.username,
        profileImage: updatedUser.profileImage || updatedUser.avatar || 'profile1',
        avatar: updatedUser.profileImage || updatedUser.avatar || 'profile1',
        accessCodeEnabled: Boolean(updatedUser.accessCodeEnabled),
        createdAt: updatedUser.createdAt,
        updatedAt: updatedUser.updatedAt,
      },
    });
  } catch (error) {
    next(error);
  }
};
