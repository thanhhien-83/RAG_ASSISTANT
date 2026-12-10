import React, { useMemo, useState } from 'react';
import { Lock, Unlock, Shield, User as UserIcon, Search, X } from 'lucide-react';
import { User } from '../../types';

interface UserTableProps {
  users: User[];
  onToggleLock: (userId: number, nextIsActive: boolean) => Promise<void>;
}

export const UserTable: React.FC<UserTableProps> = ({
  users,
  onToggleLock,
}) => {
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username?.toLowerCase().includes(q) ||
        u.full_name?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q) ||
        String(u.user_id).includes(q) ||
        u.role?.toLowerCase().includes(q),
    );
  }, [users, searchQuery]);

  const handleToggle = async (u: User) => {
    setBusyUserId(u.user_id);
    try {
      await onToggleLock(u.user_id, !u.is_active);
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
      <div className="px-5 py-4 bg-transparent border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm lg:text-base font-bold text-slate-900 dark:text-slate-100">
            Quản lý Tài khoản Người dùng (
            {searchQuery.trim()
              ? `${filteredUsers.length} / ${users.length}`
              : users.length}
            )
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Gạt công tắc Khóa (Lock) / Mở khóa (Unlock) quyền truy cập hệ thống
          </p>
        </div>

        {/* Ô tìm kiếm người dùng nhanh */}
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm theo tên, email, user..."
            className="w-full pl-9 pr-8 py-2 rounded-xl text-xs sm:text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        {filteredUsers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
            <p className="font-semibold text-slate-700 dark:text-slate-300">
              Không tìm thấy tài khoản nào khớp với từ khóa "{searchQuery}".
            </p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-sky-600 dark:text-sky-400 hover:underline text-xs"
            >
              Xóa bộ lọc tìm kiếm
            </button>
          </div>
        ) : (
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-transparent text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="p-3.5 font-semibold">ID</th>
                <th className="p-3.5 font-semibold">Tài khoản & Họ tên</th>
                <th className="p-3.5 font-semibold">Email</th>
                <th className="p-3.5 font-semibold">Vai trò</th>
                <th className="p-3.5 font-semibold">Trực tuyến</th>
                <th className="p-3.5 font-semibold">Trạng thái</th>
                <th className="p-3.5 font-semibold text-right">
                  Thao tác (Lock / Unlock)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredUsers.map((u) => {
                const isBusy = busyUserId === u.user_id;
                const isActive = u.is_active !== false;

                return (
                  <tr
                    key={u.user_id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
                  >
                    <td className="p-3.5 font-mono font-bold text-sky-600 dark:text-sky-400">
                      #{u.user_id}
                    </td>
                    <td className="p-3.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {u.full_name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        @{u.username}
                      </div>
                    </td>
                    <td className="p-3.5 text-slate-600 dark:text-slate-300">
                      {u.email}
                    </td>
                    <td className="p-3.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          u.role === 'ADMIN'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/20'
                            : 'bg-sky-500/15 text-sky-700 dark:text-sky-400 border border-sky-500/20'
                        }`}
                      >
                        {u.role === 'ADMIN' ? (
                          <Shield className="w-3 h-3" />
                        ) : (
                          <UserIcon className="w-3 h-3" />
                        )}
                        {u.role}
                      </span>
                    </td>
                    <td className="p-3.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            u.is_online
                              ? 'bg-emerald-500'
                              : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                        />
                        {u.is_online ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td className="p-3.5">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                          isActive
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {isActive ? 'Đang hoạt động' : 'Đã khóa (Locked)'}
                      </span>
                    </td>
                    <td className="p-3.5 text-right">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggle(u)}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${
                          isActive
                            ? 'bg-white dark:bg-slate-800 border-rose-300 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                            : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {isActive ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            <span>
                              {isBusy ? 'Đang xử lý...' : 'Khóa (Lock)'}
                            </span>
                          </>
                        ) : (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            <span>
                              {isBusy ? 'Đang xử lý...' : 'Mở khóa (Unlock)'}
                            </span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

