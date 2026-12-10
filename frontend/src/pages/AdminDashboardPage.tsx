import React, { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  Layers,
  Users,
  ShieldCheck,
  MessageSquare,
  MessagesSquare,
  ThumbsUp,
  Wifi,
  RefreshCw,
  ThumbsDown,
  Eye,
  X,
} from 'lucide-react';
import { AdminStatsResponse, TopFeedbackItem, User } from '../types';
import { adminApi } from '../api/admin.api';
import { useTheme } from '../context/ThemeContext';
import { StatCard } from '../components/admin/StatCard';
import { RetrievalChart } from '../components/admin/RetrievalChart';
import { UserTable } from '../components/admin/UserTable';

export const AdminDashboardPage: React.FC = () => {
  const { showToast } = useTheme();
  const [stats, setStats] = useState<AdminStatsResponse | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedFeedback, setSelectedFeedback] =
    useState<TopFeedbackItem | null>(null);

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    try {
      const [statsData, usersData] = await Promise.all([
        adminApi.getStats(),
        adminApi.getUsers(),
      ]);
      setStats(statsData);
      setUsers(usersData);
    } catch {
      showToast('Không thể tải dữ liệu thống kê hệ thống.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  const handleToggleUserLock = async (
    userId: number,
    nextIsActive: boolean,
  ) => {
    try {
      const res = await adminApi.toggleUserLock(userId, nextIsActive);
      setUsers((prev) =>
        prev.map((u) => (u.user_id === userId ? { ...u, ...res.user } : u)),
      );
      showToast(res.message, 'success');
      // Đồng bộ lại số user online trên bảng counters
      const updatedStats = await adminApi.getStats();
      setStats(updatedStats);
    } catch {
      showToast('Không thể cập nhật trạng thái khóa tài khoản.', 'error');
    }
  };

  const counters = stats?.counters;

  return (
    <div className="max-w-7xl mx-auto px-4 lg:px-8 py-8 space-y-8">
      {/* Top Banner (Không tô nền ở tiêu đề) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 border border-sky-200 dark:border-sky-800/60">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              Bảng Điều Khiển Thống Kê & Quản Trị Hệ Thống
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Giám sát thời gian thực tài nguyên tri thức FAISS, hiệu năng truy xuất và quản lý tài khoản kỹ sư
          </p>
        </div>
        <button
          type="button"
          onClick={fetchDashboardData}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-sm transition shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Làm mới số liệu</span>
        </button>
      </div>

      {/* 8 Counter Cards */}
      {counters && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="Tổng Tài liệu PDF"
            value={counters.total_documents}
            subtitle="Giáo trình & Lab chuẩn Cisco"
            icon={FileText}
          />
          <StatCard
            title="Tổng Chunk Véc-tơ"
            value={counters.total_chunks.toLocaleString('vi-VN')}
            subtitle="Phân đoạn tri thức trong FAISS"
            icon={Layers}
          />
          <StatCard
            title="Tổng Tài khoản Hệ thống"
            value={counters.total_accounts}
            subtitle={`${counters.total_users} Kỹ sư (USER)`}
            icon={Users}
          />
          <StatCard
            title="Số lượng Quản trị viên"
            value={counters.total_admins}
            subtitle="Tài khoản quyền ADMIN"
            icon={ShieldCheck}
          />
          <StatCard
            title="Tổng Phiên Hội thoại"
            value={counters.total_conversations}
            subtitle="Tra cứu & Chẩn đoán sự cố"
            icon={MessageSquare}
          />
          <StatCard
            title="Tổng Tin nhắn Tương tác"
            value={counters.total_messages}
            subtitle="Bản ghi USER & ASSISTANT"
            icon={MessagesSquare}
          />
          <StatCard
            title="Đánh giá Phản hồi (Feedback)"
            value={counters.total_feedbacks}
            subtitle={`👍 ${counters.like_feedbacks} Like • 👎 ${counters.dislike_feedbacks} Dislike`}
            icon={ThumbsUp}
          />
          <StatCard
            title="Người dùng Online Thực tế"
            value={counters.online_users}
            subtitle="Đang hoạt động thời gian thực"
            icon={Wifi}
          />
        </div>
      )}

      {/* Document Retrievals Table */}
      <RetrievalChart items={stats?.document_retrievals || []} />

      {/* Top 10 Feedbacks */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        <div className="px-5 py-4 bg-transparent border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-sm lg:text-base font-bold text-slate-900 dark:text-slate-100">
              Top 10 Đánh giá Chất lượng Câu trả lời Gần nhất
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tổng hợp phản hồi thực tế của kỹ sư đối với câu trả lời của AI
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {!stats?.top_feedbacks || stats.top_feedbacks.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Chưa có lượt đánh giá nào.
            </div>
          ) : (
            stats.top_feedbacks.map((fb) => (
              <div
                key={fb.feedback_id}
                className="p-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                        fb.rating === 'LIKE'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                      }`}
                    >
                      {fb.rating === 'LIKE' ? (
                        <ThumbsUp className="w-3 h-3" />
                      ) : (
                        <ThumbsDown className="w-3 h-3" />
                      )}
                      {fb.rating}
                    </span>
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {fb.user?.full_name || 'Kỹ sư Mạng'} (
                      {fb.user?.email || 'N/A'})
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] text-slate-400">
                      {new Date(fb.created_at).toLocaleString('vi-VN')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedFeedback(fb)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Xem chi tiết</span>
                    </button>
                  </div>
                </div>

                {fb.comment && (
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 bg-sky-50 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900/40 px-3 py-2 rounded-lg">
                    “{fb.comment}”
                  </p>
                )}

                {fb.message && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      [Phiên: {fb.message.conversation_title || `#${fb.message.conversation_id}`}] Câu trả lời AI:{' '}
                    </span>
                    {fb.message.content}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* User Management Lock/Unlock Table */}
      <UserTable users={users} onToggleLock={handleToggleUserLock} />

      {/* Modal Chi tiết Đánh giá */}
      {selectedFeedback && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header modal */}
            <div className="px-5 py-4 bg-transparent border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${
                    selectedFeedback.rating === 'LIKE'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                  }`}
                >
                  {selectedFeedback.rating === 'LIKE' ? (
                    <ThumbsUp className="w-3.5 h-3.5" />
                  ) : (
                    <ThumbsDown className="w-3.5 h-3.5" />
                  )}
                  Đánh giá: {selectedFeedback.rating}
                </span>
                <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                  Chi tiết Đánh giá #{selectedFeedback.feedback_id}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedFeedback(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body modal cuộn được */}
            <div className="p-5 space-y-4 overflow-y-auto scrollbar-mini flex-1">
              {/* Thông tin người đánh giá & Thời gian */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                    Người đánh giá:
                  </span>
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    {selectedFeedback.user?.full_name || 'Kỹ sư Mạng'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    {selectedFeedback.user?.email || 'N/A'} (@{selectedFeedback.user?.username || 'user'})
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                    Thời điểm gửi đánh giá:
                  </span>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {new Date(selectedFeedback.created_at).toLocaleString('vi-VN')}
                  </div>
                  <div className="text-[11px] text-sky-600 dark:text-sky-400 mt-0.5 truncate">
                    Phiên: {selectedFeedback.message?.conversation_title || `#${selectedFeedback.message?.conversation_id || 'N/A'}`}
                  </div>
                </div>
              </div>

              {/* Nhận xét của người dùng (comment) */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Ý kiến / Nhận xét của kỹ sư:
                </label>
                {selectedFeedback.comment ? (
                  <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 italic">
                    “{selectedFeedback.comment}”
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 italic">
                    Không có nội dung nhận xét bằng chữ.
                  </div>
                )}
              </div>

              {/* Toàn văn câu trả lời của AI */}
              {selectedFeedback.message && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-bold text-slate-700 dark:text-slate-300">
                      Nội dung câu trả lời của Trợ lý AI (Message #{selectedFeedback.message.message_id}):
                    </label>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto scrollbar-mini font-sans">
                    {selectedFeedback.message.content}
                  </div>
                </div>
              )}

              {/* Danh sách trích dẫn (Citations) */}
              {selectedFeedback.message?.citations && selectedFeedback.message.citations.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Nguồn tài liệu tham khảo đính kèm ({selectedFeedback.message.citations.length} nguồn):
                  </label>
                  <div className="space-y-2">
                    {selectedFeedback.message.citations.map((c, i) => (
                      <div
                        key={i}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                          <span className="truncate text-sky-600 dark:text-sky-400">
                            {c.source_file} (Trang {c.page_number})
                          </span>
                          {typeof c.similarity_score === 'number' && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300">
                              Độ khớp: {Math.round(c.similarity_score * 100)}%
                            </span>
                          )}
                        </div>
                        {c.snippet_content && (
                          <p className="text-slate-600 dark:text-slate-400 text-[11px] line-clamp-3 italic">
                            "{c.snippet_content}"
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer modal */}
            <div className="px-5 py-3.5 bg-transparent border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setSelectedFeedback(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700 transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

