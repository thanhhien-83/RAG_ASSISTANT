import { apiClient } from './client';
import { AdminStatsResponse, User } from '../types';

export const adminApi = {
  // API #17: GET /api/admin/stats
  async getStats(): Promise<AdminStatsResponse> {
    const { data } = await apiClient.get<AdminStatsResponse>('/admin/stats');
    return data;
  },

  // API #18 (GET): GET /api/users
  async getUsers(): Promise<User[]> {
    const { data } = await apiClient.get<User[]>('/users');
    return data;
  },

  // API #18 (PATCH): PATCH /api/users/:id/lock
  async toggleUserLock(
    userId: number,
    isActive: boolean,
  ): Promise<{ message: string; user: User }> {
    const { data } = await apiClient.patch<{ message: string; user: User }>(
      `/users/${userId}/lock`,
      { is_active: isActive },
    );
    return data;
  },
};

