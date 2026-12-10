import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  GoogleLoginPayload,
  LoginPayload,
  RegisterPayload,
  User,
} from '../types';
import { authApi } from '../api/auth.api';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (payload: LoginPayload) => Promise<User>;
  googleLogin: (payload: GoogleLoginPayload) => Promise<User>;
  loginWithToken: (accessToken: string) => Promise<User>;
  register: (payload: RegisterPayload) => Promise<User>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(() => {
    const raw = localStorage.getItem('cisco_rag_user');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  });

  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem('cisco_rag_token'),
  );
  const [loading, setLoading] = useState<boolean>(true);

  const refreshProfile = async () => {
    const currentToken = localStorage.getItem('cisco_rag_token');
    if (!currentToken) {
      setLoading(false);
      return;
    }
    try {
      const profile = await authApi.getMe();
      const mergedUser: User = {
        ...profile,
        is_online: true,
      };
      setUser(mergedUser);
      localStorage.setItem('cisco_rag_user', JSON.stringify(mergedUser));
    } catch {
      localStorage.removeItem('cisco_rag_token');
      localStorage.removeItem('cisco_rag_user');
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshProfile();
  }, []);

  const login = async (payload: LoginPayload): Promise<User> => {
    const res = await authApi.login(payload);
    localStorage.setItem('cisco_rag_token', res.access_token);
    localStorage.setItem('cisco_rag_user', JSON.stringify(res.user));
    setToken(res.access_token);
    setUser(res.user);
    return res.user;
  };

  const googleLogin = async (payload: GoogleLoginPayload): Promise<User> => {
    const res = await authApi.googleLogin(payload);
    localStorage.setItem('cisco_rag_token', res.access_token);
    localStorage.setItem('cisco_rag_user', JSON.stringify(res.user));
    setToken(res.access_token);
    setUser(res.user);
    return res.user;
  };

  const loginWithToken = async (accessToken: string): Promise<User> => {
    localStorage.setItem('cisco_rag_token', accessToken);
    setToken(accessToken);
    const profile = await authApi.getMe();
    const mergedUser: User = { ...profile, is_online: true };
    localStorage.setItem('cisco_rag_user', JSON.stringify(mergedUser));
    setUser(mergedUser);
    return mergedUser;
  };

  const register = async (payload: RegisterPayload): Promise<User> => {
    return authApi.register(payload);
  };

  const logout = async (): Promise<void> => {
    try {
      if (token) {
        await authApi.logout();
      }
    } catch {
      // Bỏ qua lỗi mạng khi đăng xuất
    } finally {
      localStorage.removeItem('cisco_rag_token');
      localStorage.removeItem('cisco_rag_user');
      setToken(null);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        login,
        googleLogin,
        loginWithToken,
        register,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth phải được sử dụng bên trong AuthProvider');
  }
  return ctx;
};

