import { createContext, useContext, useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { api, setAuthEventHandlers } from '../services/api';
import { DEFAULT_AVAILABLE_CATEGORIES } from '../data/financeData';
import { pathToScreen, screenToPath, LOCATION_CHANGE_EVENT } from '../router/routerUtils';
import { useToast } from './ToastContext';
import { parseApiError } from '../utils/errorHandler';
import {
  sortTransactionsNewestFirst,
  isTransactionToday,
  deduplicateTransactions,
  getTxCalendarTimestamp,
} from '../utils/transactionUtils';

const FinanceContext = createContext();

export function FinanceProvider({ children }) {
  // Authentication status states: 'INITIALIZING' | 'AUTHENTICATED' | 'ACCESS_CODE_REQUIRED' | 'UNAUTHENTICATED' | 'SERVER_UNAVAILABLE'
  const [authStatus, setAuthStatus] = useState(() => {
    if (typeof localStorage !== 'undefined' && !localStorage.getItem('shaka_token') && !localStorage.getItem('shaka_session_id')) {
      return 'UNAUTHENTICATED';
    }
    return 'INITIALIZING';
  });
  const [currentUser, setCurrentUser] = useState(null);

  // HTML5 History API Browser Routing state & synchronization
  const [currentScreen, setCurrentScreenState] = useState(() => {
    if (typeof window !== 'undefined') {
      // Migrate legacy hash if a user visits e.g. /#profile
      if (window.location.hash && window.location.hash.length > 1) {
        const hashPath = window.location.hash.replace(/^#\/?/, '/');
        window.history.replaceState(null, '', hashPath);
        return pathToScreen(hashPath);
      }
      return pathToScreen(window.location.pathname);
    }
    return 'dashboard';
  });

  const setCurrentScreen = useCallback((screenOrPath, options = {}) => {
    const screen = pathToScreen(screenOrPath);
    setCurrentScreenState(screen);

    if (typeof window !== 'undefined') {
      const targetPath = screenToPath(screenOrPath);
      const currentPath = window.location.pathname;

      if (currentPath !== targetPath && !(currentPath === '/' && targetPath === '/dashboard')) {
        if (options.replace) {
          window.history.replaceState(null, '', targetPath);
        } else {
          window.history.pushState(null, '', targetPath);
        }
      }
    }
  }, []);

  // Synchronize state with browser Back/Forward (popstate) and programmatic navigation
  useEffect(() => {
    const onLocationChange = () => {
      const screen = pathToScreen(window.location.pathname);
      setCurrentScreenState(screen);
    };

    window.addEventListener('popstate', onLocationChange);
    window.addEventListener(LOCATION_CHANGE_EVENT, onLocationChange);
    return () => {
      window.removeEventListener('popstate', onLocationChange);
      window.removeEventListener(LOCATION_CHANGE_EVENT, onLocationChange);
    };
  }, []);

  const [viewMode, setViewMode] = useState('page'); // 'page' | 'all' | 'single'
  const [isAddExpenseModalOpen, setIsAddExpenseModalOpen] = useState(false);

  // Derived authenticated state
  const isLoggedIn = (authStatus === 'AUTHENTICATED' || authStatus === 'ACCESS_CODE_REQUIRED') && currentUser !== null;

  // Access Code Security & Session Management state
  const [sessionInfo, setSessionInfo] = useState(null);
  const [isAccessCodeEnabled, setIsAccessCodeEnabled] = useState(false);
  const [isAccessCodeModalOpen, setIsAccessCodeModalOpen] = useState(false);
  const [sessionExpiryNotice, setSessionExpiryNotice] = useState(null);

  const [transactions, setTransactions] = useState([]);
  const [budgetCategories, setBudgetCategories] = useState([]);
  const [availableCategories, setAvailableCategories] = useState(DEFAULT_AVAILABLE_CATEGORIES);
  const [monthlyLimitState, setMonthlyLimitState] = useState(0);

  const [householdMembers, setHouseholdMembers] = useState([]);
  const [householdBalances, setHouseholdBalances] = useState(null);

  // Admin Two-Admin Password Reset Approval System State
  const [pendingAdminRequests, setPendingAdminRequests] = useState([]);
  const [adminRequestsHistory, setAdminRequestsHistory] = useState([]);
  const [isReviewResetModalOpen, setIsReviewResetModalOpen] = useState(false);
  const [selectedResetRequest, setSelectedResetRequest] = useState(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isBackendConnected, setIsBackendConnected] = useState(null);
  const [error, setError] = useState(null);
  const [pendingActionIds, setPendingActionIds] = useState(() => new Set());
  const toast = useToast();

  const isActionPending = useCallback((key) => {
    return pendingActionIds.has(key);
  }, [pendingActionIds]);

  const isFetchingRef = useRef(false);
  const isHealthCheckingRef = useRef(false);

  // Fetch Session Information from Backend
  const fetchSessionInfo = useCallback(async () => {
    try {
      const res = await api.auth.getSessionInfo();
      if (res.success && res.data) {
        setSessionInfo(res.data);
        setIsAccessCodeEnabled(Boolean(res.data.accessCodeEnabled));
      }
    } catch {
      // Session info unavailable or not logged in
    }
  }, []);

  // Thoroughly purge all stored tokens, credentials, and session state from browser storage
  const clearLocalAuthData = useCallback(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('shaka_token');
      localStorage.removeItem('shaka_refresh_token');
      localStorage.removeItem('shaka_session_id');
      localStorage.removeItem('shaka_session_expires_at');
      // Clean up all other shaka session keys except the theme preference
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith('shaka_') && key !== 'shaka_theme') {
          localStorage.removeItem(key);
        }
      }
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }
    if (typeof document !== 'undefined') {
      document.cookie = 'refreshToken=; Max-Age=0; path=/; SameSite=Lax';
    }
    setSessionInfo(null);
  }, []);

  // Listen for Token Expiration & Session Inactivity Expiration
  useEffect(() => {
    setAuthEventHandlers({
      onRequiresAccessCode: () => {
        setIsAccessCodeModalOpen(true);
      },
      onSessionExpired: (msg) => {
        clearLocalAuthData();
        setCurrentUser(null);
        setSessionInfo(null);
        setTransactions([]);
        setBudgetCategories([]);
        setHouseholdMembers([]);
        setHouseholdBalances(null);
        setAuthStatus('UNAUTHENTICATED');
        setSessionExpiryNotice(msg || 'Session expired. Please log in again.');
        setCurrentScreen('login');
      },
    });
  }, [setCurrentScreen, clearLocalAuthData]);

  // Optimized data fetch with in-flight request deduplication & background preservation
  const refreshData = useCallback(async (options = {}) => {
    if (isFetchingRef.current) return;
    const token = localStorage.getItem('shaka_token');
    if (!token) return;

    isFetchingRef.current = true;
    const showSkeleton = options.showLoading ?? false;
    const isFullSync = options.full ?? false;
    if (showSkeleton) {
      setIsLoading(true);
    } else {
      setIsRefreshing(true);
    }
    setError(null);

    try {
      const coreRequests = [
        api.transactions.getAll(),
        api.budget.getCategories(),
        api.budget.getMonthlyLimit(),
      ];
      if (isFullSync) {
        coreRequests.push(
          api.budget.getAvailableCategories(),
          api.household.getMembers(),
          api.household.getBalances()
        );
      }

      const results = await Promise.allSettled(coreRequests);
      const [txRes, catRes, limitRes, availRes, membersRes, balancesRes] = results;

      const anySuccess = results.some(
        r => r.status === 'fulfilled' && r.value?.success
      );

      if (anySuccess) {
        setIsBackendConnected(true);
      }

      if (txRes?.status === 'fulfilled' && txRes.value?.success) {
        setTransactions(sortTransactionsNewestFirst(deduplicateTransactions(txRes.value.data || [])));
      }

      if (catRes?.status === 'fulfilled' && catRes.value?.success) {
        setBudgetCategories(catRes.value.data || []);
      }

      if (limitRes?.status === 'fulfilled' && limitRes.value?.success) {
        setMonthlyLimitState(limitRes.value.monthlyLimit || 0);
      }

      if (availRes?.status === 'fulfilled' && availRes.value?.success) {
        setAvailableCategories(availRes.value.data || []);
      } else if (catRes?.status === 'fulfilled' && catRes.value?.success) {
        setAvailableCategories(
          (catRes.value.data || []).map(c => ({
            name: c.name || c.category,
            color: c.color || '#c9b27c',
            icon: 'Tag',
          }))
        );
      }

      if (membersRes?.status === 'fulfilled' && membersRes.value?.success && membersRes.value.data?.length) {
        setHouseholdMembers(membersRes.value.data);
      }

      if (balancesRes?.status === 'fulfilled' && balancesRes.value?.success) {
        setHouseholdBalances(balancesRes.value.data || null);
      }
    } catch {
      setIsBackendConnected(false);
    } finally {
      isFetchingRef.current = false;
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Secure Backend Authentication Initialization
  const initializeAuth = useCallback(async () => {
    const storedToken = typeof localStorage !== 'undefined' ? localStorage.getItem('shaka_token') : null;
    const storedSessionId = typeof localStorage !== 'undefined' ? localStorage.getItem('shaka_session_id') : null;

    if (!storedToken && !storedSessionId) {
      setAuthStatus('UNAUTHENTICATED');
      setCurrentUser(null);
      setTransactions([]);
      setBudgetCategories([]);
      setHouseholdMembers([]);
      setHouseholdBalances(null);
      setSessionInfo(null);
      setIsLoading(false);
      return;
    }

    try {
      const res = await api.auth.getMe();
      if (res && res.success && res.user) {
        setCurrentUser(res.user);
        const accessCodeEnabled = Boolean(res.user.accessCodeEnabled);
        setIsAccessCodeEnabled(accessCodeEnabled);
        setIsBackendConnected(true);

        if (res.sessionExpiresAt) {
          localStorage.setItem('shaka_session_expires_at', res.sessionExpiresAt);
        }
        if (res.accessCodeUnlockedUntil) {
          localStorage.setItem('shaka_access_code_unlocked_until', res.accessCodeUnlockedUntil);
        }

        // Secondary Security Gate: Check if 1-Hour Access Code verification is required
        if (res.authStatus === 'ACCESS_CODE_REQUIRED' || res.accessCodeLocked) {
          setAuthStatus('ACCESS_CODE_REQUIRED');
          setIsAccessCodeModalOpen(true);
        } else {
          setAuthStatus('AUTHENTICATED');
          setIsAccessCodeModalOpen(false);
          // Load data in background without blocking screen transition
          refreshData({ showLoading: false, full: true });
          fetchSessionInfo();
        }
      } else {
        clearLocalAuthData();
        setCurrentUser(null);
        setAuthStatus('UNAUTHENTICATED');
      }
    } catch (err) {
      if (err.status === 423 || err.requiresAccessCode || err.accessCodeLocked) {
        setIsBackendConnected(true);
        setAuthStatus('ACCESS_CODE_REQUIRED');
        setIsAccessCodeModalOpen(true);
      } else if (err.status === 401 || err.errorCode === 'UNAUTHORIZED') {
        clearLocalAuthData();
        setCurrentUser(null);
        setAuthStatus('UNAUTHENTICATED');
      } else {
        // Backend server is unreachable or offline
        setIsBackendConnected(false);
        setAuthStatus('SERVER_UNAVAILABLE');
        setError(err.message || 'Cannot connect to SHAKA secure backend server.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [refreshData, fetchSessionInfo, clearLocalAuthData]);

  // Initial session verification on mount (deduplicated: delegates strictly to initializeAuth)
  useEffect(() => {
    initializeAuth();
  }, [initializeAuth]);

  // Independent 1-Hour Access Code Lock Timer & 24-Hour Primary Session Timer
  useEffect(() => {
    if (authStatus !== 'AUTHENTICATED' || !currentUser) return;

    let lockTimeoutId = null;
    let sessionTimeoutId = null;

    // 1. Check 1-Hour Access Code Expiration
    if (isAccessCodeEnabled) {
      const storedUnlockUntil =
        (sessionInfo?.accessCodeUnlockedUntil ? new Date(sessionInfo.accessCodeUnlockedUntil).getTime() : null) ||
        (localStorage.getItem('shaka_access_code_unlocked_until') ? new Date(localStorage.getItem('shaka_access_code_unlocked_until')).getTime() : null);

      if (storedUnlockUntil) {
        const lockRemainingMs = storedUnlockUntil - Date.now();
        if (lockRemainingMs <= 0) {
          setAuthStatus('ACCESS_CODE_REQUIRED');
          setIsAccessCodeModalOpen(true);
        } else {
          lockTimeoutId = setTimeout(() => {
            setAuthStatus('ACCESS_CODE_REQUIRED');
            setIsAccessCodeModalOpen(true);
          }, lockRemainingMs);
        }
      }
    }

    // 2. Check 24-Hour Primary Session Expiration
    const storedSessionExpiry =
      (sessionInfo?.expiresAt ? new Date(sessionInfo.expiresAt).getTime() : null) ||
      (localStorage.getItem('shaka_session_expires_at') ? new Date(localStorage.getItem('shaka_session_expires_at')).getTime() : null);

    if (storedSessionExpiry) {
      const sessionRemainingMs = storedSessionExpiry - Date.now();
      if (sessionRemainingMs <= 0) {
        clearLocalAuthData();
        setCurrentUser(null);
        setAuthStatus('UNAUTHENTICATED');
        setSessionExpiryNotice('Session expired due to 24 hours of inactivity. Please log in again.');
        setCurrentScreen('login');
      } else {
        sessionTimeoutId = setTimeout(() => {
          clearLocalAuthData();
          setCurrentUser(null);
          setAuthStatus('UNAUTHENTICATED');
          setSessionExpiryNotice('Session expired due to 24 hours of inactivity. Please log in again.');
          setCurrentScreen('login');
        }, sessionRemainingMs);
      }
    }

    return () => {
      if (lockTimeoutId) clearTimeout(lockTimeoutId);
      if (sessionTimeoutId) clearTimeout(sessionTimeoutId);
    };
  }, [authStatus, currentUser, isAccessCodeEnabled, sessionInfo, clearLocalAuthData, setCurrentScreen]);

  // Primary Session Expiry Check when in ACCESS_CODE_REQUIRED (Locked)
  useEffect(() => {
    if (authStatus !== 'ACCESS_CODE_REQUIRED') return;

    const storedSessionExpiry =
      (sessionInfo?.expiresAt ? new Date(sessionInfo.expiresAt).getTime() : null) ||
      (localStorage.getItem('shaka_session_expires_at') ? new Date(localStorage.getItem('shaka_session_expires_at')).getTime() : null);

    if (storedSessionExpiry) {
      const remainingMs = storedSessionExpiry - Date.now();
      if (remainingMs <= 0) {
        clearLocalAuthData();
        setCurrentUser(null);
        setIsAccessCodeModalOpen(false);
        setAuthStatus('UNAUTHENTICATED');
        setSessionExpiryNotice('Primary session expired. Please log in with username and password.');
        setCurrentScreen('login');
        return;
      }

      const timerId = setTimeout(() => {
        clearLocalAuthData();
        setCurrentUser(null);
        setIsAccessCodeModalOpen(false);
        setAuthStatus('UNAUTHENTICATED');
        setSessionExpiryNotice('Primary session expired. Please log in with username and password.');
        setCurrentScreen('login');
      }, remainingMs);

      return () => clearTimeout(timerId);
    }
  }, [authStatus, sessionInfo, clearLocalAuthData, setCurrentScreen]);

  // Multi-Tab Synchronization via localStorage storage event
  useEffect(() => {
    const handleStorageChange = (e) => {
      if (e.key === 'shaka_token') {
        if (!e.newValue) {
          // Another tab logged out
          setCurrentUser(null);
          setAuthStatus('UNAUTHENTICATED');
          setIsAccessCodeModalOpen(false);
          setCurrentScreen('login');
        } else if (authStatus === 'UNAUTHENTICATED') {
          // Another tab logged in
          initializeAuth();
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [authStatus, initializeAuth, setCurrentScreen]);

  // Health check worker: unauthenticated health check that does NOT slide user session
  const checkHealth = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (isHealthCheckingRef.current) return;

    isHealthCheckingRef.current = true;
    try {
      const res = await api.health.check();
      const isOnline = Boolean(res && (res.status === 'healthy' || res.status === 'degraded' || res.success));
      setIsBackendConnected(isOnline);
      return isOnline;
    } catch {
      setIsBackendConnected(false);
      return false;
    } finally {
      isHealthCheckingRef.current = false;
    }
  }, []);

  // Background health check & shared ledger real-time automatic synchronization
  useEffect(() => {
    const onOnline = () => {
      checkHealth();
      refreshData({ showLoading: false, full: false });
    };

    const onFocus = () => {
      checkHealth();
      if (isLoggedIn) {
        refreshData({ showLoading: false, full: false });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isLoggedIn) {
        refreshData({ showLoading: false, full: false });
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Active ledger synchronization polling every 45 seconds when tab is visible
    const pollInterval = isLoggedIn
      ? setInterval(() => {
          if (document.visibilityState === 'visible') {
            refreshData({ showLoading: false, full: false });
          }
        }, 45000)
      : null;

    const healthInterval = setInterval(checkHealth, 30000);

    return () => {
      if (pollInterval) clearInterval(pollInterval);
      clearInterval(healthInterval);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [checkHealth, refreshData, isLoggedIn]);

  // Fetch pending admin password reset requests awaiting approval
  const fetchPendingAdminRequests = useCallback(async () => {
    if (!currentUser || currentUser.role !== 'Admin') {
      setPendingAdminRequests([]);
      return;
    }
    try {
      const res = await api.admin.getPendingRequests();
      if (res?.success) {
        setPendingAdminRequests(res.requests || []);
        if (res.history) {
          setAdminRequestsHistory(res.history);
        }
      }
    } catch {
      // Background polling failure suppressed
    }
  }, [currentUser]);

  const approveAdminResetRequest = useCallback(async (requestId) => {
    try {
      const res = await api.admin.approveRequest(requestId);
      if (res?.success) {
        setPendingAdminRequests(prev => prev.filter(r => r.id !== requestId && r._id !== requestId));
        await fetchPendingAdminRequests();
      }
      return res;
    } catch (err) {
      return { success: false, message: err.message || 'Failed to approve request' };
    }
  }, [fetchPendingAdminRequests]);

  const rejectAdminResetRequest = useCallback(async (requestId) => {
    try {
      const res = await api.admin.rejectRequest(requestId);
      if (res?.success) {
        setPendingAdminRequests(prev => prev.filter(r => r.id !== requestId && r._id !== requestId));
        await fetchPendingAdminRequests();
      }
      return res;
    } catch (err) {
      return { success: false, message: err.message || 'Failed to reject request' };
    }
  }, [fetchPendingAdminRequests]);

  // Synchronize admin password reset notification badge
  useEffect(() => {
    if (!isLoggedIn || currentUser?.role !== 'Admin') return;
    const checkRequests = () => {
      if (document.visibilityState === 'visible') {
        fetchPendingAdminRequests();
      }
    };
    checkRequests();
    const interval = setInterval(checkRequests, 20000);
    return () => clearInterval(interval);
  }, [isLoggedIn, currentUser?.role, fetchPendingAdminRequests]);

  // Explicit retry connection action for UI error recovery
  const retryConnection = useCallback(async () => {
    setError(null);
    const healthy = await checkHealth();
    await initializeAuth();
    return healthy;
  }, [checkHealth, initializeAuth]);

  // Dynamic Month & Days remaining calculation
  const dateMetrics = useMemo(() => {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const monthName = now.toLocaleString('en-US', { month: 'long' });
    const shortMonth = now.toLocaleString('en-US', { month: 'short' });
    const totalDaysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const currentDay = now.getDate();
    const daysPassed = Math.max(1, currentDay);
    const daysRemaining = Math.max(0, totalDaysInMonth - currentDay);
    return {
      currentYear,
      currentMonth,
      currentDay,
      monthName,
      shortMonth,
      totalDaysInMonth,
      daysPassed,
      daysRemaining,
    };
  }, []);

  const {
    currentYear,
    currentMonth,
    currentDay,
    monthName,
    shortMonth,
    totalDaysInMonth,
    daysPassed,
    daysRemaining,
  } = dateMetrics;

  // Strictly restrict Dashboard & Budget Planner metrics to the current calendar month
  const currentMonthTransactions = useMemo(() => {
    return transactions.filter((t) => {
      const ts = getTxCalendarTimestamp(t);
      if (!ts) return false;
      const d = new Date(ts);
      return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
    });
  }, [transactions, currentYear, currentMonth]);

  // Derived shared financial metrics computed for the current month
  const totalIncome = useMemo(() => {
    return currentMonthTransactions
      .filter(t => t.type === 'income')
      .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  }, [currentMonthTransactions]);

  // Derive total monthly budget limit as the combined total of all individual category spend limits
  const monthlyLimit = useMemo(() => {
    if (budgetCategories && budgetCategories.length > 0) {
      return budgetCategories.reduce((sum, cat) => sum + Number(cat.limit || 0), 0);
    }
    return monthlyLimitState || 0;
  }, [budgetCategories, monthlyLimitState]);

  const totalExpense = useMemo(() => {
    return currentMonthTransactions
      .filter(t => t.type !== 'income')
      .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  }, [currentMonthTransactions]);

  // Recompute per-category spending strictly from the current month's transactions
  const currentMonthBudgetCategories = useMemo(() => {
    const monthExpenses = currentMonthTransactions.filter(t => t.type !== 'income');
    return budgetCategories.map((cat) => {
      const catName = (cat.category || cat.name || '').toLowerCase();
      const matching = monthExpenses.filter(
        t => (t.category && t.category.toLowerCase() === catName) || t.categoryId === cat.id || (cat._id && t.categoryId === cat._id)
      );
      const spent = matching.reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const limit = Number(cat.limit || 0);
      const remaining = limit - spent;
      const percentage = limit > 0 ? Number(((spent / limit) * 100).toFixed(1)) : 0;
      let status = 'Healthy';
      let statusColor = '#8fb39a';
      if (percentage >= 100) {
        status = 'Exceeded';
        statusColor = '#d97070';
      } else if (percentage >= 80) {
        status = 'Warning';
        statusColor = '#d4a359';
      }
      return {
        ...cat,
        spent,
        remaining,
        percentage,
        status,
        statusColor,
        transactionCount: matching.length,
      };
    });
  }, [budgetCategories, currentMonthTransactions]);

  // Total spent for the current month only (resets to 0 on a new month)
  const totalSpent = useMemo(() => {
    return totalExpense;
  }, [totalExpense]);

  const balance = useMemo(() => {
    return totalIncome - totalExpense;
  }, [totalIncome, totalExpense]);

  const remainingLimit = useMemo(() => {
    return Math.max(0, monthlyLimit - totalSpent);
  }, [monthlyLimit, totalSpent]);

  const percentSpent = useMemo(() => {
    if (!monthlyLimit || monthlyLimit <= 0) return 0;
    return Number(((totalSpent / monthlyLimit) * 100).toFixed(1));
  }, [totalSpent, monthlyLimit]);

  // Today's spend calculation (strictly matches today's expenses)
  const todaySpent = useMemo(() => {
    return transactions
      .filter(t => isTransactionToday(t))
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  }, [transactions]);

  const todayLogsCount = useMemo(() => {
    return transactions.filter(t => isTransactionToday(t)).length;
  }, [transactions]);

  // Category breakdown for charts and budget calculations (current month only)
  const categoryTotals = useMemo(() => {
    const totals = {};
    currentMonthTransactions
      .filter(t => t.type !== 'income')
      .forEach(t => {
        if (t.category) {
          totals[t.category] = (totals[t.category] || 0) + Number(t.amount || 0);
        }
      });
    return totals;
  }, [currentMonthTransactions]);

  // Spender & contributor breakdown for the current month (User 1, User 2, Both)
  const spenderBreakdown = useMemo(() => {
    const monthExpenses = currentMonthTransactions.filter(t => t.type !== 'income');
    const bucketMap = new Map();

    const ensureBucket = (key, label, username = '', isBoth = false) => {
      if (!bucketMap.has(key)) {
        bucketMap.set(key, {
          key,
          label,
          username,
          isBoth,
          totalAmount: 0,
          count: 0,
          percentage: 0,
        });
      }
      return bucketMap.get(key);
    };

    const members = householdMembers && householdMembers.length > 0
      ? householdMembers
      : (currentUser ? [currentUser] : []);

    members.forEach((m) => {
      const uname = (m.username || '').toLowerCase();
      const displayName = m.name || m.username || 'Member';
      ensureBucket(`user:${uname || displayName.toLowerCase()}`, displayName, m.username || '', false);
    });

    ensureBucket('both', 'Both', 'both', true);

    monthExpenses.forEach((tx) => {
      const rawAdded = (tx.addedBy || '').trim();
      const rawUname = (tx.addedByUsername || '').trim().toLowerCase();
      const amt = Number(tx.amount || 0);

      if (rawAdded.toLowerCase() === 'both' || rawUname === 'both') {
        const b = ensureBucket('both', 'Both', 'both', true);
        b.totalAmount += amt;
        b.count += 1;
        return;
      }

      if (!rawAdded && !rawUname) {
        return;
      }

      const matchedMember = members.find(
        m =>
          (rawUname && m.username && m.username.toLowerCase() === rawUname) ||
          (rawAdded && m.name && m.name.toLowerCase() === rawAdded.toLowerCase()) ||
          (rawAdded && m.username && m.username.toLowerCase() === rawAdded.toLowerCase())
      );

      if (matchedMember) {
        const key = `user:${(matchedMember.username || matchedMember.name || '').toLowerCase()}`;
        const b = ensureBucket(key, matchedMember.name || matchedMember.username, matchedMember.username || '', false);
        b.totalAmount += amt;
        b.count += 1;
      } else {
        const fallbackKey = `user:${(rawUname || rawAdded).toLowerCase()}`;
        const b = ensureBucket(fallbackKey, rawAdded || rawUname, rawUname, false);
        b.totalAmount += amt;
        b.count += 1;
      }
    });

    const entries = Array.from(bucketMap.values()).map((b) => ({
      ...b,
      percentage: totalExpense > 0 ? Number(((b.totalAmount / totalExpense) * 100).toFixed(1)) : 0,
    }));

    // Rank highest spender and highest entry count across individual users & Both
    const activeEntries = entries.filter(e => e.totalAmount > 0 || e.count > 0);
    const individualEntries = activeEntries.filter(e => !e.isBoth);

    const topSpender = activeEntries.length > 0
      ? [...activeEntries].sort((a, b) => b.totalAmount - a.totalAmount)[0]
      : null;
    const topIndividualSpender = individualEntries.length > 0
      ? [...individualEntries].sort((a, b) => b.totalAmount - a.totalAmount)[0]
      : null;
    const topAdder = activeEntries.length > 0
      ? [...activeEntries].sort((a, b) => b.count - a.count)[0]
      : null;

    return {
      entries,
      topSpender,
      topIndividualSpender,
      topAdder,
      totalMonthExpensesCount: monthExpenses.length,
    };
  }, [currentMonthTransactions, householdMembers, currentUser, totalExpense]);

  // Add Expense to shared backend ledger with Optimistic UI & Automatic Rollback
  const addExpense = async ({
    amount,
    category,
    description,
    date,
    fullDate,
    time = 'Just now',
    type = 'expense',
    isBoth = false,
    authorizationToken,
  }) => {
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      toast.error('Valid positive amount is required');
      return { success: false, message: 'Valid positive amount is required' };
    }

    const lockKey = 'tx-add';
    if (pendingActionIds.has(lockKey)) {
      return { success: false, message: 'Transaction submission already in progress' };
    }
    setPendingActionIds(prev => new Set(prev).add(lockKey));

    const defaultDate = `${shortMonth} ${String(currentDay).padStart(2, '0')}`;
    const defaultFullDate = `${shortMonth} ${String(currentDay).padStart(2, '0')}, ${currentYear}`;
    const txCategory = category || 'Food';
    const catColor = budgetCategories.find(c => c.name.toLowerCase() === txCategory.toLowerCase())?.color || '#c9b27c';
    const actorName = (currentUser?.name || currentUser?.username || 'Member').trim();
    const addedBy = isBoth ? 'Both' : actorName;
    const addedByUsername = isBoth ? 'both' : (currentUser?.username || '');

    const tempId = `temp-tx-${Date.now()}`;
    const optimisticTx = {
      id: tempId,
      amount: numAmount,
      category: txCategory,
      categoryColor: catColor,
      description: description || 'New expense',
      date: date || defaultDate,
      fullDate: fullDate || defaultFullDate,
      time: time || 'Just now',
      type: type || 'expense',
      isSplit: true,
      addedBy,
      addedByUsername,
      isOptimistic: true,
      createdAt: new Date().toISOString(),
    };

    // 1. Optimistic UI update: Immediately insert transaction sorted
    setTransactions(prev => sortTransactionsNewestFirst([optimisticTx, ...prev]));
    setIsAddExpenseModalOpen(false);

    try {
      const res = await api.transactions.create({
        amount: numAmount,
        category: txCategory,
        description: description || 'New expense',
        date: date || defaultDate,
        fullDate: fullDate || defaultFullDate,
        time,
        type: type || 'expense',
        isSplit: true,
        isBoth: Boolean(isBoth),
        addedBy,
        authorizationToken,
      });

      if (res.success && res.data) {
        setIsBackendConnected(true);
        // Replace optimistic placeholder with real confirmed transaction
        setTransactions(prev =>
          sortTransactionsNewestFirst(
            deduplicateTransactions(
              prev.map(t => (t.id === tempId ? res.data : t))
            )
          )
        );
        toast.success(`Expense of ₹${numAmount.toLocaleString('en-IN')} recorded`);
        return { success: true, data: res.data };
      }

      throw new Error(res.message || 'Failed to log expense');
    } catch (err) {
      // 2. Automatic Rollback: Remove the optimistic transaction
      setTransactions(prev => prev.filter(t => t.id !== tempId));
      setIsBackendConnected(false);

      const parsed = parseApiError(err, 'Failed to log expense');
      toast.error(parsed.message);
      return {
        success: false,
        requiresAuthorization: err.status === 403,
        message: parsed.message,
      };
    } finally {
      setPendingActionIds(prev => {
        const next = new Set(prev);
        next.delete(lockKey);
        return next;
      });
    }
  };

  // Update existing shared transaction with Optimistic UI & Automatic Rollback
  const updateExpense = async (id, updates) => {
    const lockKey = `tx-update-${id}`;
    if (pendingActionIds.has(lockKey)) return { success: false, message: 'Update already in progress' };

    const txIndex = transactions.findIndex(t => t.id === id);
    if (txIndex === -1) return { success: false, message: 'Transaction not found' };
    const previousTx = transactions[txIndex];

    setPendingActionIds(prev => new Set(prev).add(lockKey));

    // Optimistic Update
    setTransactions(prev =>
      prev.map(t => (t.id === id ? { ...t, ...updates } : t))
    );

    try {
      const res = await api.transactions.update(id, updates);
      if (res.success && res.data) {
        setTransactions(prev =>
          sortTransactionsNewestFirst(
            prev.map(t => (t.id === id ? { ...t, ...res.data } : t))
          )
        );
        toast.success('Transaction updated');
        return { success: true, data: res.data };
      }
      throw new Error(res.message || 'Failed to update transaction');
    } catch (err) {
      // Rollback to snapshot
      setTransactions(prev =>
        prev.map(t => (t.id === id ? previousTx : t))
      );
      const parsed = parseApiError(err, 'Failed to update transaction');
      toast.error(parsed.message);
      return { success: false, message: parsed.message };
    } finally {
      setPendingActionIds(prev => {
        const next = new Set(prev);
        next.delete(lockKey);
        return next;
      });
    }
  };

  // Delete shared transaction from ledger with Optimistic UI & Automatic Rollback
  const deleteExpense = async (id) => {
    const lockKey = `tx-del-${id}`;
    if (pendingActionIds.has(lockKey)) return { success: false, message: 'Deletion already in progress' };

    const txIndex = transactions.findIndex(t => t.id === id);
    if (txIndex === -1) return { success: false, message: 'Transaction not found' };
    const previousTx = transactions[txIndex];

    setPendingActionIds(prev => new Set(prev).add(lockKey));

    // Optimistically remove
    setTransactions(prev => prev.filter(t => t.id !== id));

    try {
      const res = await api.transactions.delete(id);
      if (res.success) {
        toast.success('Transaction deleted');
        return { success: true };
      }
      throw new Error(res.message || 'Failed to delete transaction');
    } catch (err) {
      // Rollback: restore transaction at original index
      setTransactions(prev => {
        if (prev.some(t => t.id === id)) return prev;
        const restored = [...prev];
        restored.splice(txIndex, 0, previousTx);
        return restored;
      });
      const parsed = parseApiError(err, 'Failed to delete transaction');
      toast.error(parsed.message);
      return { success: false, message: parsed.message };
    } finally {
      setPendingActionIds(prev => {
        const next = new Set(prev);
        next.delete(lockKey);
        return next;
      });
    }
  };

  // Authorize expense exceeding ₹7,000 threshold
  const authorizeExpense = async ({ amount, credential, credentialType }) => {
    try {
      const res = await api.transactions.authorizeExpense({
        amount: Number(amount),
        credential,
        credentialType,
      });
      return res;
    } catch (err) {
      const parsed = parseApiError(err, 'Verification failed. Please check your credentials.');
      return {
        success: false,
        message: parsed.message,
      };
    }
  };

  // Update category limit via backend API
  const updateCategoryLimit = async (categoryId, newLimit) => {
    return updateCategory(categoryId, { limit: newLimit });
  };

  // Add category via backend API with Optimistic UI & Automatic Rollback
  const addCategory = async ({ name, limit, color }) => {
    const trimmedName = name ? name.trim() : '';
    if (!trimmedName) {
      toast.error('Category name is required');
      return { success: false, message: 'Category name is required' };
    }

    const lockKey = 'cat-add';
    if (pendingActionIds.has(lockKey)) return { success: false, message: 'Action already in progress' };

    // Client-side duplicate check
    if (budgetCategories.some(c => c.name.toLowerCase() === trimmedName.toLowerCase())) {
      const msg = `Category "${trimmedName}" already exists.`;
      toast.error(msg);
      return { success: false, message: msg };
    }

    setPendingActionIds(prev => new Set(prev).add(lockKey));

    const tempId = `temp-cat-${Date.now()}`;
    const optimisticCategory = {
      id: tempId,
      name: trimmedName,
      category: trimmedName,
      limit: Number(limit) || 5000,
      color: color || '#c9b27c',
      spent: 0,
      status: 'Healthy',
      isOptimistic: true,
    };

    // 1. Optimistic UI update
    setBudgetCategories(prev => [...prev, optimisticCategory]);
    setAvailableCategories(prev => {
      if (prev.some(c => c.name.toLowerCase() === trimmedName.toLowerCase())) return prev;
      return [...prev, { name: trimmedName, color: color || '#c9b27c' }];
    });

    try {
      const res = await api.budget.addCategory({
        name: trimmedName,
        limit: Number(limit) || 5000,
        color: color || '#c9b27c',
      });

      if (res.success && res.data) {
        setIsBackendConnected(true);
        // Reconcile optimistic item with confirmed backend item
        setBudgetCategories(prev =>
          prev.map(c => (c.id === tempId ? res.data : c))
        );
        toast.success(`Category "${trimmedName}" created`);
        return { success: true, data: res.data };
      }
      throw new Error(res.message || 'Failed to create category');
    } catch (err) {
      // 2. Automatic Rollback: remove optimistic item
      setBudgetCategories(prev => prev.filter(c => c.id !== tempId));
      setAvailableCategories(prev => prev.filter(c => c.name.toLowerCase() !== trimmedName.toLowerCase()));
      setIsBackendConnected(false);

      const parsed = parseApiError(err, 'Failed to create category');
      toast.error(parsed.message);
      return { success: false, message: parsed.message };
    } finally {
      setPendingActionIds(prev => {
        const next = new Set(prev);
        next.delete(lockKey);
        return next;
      });
    }
  };

  // Update category via backend API with Optimistic UI & Automatic Rollback
  const updateCategory = async (categoryId, { name, limit, color }) => {
    const lockKey = `cat-update-${categoryId}`;
    if (pendingActionIds.has(lockKey)) return { success: false, message: 'Update already in progress' };

    const previousCategory = budgetCategories.find(c => c.id === categoryId);
    if (!previousCategory) return { success: false, message: 'Category not found' };

    setPendingActionIds(prev => new Set(prev).add(lockKey));

    // 1. Optimistic UI update
    setBudgetCategories(prev =>
      prev.map(cat => {
        if (cat.id !== categoryId) return cat;
        const newLimit = limit !== undefined ? Number(limit) : cat.limit;
        const newSpent = cat.spent || 0;
        const percent = newLimit > 0 ? (newSpent / newLimit) * 100 : 0;
        const status = percent > 100 ? 'Exceeded' : percent >= 80 ? 'Warning' : 'Healthy';
        return {
          ...cat,
          name: name !== undefined ? name : cat.name,
          category: name !== undefined ? name : cat.category,
          limit: newLimit,
          color: color || cat.color,
          status,
        };
      })
    );

    try {
      const res = await api.budget.updateCategory(categoryId, { name, limit, color });
      if (res.success && res.data) {
        setIsBackendConnected(true);
        setBudgetCategories(prev =>
          prev.map(cat => (cat.id === categoryId ? res.data : cat))
        );
        toast.success(`Category "${res.data.name || previousCategory.name}" updated`);
        return { success: true, data: res.data };
      }
      throw new Error(res.message || 'Failed to update category');
    } catch (err) {
      // 2. Automatic Rollback: restore previous category snapshot
      setBudgetCategories(prev =>
        prev.map(cat => (cat.id === categoryId ? previousCategory : cat))
      );
      setIsBackendConnected(false);

      const parsed = parseApiError(err, 'Failed to update category');
      toast.error(parsed.message);
      return { success: false, message: parsed.message };
    } finally {
      setPendingActionIds(prev => {
        const next = new Set(prev);
        next.delete(lockKey);
        return next;
      });
    }
  };

  // Delete category via backend API with Optimistic UI & Automatic Rollback
  const deleteCategory = async (categoryId) => {
    const lockKey = `cat-del-${categoryId}`;
    if (pendingActionIds.has(lockKey)) return { success: false, message: 'Deletion already in progress' };

    const catIndex = budgetCategories.findIndex(c => c.id === categoryId);
    if (catIndex === -1) return { success: false, message: 'Category not found' };
    const previousCategory = budgetCategories[catIndex];
    const previousAvailable = [...availableCategories];

    setPendingActionIds(prev => new Set(prev).add(lockKey));

    // 1. Optimistic UI update: Immediately remove from UI
    setBudgetCategories(prev => prev.filter(cat => cat.id !== categoryId));
    setAvailableCategories(prev =>
      prev.filter(c => c.name.toLowerCase() !== previousCategory.name.toLowerCase())
    );

    try {
      const res = await api.budget.deleteCategory(categoryId);
      if (res.success) {
        setIsBackendConnected(true);
        toast.success(`Category "${previousCategory.name}" deleted`);
        return { success: true };
      }
      throw new Error(res.message || 'Failed to delete category');
    } catch (err) {
      // 2. Automatic Rollback: Restore category at original index
      setBudgetCategories(prev => {
        if (prev.some(c => c.id === categoryId)) return prev;
        const restored = [...prev];
        restored.splice(catIndex, 0, previousCategory);
        return restored;
      });
      setAvailableCategories(previousAvailable);
      setIsBackendConnected(false);

      const parsed = parseApiError(err, 'Failed to delete category');
      toast.error(parsed.message);
      return { success: false, message: parsed.message };
    } finally {
      setPendingActionIds(prev => {
        const next = new Set(prev);
        next.delete(lockKey);
        return next;
      });
    }
  };

  // Update monthly limit via backend API
  const setMonthlyLimit = async (newLimit) => {
    const num = Number(newLimit);
    if (isNaN(num) || num <= 0) return { success: false, message: 'Invalid limit amount' };

    try {
      const res = await api.budget.updateMonthlyLimit(num);
      if (res.success) {
        setIsBackendConnected(true);
        setMonthlyLimitState(num);
        return { success: true };
      }
      return { success: false, message: res.message || 'Failed to update limit' };
    } catch (err) {
      console.error('Failed to update monthly limit:', err);
      setIsBackendConnected(false);
      return { success: false, message: err.message || 'Failed to update limit' };
    }
  };

  // User authentication via backend API
  const login = async (username, password) => {
    try {
      const res = await api.auth.login({ username, password });
      if (res.success) {
        setIsBackendConnected(true);
        if (res.token) {
          localStorage.setItem('shaka_token', res.token);
        }
        if (res.sessionId) {
          localStorage.setItem('shaka_session_id', res.sessionId);
        }
        if (res.sessionExpiresAt) {
          localStorage.setItem('shaka_session_expires_at', res.sessionExpiresAt);
          setSessionInfo({ expiresAt: res.sessionExpiresAt, accessCodeUnlockedUntil: null });
        } else {
          setSessionInfo(null);
        }
        localStorage.removeItem('shaka_access_code_unlocked_until');
        if (res.user) {
          setCurrentUser(res.user);
          setIsAccessCodeEnabled(Boolean(res.user.accessCodeEnabled));
        }
        setSessionExpiryNotice(null);

        // Secondary Security Gate: If Access Code Security is enabled, lock until code entered
        if (res.accessCodeLocked || res.authStatus === 'ACCESS_CODE_REQUIRED') {
          setAuthStatus('ACCESS_CODE_REQUIRED');
          setIsAccessCodeModalOpen(true);
          return { success: true, requiresAccessCode: true };
        } else {
          setAuthStatus('AUTHENTICATED');
          setIsAccessCodeModalOpen(false);
          setCurrentScreen('dashboard');
          await refreshData({ showLoading: true });
          await fetchSessionInfo();
          return { success: true };
        }
      }
      return { success: false, message: res.message || 'Login failed' };
    } catch (err) {
      if (err.status !== 401) {
        setIsBackendConnected(false);
      }
      return { success: false, message: err.message || 'Login failed' };
    }
  };

  // User signup / registration via backend API
  const signup = async ({ username, email, password }) => {
    try {
      const res = await api.auth.signup({ username, email, password });
      if (res.success) {
        setIsBackendConnected(true);
        if (res.token) {
          localStorage.setItem('shaka_token', res.token);
        }
        if (res.refreshToken) {
          localStorage.setItem('shaka_refresh_token', res.refreshToken);
        }
        if (res.sessionId) {
          localStorage.setItem('shaka_session_id', res.sessionId);
        }
        if (res.sessionExpiresAt) {
          localStorage.setItem('shaka_session_expires_at', res.sessionExpiresAt);
          setSessionInfo({ expiresAt: res.sessionExpiresAt, accessCodeUnlockedUntil: null });
        } else {
          setSessionInfo(null);
        }
        localStorage.removeItem('shaka_access_code_unlocked_until');
        if (res.user) {
          setCurrentUser(res.user);
          setIsAccessCodeEnabled(false);
        }
        setSessionExpiryNotice(null);
        setAuthStatus('AUTHENTICATED');
        setCurrentScreen('dashboard');
        await refreshData({ showLoading: true });
        return { success: true };
      }
      return { success: false, message: res.message || 'Registration failed' };
    } catch (err) {
      return { success: false, message: err.message || 'Registration failed' };
    }
  };

  // User logout and session revocation
  const logout = useCallback(async () => {
    const sessionId = typeof localStorage !== 'undefined' ? localStorage.getItem('shaka_session_id') : null;
    const userToLogout = currentUser?.username;

    // 1. Immediately wipe all local credentials, tokens, and session ID upfront
    // This ensures that even if the backend is down or unreachable, the frontend
    // NEVER retains the session, session ID, or credentials.
    clearLocalAuthData();
    setCurrentUser(null);
    setSessionInfo(null);
    setTransactions([]);
    setBudgetCategories([]);
    setHouseholdMembers([]);
    setHouseholdBalances(null);
    setPendingAdminRequests([]);
    setAdminRequestsHistory([]);
    setAuthStatus('UNAUTHENTICATED');
    setCurrentScreen('login');
    setError(null);
    setSessionExpiryNotice(null);

    // 2. Best-effort server session revocation (non-blocking if server is offline)
    if (sessionId) {
      try {
        await api.auth.logout({ sessionId, username: userToLogout });
      } catch {
        // Server unreachable or connection error: local session is already wiped clean
      }
    }
  }, [currentUser?.username, setCurrentScreen, clearLocalAuthData]);

  const setIsLoggedIn = useCallback((val) => {
    if (!val) {
      logout();
    }
  }, [logout]);

  // Update User Profile (Name, Username & Profile Image) with Optimistic UI & Automatic Rollback
  const updateProfile = async ({ name, username: newUsername, avatar, profileImage }) => {
    const previousUser = currentUser ? { ...currentUser } : null;
    const lockKey = 'profile-update';
    if (pendingActionIds.has(lockKey)) return { success: false, message: 'Profile update in progress' };

    setPendingActionIds(prev => new Set(prev).add(lockKey));

    const payload = {};
    if (name !== undefined) payload.name = name;
    if (newUsername !== undefined) payload.username = newUsername;
    if (avatar !== undefined) payload.avatar = avatar;
    if (profileImage !== undefined) payload.profileImage = profileImage;
    // If profileImage is provided without avatar, or vice versa, keep them in sync
    if (profileImage && !avatar) payload.avatar = profileImage;
    if (avatar && !profileImage) payload.profileImage = avatar;

    // 1. Optimistic UI update
    setCurrentUser(prev => ({
      ...prev,
      ...payload,
    }));

    try {
      const res = await api.auth.updateProfile(payload);
      if (res.success) {
        if (res.token) {
          localStorage.setItem('shaka_token', res.token);
        }
        if (res.user) {
          setCurrentUser(prev => ({ ...prev, ...res.user }));
        }
        setHouseholdMembers(prev =>
          prev.map(m =>
            m.username === currentUser?.username || (newUsername && m.username === newUsername)
              ? {
                  ...m,
                  name: res.user?.name !== undefined ? res.user.name : (name || m.name),
                  username: newUsername || m.username,
                  avatar: res.user?.avatar !== undefined ? res.user.avatar : m.avatar,
                  profileImage: res.user?.profileImage !== undefined ? res.user.profileImage : m.profileImage,
                }
              : m
          )
        );
        toast.success(res.message || 'Profile updated successfully');
        return { success: true, message: res.message || 'Profile updated successfully', user: res.user };
      }
      throw new Error(res.message || 'Failed to update profile');
    } catch (err) {
      // 2. Rollback to snapshot
      if (previousUser) {
        setCurrentUser(previousUser);
      }
      const parsed = parseApiError(err, 'Error updating profile');
      toast.error(parsed.message);
      return {
        success: false,
        message: parsed.message,
      };
    } finally {
      setPendingActionIds(prev => {
        const next = new Set(prev);
        next.delete(lockKey);
        return next;
      });
    }
  };

  // Access Code Operations
  const enableAccessCode = async (accessCode) => {
    try {
      const res = await api.auth.enableAccessCode({ accessCode });
      if (res.success) {
        setIsAccessCodeEnabled(true);
        if (res.accessCodeUnlockedUntil) {
          localStorage.setItem('shaka_access_code_unlocked_until', res.accessCodeUnlockedUntil);
        }
        await fetchSessionInfo();
      }
      return res;
    } catch (err) {
      return { success: false, message: err.message || 'Failed to enable access code' };
    }
  };

  const changeAccessCode = async (currentAccessCode, newAccessCode) => {
    try {
      const res = await api.auth.changeAccessCode({ currentAccessCode, newAccessCode });
      if (res.success) {
        if (res.accessCodeUnlockedUntil) {
          localStorage.setItem('shaka_access_code_unlocked_until', res.accessCodeUnlockedUntil);
        }
        await fetchSessionInfo();
      }
      return res;
    } catch (err) {
      return { success: false, message: err.message || 'Failed to change access code' };
    }
  };

  const disableAccessCode = async (accessCode, password) => {
    try {
      const res = await api.auth.disableAccessCode({ accessCode, password });
      if (res.success) {
        setIsAccessCodeEnabled(false);
        localStorage.removeItem('shaka_access_code_unlocked_until');
        await fetchSessionInfo();
      }
      return res;
    } catch (err) {
      return { success: false, message: err.message || 'Failed to disable access code' };
    }
  };

  const resetAccessCode = async (password, newAccessCode) => {
    try {
      const res = await api.auth.resetAccessCode({ password, newAccessCode });
      if (res.success) {
        setIsAccessCodeEnabled(true);
        if (res.accessCodeUnlockedUntil) {
          localStorage.setItem('shaka_access_code_unlocked_until', res.accessCodeUnlockedUntil);
        }
        await fetchSessionInfo();
      }
      return res;
    } catch (err) {
      return { success: false, message: err.message || 'Failed to reset access code' };
    }
  };

  const verifyAccessCode = async (accessCode) => {
    const sessionId = localStorage.getItem('shaka_session_id');
    if (!sessionId) {
      return { success: false, message: 'No active session found. Please log in with password.' };
    }

    try {
      const res = await api.auth.verifyAccessCode({ accessCode, sessionId });
      if (res.success) {
        if (res.token) {
          localStorage.setItem('shaka_token', res.token);
        }
        if (res.accessCodeUnlockedUntil) {
          localStorage.setItem('shaka_access_code_unlocked_until', res.accessCodeUnlockedUntil);
        }
        setIsAccessCodeModalOpen(false);
        setAuthStatus('AUTHENTICATED');
        await fetchSessionInfo();
        await refreshData({ showLoading: false, full: true });
        return { success: true };
      }
      return { success: false, message: res.message || 'Verification failed' };
    } catch (err) {
      if (err.data?.sessionExpired) {
        clearLocalAuthData();
        setCurrentUser(null);
        setIsAccessCodeModalOpen(false);
        setAuthStatus('UNAUTHENTICATED');
        setSessionExpiryNotice('Primary session expired. Please log in with username and password.');
        setCurrentScreen('login');
      }
      return {
        success: false,
        message: err.data?.message || err.message || 'Invalid access code',
        lockedOut: err.data?.lockedOut,
        remainingAttempts: err.data?.remainingAttempts,
        sessionExpired: err.data?.sessionExpired,
      };
    }
  };

  const navigateTo = (screenName, options = {}) => {
    setCurrentScreen(screenName, options);
  };

  return (
    <FinanceContext.Provider
      value={{
        authStatus,
        setAuthStatus,
        initializeAuth,
        clearLocalAuthData,
        currentScreen,
        setCurrentScreen,
        navigateTo,
        viewMode,
        setViewMode,
        isAddExpenseModalOpen,
        setIsAddExpenseModalOpen,
        isLoggedIn,
        setIsLoggedIn,
        currentUser,
        setCurrentUser,
        sessionInfo,
        fetchSessionInfo,
        isAccessCodeEnabled,
        isAccessCodeModalOpen,
        setIsAccessCodeModalOpen,
        sessionExpiryNotice,
        setSessionExpiryNotice,
        enableAccessCode,
        changeAccessCode,
        disableAccessCode,
        resetAccessCode,
        verifyAccessCode,
        login,
        signup,
        logout,
        updateProfile,
        transactions,
        currentMonthTransactions,
        budgetCategories: currentMonthBudgetCategories,
        availableCategories,
        monthlyLimit,
        setMonthlyLimit,
        householdMembers,
        householdBalances,
        totalIncome,
        totalExpense,
        totalSpent,
        balance,
        remainingLimit,
        percentSpent,
        todaySpent,
        todayLogsCount,
        categoryTotals,
        spenderBreakdown,
        daysRemaining,
        daysPassed,
        totalDaysInMonth,
        monthName,
        shortMonth,
        currentDay,
        currentYear,
        addExpense,
        updateExpense,
        deleteExpense,
        authorizeExpense,
        updateCategoryLimit,
        addCategory,
        updateCategory,
        deleteCategory,
        isLoading,
        isRefreshing,
        isBackendConnected,
        isActionPending,
        error,
        refreshData,
        checkHealth,
        retryConnection,
        pendingAdminRequests,
        pendingAdminRequestsCount: pendingAdminRequests.length,
        adminRequestsHistory,
        isReviewResetModalOpen,
        setIsReviewResetModalOpen,
        selectedResetRequest,
        setSelectedResetRequest,
        fetchPendingAdminRequests,
        approveAdminResetRequest,
        rejectAdminResetRequest,
      }}
    >
      {children}
    </FinanceContext.Provider>
  );
}

export function useFinance() {
  const context = useContext(FinanceContext);
  if (!context) {
    throw new Error('useFinance must be used within a FinanceProvider');
  }
  return context;
}
