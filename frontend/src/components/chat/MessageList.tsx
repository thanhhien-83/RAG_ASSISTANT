import React, { useEffect, useRef, useState } from 'react';
import { Bot, Sparkles, Clock } from 'lucide-react';
import { Citation, FeedbackRating, Message } from '../../types';
import { MessageItem } from './MessageItem';

interface MessageListProps {
  messages: Message[];
  aiLoading: boolean;
  streamingMessageId: number | null;
  executedPlanIds?: number[];
  onTogglePlan?: (actionId: number) => void;
  isReadOnly?: boolean;
  onOpenCitations: (citations: Citation[], initialIndex?: number) => void;
  onFeedbackUpdated?: (
    messageId: number,
    rating: FeedbackRating,
    comment?: string,
  ) => void;
}

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  aiLoading,
  streamingMessageId,
  executedPlanIds = [],
  onTogglePlan,
  isReadOnly = false,
  onOpenCitations,
  onFeedbackUpdated,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number>(0);

  useEffect(() => {
    if (!aiLoading) {
      setElapsedMs(0);
      return;
    }
    const start = performance.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Math.round(performance.now() - start));
    }, 100);
    return () => window.clearInterval(timer);
  }, [aiLoading]);

  const prevMessageCountRef = useRef<number>(0);
  const prevLastMessageIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const count = messages.length;
    const lastId = count > 0 ? messages[count - 1].message_id : null;
    const isNewMessageAdded =
      count > prevMessageCountRef.current ||
      (lastId !== null && lastId !== prevLastMessageIdRef.current);

    prevMessageCountRef.current = count;
    prevLastMessageIdRef.current = lastId;

    if (streamingMessageId !== null) {
      // Khi đang sinh câu trả lời: bám đáy mượt mà tức thì
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    } else if (isNewMessageAdded || aiLoading) {
      // Chỉ tự động cuộn xuống đáy khi thực sự có tin nhắn mới hoặc bắt đầu chờ AI trả lời
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, aiLoading, streamingMessageId]);

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-y-auto px-4 lg:px-8 pt-5 pb-20 space-y-5"
    >
      {messages.length === 0 && !aiLoading ? (
        <div className="max-w-xl mx-auto my-12 p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 text-center space-y-3 shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-sky-600 to-cyan-500 text-white flex items-center justify-center mx-auto shadow-sm">
            <Sparkles className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
            Trợ lý Quản trị Mạng sẵn sàng
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Nhập câu hỏi cấu hình Cisco IOS (OSPF, VLAN, ACL, NAT...) hoặc mô tả triệu chứng lỗi mạng ở khung bên dưới để hệ thống truy xuất tri thức và sinh hướng dẫn kèm trích dẫn PDF chính xác.
          </p>
        </div>
      ) : (
        messages.map((msg) => (
          <MessageItem
            key={msg.message_id}
            message={msg}
            isStreaming={streamingMessageId === msg.message_id}
            executedPlanIds={executedPlanIds}
            onTogglePlan={onTogglePlan}
            isReadOnly={isReadOnly}
            onOpenCitations={onOpenCitations}
            onFeedbackUpdated={onFeedbackUpdated}
          />
        ))
      )}

      {/* Loading Skeleton khi chờ AI xử lý */}
      {aiLoading && (
        <div className="flex items-start gap-3.5 animate-pulse">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-sky-600 to-cyan-500 flex items-center justify-center shrink-0 shadow-sm">
            <Bot className="w-5 h-5 text-white animate-spin" />
          </div>
          <div className="max-w-2xl w-full rounded-2xl p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
              <div className="flex items-center gap-2.5">
                <div className="w-3.5 h-3.5 border-2 border-sky-600 dark:border-sky-400 border-t-transparent rounded-full animate-spin" />
                <span>
                  Hệ thống đang truy xuất véc-tơ tri thức và phân tích phản hồi...
                </span>
              </div>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                <Clock className="w-3 h-3" />
                <span>{(elapsedMs / 1000).toFixed(1)}s</span>
              </span>
            </div>
            <div className="space-y-2">
              <div className="h-3 bg-slate-200 dark:bg-slate-800 rounded w-5/6" />
              <div className="h-3 bg-slate-200 dark:bg-slate-800 rounded w-4/6" />
              <div className="h-3 bg-slate-200 dark:bg-slate-800 rounded w-3/6" />
            </div>
          </div>
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  );
};

