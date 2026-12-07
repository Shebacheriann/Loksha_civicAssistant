import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import { getToken } from '../api/token';

const AppStateContext = createContext(null);

export function AppStateProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isGuest, setIsGuest] = useState(false);
  const [complaints, setComplaints] = useState([]);
  const [complaintsLoading, setComplaintsLoading] = useState(false);
  const [complaintsError, setComplaintsError] = useState('');
  const [booting, setBooting] = useState(true);

  // Restore a saved session on first load.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (getToken()) {
        try {
          const me = await api.getMe();
          if (!cancelled) setUser(me);
        } catch {
          /* token expired: stay logged out */
        }
      }
      if (!cancelled) setBooting(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshComplaints = useCallback(async () => {
    setComplaintsLoading(true);
    setComplaintsError('');
    try {
      const list = await api.listComplaints();
      setComplaints(Array.isArray(list) ? list : list?.items || []);
    } catch (error) {
      setComplaintsError(error.message || 'Could not load your complaints.');
    } finally {
      setComplaintsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) refreshComplaints();
    else setComplaints([]);
  }, [user, refreshComplaints]);

  const addComplaint = useCallback((complaint) => {
    // Keep every complaint (the old demo dropped all but the latest two).
    setComplaints((prev) => [complaint, ...prev.filter((c) => c.id !== complaint.id)]);
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    setIsGuest(false);
  }, []);

  const value = {
    user,
    setUser,
    isGuest,
    setIsGuest,
    isLoggedIn: Boolean(user),
    booting,
    complaints,
    complaintsLoading,
    complaintsError,
    refreshComplaints,
    addComplaint,
    logout,
    isMock: api.isMock
  };

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used inside AppStateProvider');
  return ctx;
}
