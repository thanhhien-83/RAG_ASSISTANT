import { apiClient } from './client';
import {
  AuthResponse,
  GoogleLoginPayload,
  GoogleOAuthPublicConfig,
  LoginPayload,
  RegisterPayload,
  User,
} from '../types';

export const authApi = {
  // API #12: POST /api/auth/register
  async register(payload: RegisterPayload): Promise<User> {
    const { data } = await apiClient.post<User>('/auth/register', payload);
    return data;
  },

  // API #13: POST /api/auth/login
  async login(payload: LoginPayload): Promise<AuthResponse> {
    const { data } = await apiClient.post<AuthResponse>('/auth/login', payload);
    return data;
  },

  // API #14: POST /api/auth/google (Google OAuth 2.0 Token Verification)
  async googleLogin(payload: GoogleLoginPayload): Promise<AuthResponse> {
    const { data } = await apiClient.post<AuthResponse>('/auth/google', payload);
    return data;
  },

  // GET /api/auth/google/config
  async getGoogleConfig(): Promise<GoogleOAuthPublicConfig> {
    const { data } = await apiClient.get<GoogleOAuthPublicConfig>(
      '/auth/google/config',
    );
    return data;
  },

  // API #15: POST /api/auth/logout
  async logout(): Promise<{ message: string }> {
    const { data } = await apiClient.post<{ message: string }>('/auth/logout');
    return data;
  },

  // API #16: GET /api/auth/me
  async getMe(): Promise<User> {
    const { data } = await apiClient.get<User>('/auth/me');
    return data;
  },
};

