import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot,
  User as UserIcon,
  ThumbsUp,
  ThumbsDown,
  BookOpen,
  Layers,
  ShieldAlert,
  Send,
  FileText,
  Highlighter,
  Clock,
  ChevronDown,
  ChevronUp,
  CheckSquare,
  Square,
} from 'lucide-react';
import {
  Citation,
  FeedbackRating,
  Message,
  RemediationAction,
} from '../../types';
import { CliBlock } from './CliBlock';
import { feedbackApi } from '../../api/feedback.api';
import { useTheme } from '../../context/ThemeContext';

interface MessageItemProps {
  message: Message;
  executedPlanIds?: number[];
  onTogglePlan?: (actionId: number) => void;
  isReadOnly?: boolean;
  onOpenCitations: (citations: Citation[], initialIndex?: number) => void;
  onFeedbackUpdated?: (
    messageId: number,
    rating: FeedbackRating,
    comment?: string,
  ) => void;
  isStreaming?: boolean;
}

export const MessageItem = React.memo<MessageItemProps>(({
  message,
  executedPlanIds = [],
  onTogglePlan,
  isReadOnly = false,
  onOpenCitations,
  onFeedbackUpdated,
  isStreaming = false,
}) => {
  const isUser = message.sender === 'USER';
  const { showToast } = useTheme();
  const [remediationListOpen, setRemediationListOpen] = useState(true);

  const [rating, setRating] = useState<FeedbackRating | null>(
    message.feedback?.rating || null,
  );
  const [commentPopupOpen, setCommentPopupOpen] = useState(false);
  const [pendingRating, setPendingRating] = useState<FeedbackRating>('LIKE');
  const [commentText, setCommentText] = useState(
    message.feedback?.comment || '',
  );
  const [submittingFb, setSubmittingFb] = useState(false);

  const citations = message.citations || [];

  const responseTimeMs = useMemo<number | null>(() => {
    if (isUser) return null;
    if (
      typeof message.execution_time_ms === 'number' &&
      message.execution_time_ms > 0
    ) {
      return Math.round(message.execution_time_ms);
    }
    if (
      message.content_bonus &&
      !Number.isNaN(Number(message.content_bonus))
    ) {
      const parsed = Number(message.content_bonus);
      if (parsed > 0) return Math.round(parsed);
    }
    return null;
  }, [isUser, message.execution_time_ms, message.content_bonus]);

  const parsedRemediationPlans = useMemo<RemediationAction[]>(() => {
    if (!message.remediation_plans) return [];
    try {
      const parsed = JSON.parse(message.remediation_plans);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [message.remediation_plans]);

  const handleFeedbackClick = (selectedRating: FeedbackRating) => {
    setPendingRating(selectedRating);
    setCommentPopupOpen(true);
  };

  const submitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.message_id || message.message_id < 0) return;

    setSubmittingFb(true);
    try {
      await feedbackApi.submitFeedback({
        messageId: message.message_id,
        rating: pendingRating,
        comment: commentText.trim() || undefined,
      });
      setRating(pendingRating);
      setCommentPopupOpen(false);
      onFeedbackUpdated?.(
        message.message_id,
        pendingRating,
        commentText.trim() || undefined,
      );
      showToast(
        `Đã ghi nhận đánh giá ${pendingRating === 'LIKE' ? 'Hữu ích (LIKE)' : 'Chưa tốt (DISLIKE)'
        }!`,
        'success',
      );
    } catch {
      showToast('Không thể gửi đánh giá. Vui lòng thử lại.', 'error');
    } finally {
      setSubmittingFb(false);
    }
  };

  return (
    <div
      className={`flex gap-3.5 ${isUser ? 'justify-end' : 'justify-start'
        } group`}
    >
      {!isUser && (
        <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-sky-600 to-cyan-500 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
          <Bot className="w-5 h-5 text-white" />
        </div>
      )}

      <div
        className={`max-w-3xl w-full rounded-2xl p-4 shadow-sm border ${isUser
          ? 'max-w-xl bg-sky-600 dark:bg-sky-600 text-white border-transparent'
          : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200/80 dark:border-slate-800/90'
          }`}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
          <span
            className={`font-semibold ${isUser
              ? 'text-sky-100'
              : 'text-sky-600 dark:text-sky-400 font-bold'
              }`}
          >
            {isUser ? 'Bạn' : 'Trợ lý Quản trị mạng'}
          </span>
          <div className="flex items-center gap-2">
            {!isUser && responseTimeMs !== null && (
              <span
                title={`Thời gian phản hồi cho tin nhắn này: ${responseTimeMs} ms`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25"
              >
                <Clock className="w-3 h-3 shrink-0" />
                <span>
                  {(responseTimeMs / 1000).toFixed(2)}s ({responseTimeMs.toLocaleString('vi-VN')} ms)
                </span>
              </span>
            )}
            <span
              className={`text-[11px] ${isUser ? 'text-sky-100/70' : 'text-slate-400 dark:text-slate-500'
                }`}
            >
              {message.created_at
                ? new Date(message.created_at).toLocaleTimeString('vi-VN', {
                  hour: '2-digit',
                  minute: '2-digit',
                })
                : 'Vừa xong'}
            </span>
          </div>
        </div>

        {/* Structured OSI Diagnosis / Root Cause Banner (Troubleshooting) */}
        {!isUser && message.diagnosis && (
          <div className="mb-3 p-3 rounded-xl bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/30 dark:border-amber-500/40 text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-400">
              <Layers className="w-4 h-4 shrink-0" />
              <span>Chẩn đoán Phân tầng OSI / Nguyên nhân Gốc rễ (Root Cause):</span>
            </div>
            <p className="text-slate-800 dark:text-slate-200 leading-relaxed font-medium">
              {message.diagnosis}
            </p>
          </div>
        )}

        {/* Main Markdown Content */}
        <div
          className={`max-w-none leading-relaxed text-sm ${isUser
            ? 'text-white'
            : 'text-slate-800 dark:text-slate-100'
            }`}
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              h1({ children }) {
                return (
                  <h1 className="text-base font-bold mt-3 mb-2 first:mt-0 text-slate-900 dark:text-slate-100">
                    {children}
                  </h1>
                );
              },
              h2({ children }) {
                return (
                  <h2 className="text-[15px] font-bold mt-4 mb-2 pb-1 first:mt-0 border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
                    {children}
                  </h2>
                );
              },
              h3({ children }) {
                return (
                  <h3 className="text-sm font-bold mt-4 mb-1.5 pb-1 first:mt-0 border-b border-slate-200 dark:border-slate-800 text-sky-700 dark:text-sky-400">
                    {children}
                  </h3>
                );
              },
              h4({ children }) {
                return (
                  <h4 className="text-sm font-semibold mt-3 mb-1 first:mt-0 text-slate-800 dark:text-slate-200">
                    {children}
                  </h4>
                );
              },
              p({ children }) {
                return <p className="my-2 first:mt-0 last:mb-0 leading-relaxed">{children}</p>;
              },
              ul({ children }) {
                return <ul className="my-2 pl-5 list-disc space-y-1.5">{children}</ul>;
              },
              ol({ children }) {
                return <ol className="my-2 pl-5 list-decimal space-y-1.5">{children}</ol>;
              },
              li({ children }) {
                return <li className="leading-relaxed">{children}</li>;
              },
              strong({ children }) {
                return (
                  <strong className={isUser ? 'font-bold text-white' : 'font-bold text-slate-900 dark:text-white'}>
                    {children}
                  </strong>
                );
              },
              blockquote({ children }) {
                return (
                  <blockquote className="my-2.5 pl-3 border-l-4 border-sky-500 dark:border-sky-400 bg-sky-50/40 dark:bg-sky-950/20 py-1 italic text-slate-600 dark:text-slate-300">
                    {children}
                  </blockquote>
                );
              },
              hr() {
                return <hr className="my-3 border-slate-200 dark:border-slate-800" />;
              },
              table({ children }) {
                return (
                  <div className="my-3 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs border-collapse">{children}</table>
                  </div>
                );
              },
              thead({ children }) {
                return (
                  <thead className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold">
                    {children}
                  </thead>
                );
              },
              th({ children }) {
                return <th className="p-2 border-b border-slate-200 dark:border-slate-800">{children}</th>;
              },
              td({ children }) {
                return <td className="p-2 border-b border-slate-100 dark:border-slate-800/70 align-top">{children}</td>;
              },
              pre({ children }) {
                return <div className="my-2">{children}</div>;
              },
              code({ className, children, ...props }) {
                const rawCode = String(children).replace(/\n$/, '');
                const isMultiLine = rawCode.includes('\n') || className;
                if (!isUser && isMultiLine) {
                  return (
                    <CliBlock
                      code={rawCode}
                      label={
                        className?.replace('language-', '').toUpperCase() ||
                        'CISCO IOS CLI'
                      }
                    />
                  );
                }
                return (
                  <code
                    className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-sky-700 dark:text-sky-300 font-mono text-xs border border-slate-200/50 dark:border-slate-700/50"
                    {...props}
                  >
                    {children}
                  </code>
                );
              },
            }}
          >
            {message.content}
          </ReactMarkdown>
          {isStreaming && (
            <span className="inline-block w-2 h-4 ml-1 align-middle bg-sky-500 animate-pulse" />
          )}
        </div>

        {/* Dedicated CLI Commands Block (Troubleshooting Phase 2) */}
        {!isUser && message.cli_commands && (
          <div className="mt-3">
            <CliBlock
              code={message.cli_commands}
              label="Bước 4: Tập lệnh Kiểm tra An toàn (show / ping / traceroute)"
            />
          </div>
        )}

        {/* Structured Remediation Plans Collapsible List (Troubleshooting Phase 3 / Step 6) */}
        {!isUser && parsedRemediationPlans.length > 0 && (
          <div className="mt-3.5 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50/50 dark:bg-slate-900/50">
            <button
              type="button"
              onClick={() => setRemediationListOpen((o) => !o)}
              className="w-full px-3.5 py-2.5 bg-slate-100/90 dark:bg-slate-800/80 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs font-bold text-sky-700 dark:text-sky-400 transition"
            >
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                <span className="truncate">
                  Bước 6: Danh sách Phương án Khắc phục & Rollback ({parsedRemediationPlans.length} phương án)
                </span>
              </div>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold shrink-0">
                <span>{remediationListOpen ? 'Thu gọn' : 'Mở danh sách'}</span>
                {remediationListOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </span>
            </button>

            {remediationListOpen && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {parsedRemediationPlans.map((plan) => {
                  const isExecuted = executedPlanIds.includes(plan.action_id);
                  return (
                    <div
                      key={plan.action_id}
                      className={`p-3 text-xs space-y-2 transition-colors ${
                        isExecuted
                          ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                          : 'bg-white dark:bg-slate-900/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <button
                            type="button"
                            disabled={isReadOnly}
                            onClick={() => {
                              if (!isReadOnly) onTogglePlan?.(plan.action_id);
                            }}
                            title={
                              isReadOnly
                                ? 'Phiên đã đóng (CLOSED) — Chỉ xem, không thể thay đổi phương án'
                                : 'Đánh dấu đã thực hiện phương án này'
                            }
                            className={`mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border transition shrink-0 ${
                              isExecuted
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-slate-100 dark:bg-slate-800 text-sky-700 dark:text-sky-400 border-slate-300 dark:border-slate-700'
                            } ${
                              isReadOnly
                                ? 'cursor-default opacity-85'
                                : isExecuted
                                  ? 'hover:bg-emerald-700'
                                  : 'hover:border-sky-500'
                            }`}
                          >
                            {isExecuted ? (
                              <CheckSquare className="w-3.5 h-3.5" />
                            ) : (
                              <Square className="w-3.5 h-3.5" />
                            )}
                            <span>PA #{plan.action_id}</span>
                          </button>
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {plan.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {plan.priority}
                              {isExecuted && (
                                <span className="ml-2 text-emerald-600 dark:text-emerald-400 font-semibold">
                                  • Đã thực hiện (Đã lưu)
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                            plan.risk_level?.toLowerCase().includes('cao') ||
                            plan.risk_level?.toLowerCase().includes('high')
                              ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20'
                              : plan.risk_level?.toLowerCase().includes('vừa') ||
                                  plan.risk_level?.toLowerCase().includes('trung') ||
                                  plan.risk_level?.toLowerCase().includes('medium')
                                ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20'
                                : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20'
                          }`}
                        >
                          Rủi ro: {plan.risk_level}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <CliBlock
                          code={plan.cli_commands}
                          label={`Lệnh thực thi PA #${plan.action_id}`}
                        />
                        {plan.rollback_commands && (
                          <CliBlock
                            code={plan.rollback_commands}
                            label={`Lệnh hoàn tác (Rollback) PA #${plan.action_id}`}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Danh sách các tệp PDF trích xuất trực tiếp (bấm để mở ngay đúng file & đoạn highlight) */}
        {!isUser && !isStreaming && citations.length > 0 && (
          <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-sky-700 dark:text-sky-400">
              <Highlighter className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>
                Tài liệu PDF nguồn trong thư mục knowledge (Bấm để mở đúng file, nhảy tới trang & tô sáng đoạn trích xuất):
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {citations.map((cit, idx) => (
                <button
                  key={cit.citation_id || `${cit.chunk_id}_${idx}`}
                  type="button"
                  onClick={() => onOpenCitations(citations, idx)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:border-sky-500 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50/50 dark:hover:bg-slate-800 transition shadow-sm"
                >
                  <FileText className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span className="font-bold">#{idx + 1}</span>
                  <span className="truncate max-w-[200px]">{cit.source_file}</span>
                  <span className="px-1.5 py-0.5 rounded bg-sky-600 dark:bg-sky-500 text-white text-[10px] font-bold">
                    Trang {cit.page_number}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Footer Actions for Assistant Messages: Citations Badge + Like/Dislike */}
        {!isUser && !isStreaming && (
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            {/* Citations Drawer Button */}
            <button
              type="button"
              onClick={() => onOpenCitations(citations, 0)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60 hover:bg-sky-100 dark:hover:bg-sky-900/40 transition"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Mở File PDF & Highlight đoạn trích xuất</span>
              <span className="px-1.5 py-0.2 rounded-full text-[11px] font-bold bg-sky-600 dark:bg-sky-500 text-white">
                {citations.length}
              </span>
            </button>

            {/* Like / Dislike Buttons */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleFeedbackClick('LIKE')}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${rating === 'LIKE'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-emerald-500 hover:text-emerald-600'
                  }`}
              >
                <ThumbsUp className="w-3.5 h-3.5" />
                <span>Hữu ích</span>
              </button>

              <button
                type="button"
                onClick={() => handleFeedbackClick('DISLIKE')}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${rating === 'DISLIKE'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-rose-500 hover:text-rose-500'
                  }`}
              >
                <ThumbsDown className="w-3.5 h-3.5" />
                <span>Chưa tốt</span>
              </button>
            </div>
          </div>
        )}

        {/* Quick Feedback Comment Popup */}
        {!isUser && commentPopupOpen && (
          <form
            onSubmit={submitFeedback}
            className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2"
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-200">
              Gửi đánh giá ({pendingRating === 'LIKE' ? '👍 Hữu ích' : '👎 Chưa tốt'}):
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Nhập nhận xét nhanh về câu trả lời của AI (tùy chọn)..."
                className="flex-1 px-3 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={submittingFb}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50 transition"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submittingFb ? 'Đang gửi...' : 'Gửi'}</span>
              </button>
              <button
                type="button"
                onClick={() => setCommentPopupOpen(false)}
                className="px-2.5 py-1.5 rounded-lg text-xs border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Đóng
              </button>
            </div>
          </form>
        )}
      </div>

      {isUser && (
        <div className="w-9 h-9 rounded-xl bg-slate-800 dark:bg-slate-700 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
          <UserIcon className="w-5 h-5" />
        </div>
      )}
    </div>
  );
});

