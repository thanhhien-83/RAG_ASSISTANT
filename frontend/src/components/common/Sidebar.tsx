import React, { useState } from 'react';
import {
  BookOpen,
  Wrench,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  ChevronDown,
  MessageSquarePlus,
  Lock,
} from 'lucide-react';
import { Conversation, SessionType } from '../../types';

interface SidebarProps {
  conversations: Conversation[];
  activeId: number | null;
  onSelect: (conv: Conversation) => void;
  onCreate: (sessionType: SessionType, customTitle?: string) => Promise<void>;
  onRename: (conversationId: number, newTitle: string) => Promise<void>;
  onRequestDelete: (conv: Conversation) => void;
  loading?: boolean;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  desktopOpen?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  conversations,
  activeId,
  onSelect,
  onCreate,
  onRename,
  onRequestDelete,
  loading,
  mobileOpen = false,
  onMobileClose,
  desktopOpen = true,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [creating, setCreating] = useState(false);

  const handleStartCreate = async (type: SessionType) => {
    setDropdownOpen(false);
    setCreating(true);
    try {
      const defaultTitle =
        type === 'CONFIG_LOOKUP'
          ? `Tra cứu cấu hình #${conversations.length + 1}`
          : `Xử lý sự cố mạng #${conversations.length + 1}`;
      await onCreate(type, defaultTitle);
      onMobileClose?.();
    } finally {
      setCreating(false);
    }
  };

  const handleSelectConv = (conv: Conversation) => {
    onSelect(conv);
    onMobileClose?.();
  };

  const startEditing = (conv: Conversation, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditingId(conv.conversation_id);
    setEditingTitle(conv.title);
  };

  const submitRename = async (conversationId: number) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    await onRename(conversationId, trimmed);
    setEditingId(null);
  };

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {mobileOpen && (
        <div
          onClick={onMobileClose}
          className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-40 lg:hidden transition-opacity"
        />
      )}

      <aside
        className={`fixed lg:static top-16 bottom-0 left-0 z-40 bg-white dark:bg-[#090d16] text-slate-800 dark:text-slate-100 flex flex-col h-[calc(100vh-4rem)] shrink-0 select-none transition-all duration-300 ease-in-out ${
          mobileOpen
            ? 'translate-x-0 shadow-2xl w-72 sm:w-80'
            : '-translate-x-full lg:translate-x-0'
        } ${
          desktopOpen
            ? 'lg:w-72 sm:lg:w-80 lg:border-r border-slate-200 dark:border-slate-800/80 lg:opacity-100'
            : 'lg:w-0 lg:border-r-0 lg:opacity-0 lg:pointer-events-none lg:overflow-hidden'
        }`}
      >
        {/* Top: Header / Close on mobile & "+ Phiên mới" Outline Button (Không tô nền) */}
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800/80 relative">
          <div className="flex items-center justify-between mb-2 lg:hidden">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
              Danh sách hội thoại
            </span>
            <button
              type="button"
              onClick={onMobileClose}
              className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <button
            disabled={creating}
            onClick={() => setDropdownOpen((o) => !o)}
            className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm bg-transparent hover:bg-sky-50 dark:hover:bg-sky-950/30 text-sky-700 dark:text-sky-300 border border-dashed border-sky-500/80 dark:border-sky-400/60 hover:border-sky-600 dark:hover:border-sky-300 transition active:scale-[0.99]"
          >
            <span className="flex items-center gap-2">
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>{creating ? 'Đang khởi tạo...' : 'Phiên mới'}</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 transition-transform text-sky-600 dark:text-sky-400 ${dropdownOpen ? 'rotate-180' : ''
                }`}
            />
          </button>

          {dropdownOpen && (
            <div className="absolute left-3.5 right-3.5 top-[76px] z-50 rounded-2xl bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              <button
                onClick={() => handleStartCreate('CONFIG_LOOKUP')}
                className="w-full flex items-start gap-3 p-3 text-left hover:bg-sky-50/70 dark:hover:bg-slate-800/60 transition border-b border-slate-100 dark:border-slate-800"
              >
                <div className="p-2 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5 border border-sky-500/20">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Tra cứu Cấu hình
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                    Hỏi đáp nhanh lệnh Cisco IOS
                  </div>
                </div>
              </button>

              <button
                onClick={() => handleStartCreate('TROUBLESHOOTING')}
                className="w-full flex items-start gap-3 p-3 text-left hover:bg-amber-50/70 dark:hover:bg-slate-800/60 transition"
              >
                <div className="p-2 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 border border-amber-500/20">
                  <Wrench className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Chẩn đoán Sự cố 7 bước
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                    Quy trình 4 Pha khoanh vùng lỗi
                  </div>
                </div>
              </button>
            </div>
          )}
        </div>

        {/* Conversation History List Header */}
        <div className="px-3.5 pt-3 pb-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <span>Lịch sử phiên hội thoại</span>
          <span className="px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-semibold border border-slate-200 dark:border-slate-700">
            {conversations.length}
          </span>
        </div>

        {/* Conversation Items */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1 space-y-1">
          {loading ? (
            <div className="space-y-2 p-2">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                />
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="text-center py-10 px-4 text-slate-500 dark:text-slate-400 text-xs space-y-2">
              <MessageSquarePlus className="w-8 h-8 mx-auto text-sky-600 dark:text-sky-400 opacity-80" />
              <p className="font-semibold text-slate-700 dark:text-slate-300">Chưa có phiên hội thoại nào.</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Bấm <strong>"+ Phiên mới"</strong> ở trên để bắt đầu tra cứu hoặc chẩn đoán sự cố mạng.
              </p>
            </div>
          ) : (
            conversations.map((conv) => {
              const isActive = conv.conversation_id === activeId;
              const isEditing = editingId === conv.conversation_id;
              const isTroubleshoot = conv.session_type === 'TROUBLESHOOTING';

              return (
                <div
                  key={conv.conversation_id}
                  onClick={() => !isEditing && handleSelectConv(conv)}
                  onDoubleClick={() => startEditing(conv)}
                  className={`group relative flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl cursor-pointer transition border text-left ${isActive
                    ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-300 dark:border-sky-500/50 shadow-xs font-bold'
                    : 'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 border-transparent text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
                    }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div
                      className={`p-1.5 rounded-lg shrink-0 border ${isActive
                        ? 'bg-sky-600 text-white border-sky-500 shadow-xs'
                        : isTroubleshoot
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                          : 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20'
                        }`}
                      title={
                        isTroubleshoot
                          ? 'Phiên Chẩn đoán Sự cố 7 bước'
                          : 'Phiên Tra cứu Cấu hình'
                      }
                    >
                      {isTroubleshoot ? (
                        <Wrench className="w-3.5 h-3.5" />
                      ) : (
                        <BookOpen className="w-3.5 h-3.5" />
                      )}
                    </div>

                    {isEditing ? (
                      <div
                        className="flex items-center gap-1 flex-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter')
                              submitRename(conv.conversation_id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          autoFocus
                          className="w-full px-2 py-1 text-xs rounded bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-sky-500 focus:outline-none"
                        />
                        <button
                          onClick={() => submitRename(conv.conversation_id)}
                          className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-500"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => setEditingId(null)}
                          className="p-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-white hover:bg-slate-300 dark:hover:bg-slate-600"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                          <span className={`truncate ${isActive ? 'text-sky-900 dark:text-sky-100 font-bold' : 'text-slate-800 dark:text-slate-200'}`}>
                            {conv.title}
                          </span>
                          {conv.status === 'CLOSED' && (
                            <span title="Phiên đã hoàn tất (CLOSED)">
                              <Lock className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400 opacity-90" />
                            </span>
                          )}
                        </div>
                        <div
                          className={`text-[10px] truncate mt-0.5 ${isActive ? 'text-sky-700 dark:text-sky-300 font-medium' : 'text-slate-500 dark:text-slate-400'
                            }`}
                        >
                          {isTroubleshoot ? 'Sự cố 7 bước' : 'Tra cứu'} •{' '}
                          {new Date(conv.updated_at).toLocaleDateString('vi-VN')}
                        </div>
                      </div>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        onClick={(e) => startEditing(conv, e)}
                        title="Đổi tên phiên"
                        className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onRequestDelete(conv);
                        }}
                        title="Xóa phiên"
                        className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/20"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </>
  );
};

