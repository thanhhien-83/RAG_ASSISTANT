import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Send,
  BookOpen,
  Wrench,
  CheckSquare,
  Square,
  Lock,
  Sparkles,
  PanelLeft,
  ChevronDown,
  ChevronUp,
  ListChecks,
} from 'lucide-react';
import {
  Citation,
  Conversation,
  FeedbackRating,
  Message,
  RemediationAction,
  SessionType,
} from '../types';
import { chatApi } from '../api/chat.api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { Sidebar } from '../components/common/Sidebar';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { MessageList } from '../components/chat/MessageList';
import { CitationPanel } from '../components/chat/CitationPanel';
import { TroubleshootStepper } from '../components/chat/TroubleshootStepper';

export const ChatPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useTheme();
  const currentUserId = user?.user_id || 1;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingSidebar, setLoadingSidebar] = useState<boolean>(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(true);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [streamingMessageId, setStreamingMessageId] = useState<number | null>(
    null,
  );

  // Citation Drawer
  const [citationDrawerOpen, setCitationDrawerOpen] = useState<boolean>(false);
  const [selectedCitations, setSelectedCitations] = useState<Citation[]>([]);
  const [selectedCitationIndex, setSelectedCitationIndex] = useState<number>(0);

  // Delete Modal
  const [convToDelete, setConvToDelete] = useState<Conversation | null>(null);
  const [deletingConv, setDeletingConv] = useState<boolean>(false);

  // Inputs for CONFIG_LOOKUP
  const [queryInput, setQueryInput] = useState<string>('');
  const queryInputRef = useRef<HTMLTextAreaElement>(null);

  // Inputs for TROUBLESHOOTING (4 Phases + Multi-cycle loop Bước 4 -> 5 -> 6 -> 7)
  const [currentPhase, setCurrentPhase] = useState<1 | 2 | 3 | 4>(1);
  const [sessionSymptom, setSessionSymptom] = useState<string>('');
  const [symptomInput, setSymptomInput] = useState<string>('');
  const symptomInputRef = useRef<HTMLTextAreaElement>(null);
  const [additionalContextInput, setAdditionalContextInput] =
    useState<string>('');
  const additionalContextInputRef = useRef<HTMLTextAreaElement>(null);
  const [checkOutputInput, setCheckOutputInput] = useState<string>('');
  const checkOutputInputRef = useRef<HTMLTextAreaElement>(null);
  const [remediationResultsInput, setRemediationResultsInput] =
    useState<string>('');
  const remediationResultsInputRef = useRef<HTMLTextAreaElement>(null);
  const [checkedPlanIds, setCheckedPlanIds] = useState<number[]>([]);
  const [cycleCount, setCycleCount] = useState<number>(1);
  const [totalStepsExecuted, setTotalStepsExecuted] = useState<number>(0);
  const [planListOpen, setPlanListOpen] = useState<boolean>(false);

  const isTroubleshootClosed =
    activeConv?.session_type === 'TROUBLESHOOTING' &&
    activeConv.status === 'CLOSED';

  // Reset textarea heights on conversation switch
  useEffect(() => {
    if (queryInputRef.current) queryInputRef.current.style.height = 'auto';
    if (symptomInputRef.current) symptomInputRef.current.style.height = 'auto';
    if (additionalContextInputRef.current)
      additionalContextInputRef.current.style.height = 'auto';
    if (checkOutputInputRef.current)
      checkOutputInputRef.current.style.height = 'auto';
    if (remediationResultsInputRef.current)
      remediationResultsInputRef.current.style.height = 'auto';
  }, [activeConv?.conversation_id]);

  // Handle textarea change with auto-grow up to 3 lines (max 88px)
  const handleQueryChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setQueryInput(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 88)}px`;
  };

  const handleQueryKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (queryInput.trim() && !aiLoading && streamingMessageId === null) {
        handleSendQuery(e);
      }
    }
  };

  // Load conversations list for current user
  const fetchConversations = useCallback(async () => {
    setLoadingSidebar(true);
    try {
      const list = await chatApi.getConversations(currentUserId);
      setConversations(list);
      if (list.length > 0 && !activeConv) {
        setActiveConv(list[0]);
      }
    } catch {
      showToast('Không thể tải danh sách phiên hội thoại.', 'error');
    } finally {
      setLoadingSidebar(false);
    }
  }, [currentUserId]);

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations]);

  // Load messages when activeConv changes
  const loadConversationDetail = useCallback(
    async (convId: number) => {
      try {
        const res = await chatApi.getConversationMessages(convId);
        setActiveConv(res.conversation);
        setMessages(res.messages);

        // Suy luận pha hiện tại, vòng chẩn đoán và khôi phục các phương án đã tích chọn từ file lưu trữ
        if (res.conversation.session_type === 'TROUBLESHOOTING') {
          let validSymptom = res.troubleshoot_state?.symptom || '';
          let lastValidAssistantPhase: 0 | 1 | 2 | 3 = 0;
          let stepsCounter = 0;
          let batchCount = 0;

          for (let i = 0; i < res.messages.length; i++) {
            const msg = res.messages[i];
            if (msg.sender !== 'ASSISTANT') continue;

            const prevUserMsg =
              i > 0 && res.messages[i - 1].sender === 'USER'
                ? res.messages[i - 1]
                : null;

            const isValidStep = Boolean(
              msg.diagnosis || msg.cli_commands || msg.remediation_plans,
            );
            if (!isValidStep) continue;

            if (
              !validSymptom &&
              prevUserMsg?.content &&
              !prevUserMsg.content.startsWith('[')
            ) {
              validSymptom = prevUserMsg.content;
            }

            if (
              msg.remediation_plans !== null &&
              msg.remediation_plans !== undefined
            ) {
              batchCount += 1;
              stepsCounter += 2;
              lastValidAssistantPhase = 3; // Vừa xong Bước 6 -> Tiếp theo là Bước 7 (Phase 4)
            } else if (msg.cli_commands) {
              stepsCounter += 2;
              lastValidAssistantPhase = 2; // Vừa xong Bước 4 (hoặc quay vòng Bước 4 từ Bước 7) -> Tiếp theo là Bước 5 (Phase 3)
            } else if (msg.diagnosis) {
              stepsCounter += 2;
              lastValidAssistantPhase = 1; // Vừa xong Bước 2 -> Tiếp theo là Bước 3 (Phase 2)
            }
          }

          setSessionSymptom(validSymptom);
          setSymptomInput('');
          setAdditionalContextInput('');
          setCheckOutputInput('');
          setRemediationResultsInput('');

          const restoredCheckedIds =
            res.troubleshoot_state?.checked_plan_ids || [];
          setCheckedPlanIds(restoredCheckedIds);
          setCycleCount(
            res.troubleshoot_state?.current_cycle || Math.max(1, batchCount),
          );
          setTotalStepsExecuted(
            res.troubleshoot_state?.total_steps_executed ??
            (res.conversation.status === 'CLOSED'
              ? Math.max(7, stepsCounter + 1)
              : stepsCounter),
          );

          if (res.conversation.status === 'CLOSED') {
            setCurrentPhase(4);
          } else {
            const nextPhase = Math.min(
              4,
              lastValidAssistantPhase + 1,
            ) as 1 | 2 | 3 | 4;
            setCurrentPhase(nextPhase);
          }
        }
      } catch {
        showToast('Không thể tải lịch sử tin nhắn của phiên.', 'error');
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (activeConv?.conversation_id) {
      loadConversationDetail(activeConv.conversation_id);
    } else {
      setMessages([]);
    }
  }, [activeConv?.conversation_id, loadConversationDetail]);

  // Tổng hợp toàn bộ các phương án khắc phục đã sinh ra qua các vòng chẩn đoán trong phiên
  const allRemediationPlans = useMemo<
    Array<RemediationAction & { cycle: number }>
  >(() => {
    const result: Array<RemediationAction & { cycle: number }> = [];
    const seen = new Set<number>();
    let batchIdx = 0;
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      if (msg.sender === 'ASSISTANT' && msg.remediation_plans) {
        batchIdx += 1;
        try {
          const parsed = JSON.parse(msg.remediation_plans);
          if (Array.isArray(parsed)) {
            for (const p of parsed) {
              const aid = Number(p.action_id);
              if (!Number.isNaN(aid) && aid > 0 && !seen.has(aid)) {
                seen.add(aid);
                result.push({
                  ...p,
                  action_id: aid,
                  cycle: batchIdx,
                });
              }
            }
          }
        } catch {
          // ignore
        }
      }
    }
    return result;
  }, [messages]);

  // Create new conversation
  const handleCreateConversation = async (
    sessionType: SessionType,
    customTitle?: string,
  ) => {
    try {
      const created = await chatApi.createConversation({
        title:
          customTitle ||
          (sessionType === 'CONFIG_LOOKUP'
            ? 'Tra cứu cấu hình mới'
            : 'Chẩn đoán sự cố mạng mới'),
        sessionType,
        user_id: currentUserId,
      });
      setConversations((prev) => [created, ...prev]);
      setActiveConv(created);
      setMessages([]);
      setCurrentPhase(1);
      setSessionSymptom('');
      setSymptomInput('');
      setAdditionalContextInput('');
      setCheckOutputInput('');
      setRemediationResultsInput('');
      setCheckedPlanIds([]);
      setCycleCount(1);
      setTotalStepsExecuted(0);
      setPlanListOpen(false);
      showToast('Đã khởi tạo phiên làm việc mới!', 'success');
    } catch {
      showToast('Lỗi khi tạo phiên hội thoại mới.', 'error');
    }
  };

  // Rename conversation
  const handleRenameConversation = async (
    conversationId: number,
    newTitle: string,
  ) => {
    try {
      const updated = await chatApi.updateConversationTitle(
        conversationId,
        newTitle,
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.conversation_id === conversationId
            ? { ...c, title: updated.title, updated_at: updated.updated_at }
            : c,
        ),
      );
      if (activeConv?.conversation_id === conversationId) {
        setActiveConv((prev) =>
          prev ? { ...prev, title: updated.title } : null,
        );
      }
      showToast('Đã cập nhật tên phiên hội thoại.', 'success');
    } catch {
      showToast('Không thể đổi tên phiên hội thoại.', 'error');
    }
  };

  // Delete conversation
  const handleConfirmDeleteConversation = async () => {
    if (!convToDelete) return;
    setDeletingConv(true);
    try {
      await chatApi.deleteConversation(
        convToDelete.conversation_id,
        currentUserId,
      );
      const remaining = conversations.filter(
        (c) => c.conversation_id !== convToDelete.conversation_id,
      );
      setConversations(remaining);
      if (activeConv?.conversation_id === convToDelete.conversation_id) {
        setActiveConv(remaining[0] || null);
      }
      setConvToDelete(null);
      showToast('Đã xóa phiên hội thoại thành công.', 'success');
    } catch {
      showToast('Bạn không có quyền xóa phiên này hoặc có lỗi xảy ra.', 'error');
    } finally {
      setDeletingConv(false);
    }
  };

  // Submit CONFIG_LOOKUP Query with SSE streaming effect
  const handleSendQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = queryInput.trim();
    if (!trimmed || aiLoading) return;

    let targetConv = activeConv;
    if (!targetConv) {
      targetConv = await chatApi.createConversation({
        title: trimmed.slice(0, 48),
        sessionType: 'CONFIG_LOOKUP',
        user_id: currentUserId,
      });
      setConversations((prev) => [targetConv!, ...prev]);
      setActiveConv(targetConv);
    }

    setQueryInput('');
    if (queryInputRef.current) {
      queryInputRef.current.style.height = 'auto';
    }
    setAiLoading(true);

    const tempUserMsgId = -Date.now();
    const tempAssistantMsgId = -(Date.now() + 1);
    const clientStartTime = performance.now();

    const optimisticUserMsg: Message = {
      message_id: tempUserMsgId,
      conversation_id: targetConv.conversation_id,
      sender: 'USER',
      content: trimmed,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      await chatApi.queryKnowledgeSSE(targetConv.conversation_id, trimmed, {
        onMeta: (meta) => {
          setAiLoading(false);
          setStreamingMessageId(tempAssistantMsgId);
          const metaExecMs =
            meta.execution_time_ms ||
            Math.round(performance.now() - clientStartTime);
          setMessages((prev) => [
            ...prev.map((m) =>
              m.message_id === tempUserMsgId ? meta.user_message : m,
            ),
            {
              message_id: tempAssistantMsgId,
              conversation_id: targetConv!.conversation_id,
              sender: 'ASSISTANT',
              content: '',
              created_at: new Date().toISOString(),
              execution_time_ms: metaExecMs,
              citations: [],
            },
          ]);
        },
        onToken: (tokenChunk) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.message_id === tempAssistantMsgId
                ? { ...m, content: m.content + tokenChunk }
                : m,
            ),
          );
        },
        onDone: (finalResult) => {
          setStreamingMessageId(null);
          setAiLoading(false);
          const resolvedExecMs =
            finalResult.execution_time_ms ||
            finalResult.assistant_message.execution_time_ms ||
            Math.round(performance.now() - clientStartTime);
          setMessages((prev) =>
            prev.map((m) =>
              m.message_id === tempAssistantMsgId
                ? {
                  ...finalResult.assistant_message,
                  execution_time_ms: resolvedExecMs,
                }
                : m,
            ),
          );
          if (finalResult.assistant_message.citations?.length) {
            setSelectedCitations(finalResult.assistant_message.citations);
          }
        },
        onError: (errMsg) => {
          setStreamingMessageId(null);
          setAiLoading(false);
          showToast(errMsg || 'Lỗi khi truy vấn AI Engine.', 'error');
        },
      });
    } catch {
      setStreamingMessageId(null);
      setAiLoading(false);
      showToast('Không thể kết nối tới Backend / AI Engine.', 'error');
    }
  };

  // Display Troubleshooting response immediately without artificial word-by-word delay
  const streamAssistantMessageInPlace = async (finalAssistantMsg: Message) => {
    setMessages((prev) => [...prev, finalAssistantMsg]);
    setStreamingMessageId(null);
  };

  // Submit TROUBLESHOOTING Phase
  const handleSendTroubleshoot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || aiLoading || isTroubleshootClosed) return;

    const effectiveSymptom =
      currentPhase === 1
        ? symptomInput.trim()
        : (sessionSymptom || symptomInput).trim();

    if (!effectiveSymptom) {
      showToast('Vui lòng nhập triệu chứng sự cố mạng ở Bước 1.', 'error');
      return;
    }

    const currentAdditional = additionalContextInput.trim();
    const currentCheckOut = checkOutputInput.trim();
    const currentRemediationNote = remediationResultsInput.trim();

    if (currentPhase === 2 && !currentAdditional) return;
    if (currentPhase === 3 && !currentCheckOut) return;
    if (currentPhase === 4 && !currentRemediationNote) return;

    // Reset ngay lập tức ô nhập câu hỏi về trống sau khi gửi
    if (currentPhase === 1) {
      setSessionSymptom(effectiveSymptom);
      setSymptomInput('');
      if (symptomInputRef.current) symptomInputRef.current.style.height = 'auto';
    } else if (currentPhase === 2) {
      setAdditionalContextInput('');
      if (additionalContextInputRef.current)
        additionalContextInputRef.current.style.height = 'auto';
    } else if (currentPhase === 3) {
      setCheckOutputInput('');
      if (checkOutputInputRef.current)
        checkOutputInputRef.current.style.height = 'auto';
    } else if (currentPhase === 4) {
      setRemediationResultsInput('');
      if (remediationResultsInputRef.current)
        remediationResultsInputRef.current.style.height = 'auto';
      setPlanListOpen(false);
    }

    setAiLoading(true);
    const clientStartTime = performance.now();
    try {
      const checklistSummary =
        checkedPlanIds.length > 0
          ? `[Đã thực hiện PA #${checkedPlanIds.join(', #')}] ${currentRemediationNote}`
          : currentRemediationNote;

      const res = await chatApi.troubleshoot(activeConv.conversation_id, {
        phase: currentPhase,
        symptom: effectiveSymptom,
        additionalContext: currentPhase === 2 ? currentAdditional : undefined,
        checkOutput: currentPhase === 3 ? currentCheckOut : undefined,
        remediationResults:
          currentPhase === 4 ? checklistSummary.trim() : undefined,
        checkedPlanIds,
        cycleNumber: cycleCount,
      });

      const resolvedExecMs =
        res.execution_time_ms ||
        res.assistant_message.execution_time_ms ||
        Math.round(performance.now() - clientStartTime);

      const enrichedAssistantMsg: Message = {
        ...res.assistant_message,
        execution_time_ms: resolvedExecMs,
      };

      setAiLoading(false);
      setMessages((prev) => [...prev, res.user_message]);
      await streamAssistantMessageInPlace(enrichedAssistantMsg);

      if (res.assistant_message.citations?.length) {
        setSelectedCitations(res.assistant_message.citations);
      }

      if (res.troubleshoot_state) {
        setCheckedPlanIds(res.troubleshoot_state.checked_plan_ids || []);
        setCycleCount(res.troubleshoot_state.current_cycle || cycleCount);
        setTotalStepsExecuted(
          res.troubleshoot_state.total_steps_executed || totalStepsExecuted + 2,
        );
      } else {
        setTotalStepsExecuted((prev) => prev + 2);
      }

      const isRejectedOrFallback =
        res.retrieval_status === 'OUT_OF_DOMAIN' ||
        res.retrieval_status === 'FALLBACK';

      if (isRejectedOrFallback) {
        showToast(
          res.retrieval_status === 'OUT_OF_DOMAIN'
            ? 'Nội dung nằm ngoài phạm vi quản trị mạng máy tính. Vui lòng nhập lại sự cố mạng hợp lệ.'
            : 'Chưa tìm thấy dữ liệu đủ tin cậy trong kho tri thức để xử lý bước này. Vui lòng mô tả cụ thể hơn.',
          'info',
        );
        return;
      }

      if (currentPhase < 4) {
        setCurrentPhase((p) => (p + 1) as 1 | 2 | 3 | 4);
      } else {
        if (res.next_action_required_from === 'COMPLETED') {
          setPlanListOpen(false);
          setActiveConv((prev) =>
            prev ? { ...prev, status: 'CLOSED' } : null,
          );
          setConversations((prev) =>
            prev.map((c) =>
              c.conversation_id === activeConv.conversation_id
                ? { ...c, status: 'CLOSED' }
                : c,
            ),
          );
          showToast(
            'Phiên xử lý sự cố 7 bước đã hoàn tất và đóng phiên (CLOSED)!',
            'success',
          );
        } else {
          // Quay vòng chẩn đoán Bước 4 -> Bước 5 -> Bước 6 -> Bước 7 cho vòng kế tiếp
          // AI vừa sinh lệnh kiểm tra Bước 4 mới -> Chuyển ô nhập sang Bước 5 (Phase 3) để người dùng dán kết quả kiểm tra
          setCurrentPhase(3);
          setCycleCount((c) =>
            res.troubleshoot_state?.current_cycle
              ? res.troubleshoot_state.current_cycle
              : c + 1,
          );
          showToast(
            'Đã lưu loại trừ phương án cũ & chuyển sang Vòng chẩn đoán mới (Bước 4 → 5 → 6 → 7).',
            'info',
          );
        }
      }
    } catch {
      setAiLoading(false);
      showToast('Lỗi khi xử lý trạng thái sự cố mạng.', 'error');
    }
  };

  const handleOpenCitations = (citations: Citation[], initialIndex = 0) => {
    setSelectedCitations(citations);
    setSelectedCitationIndex(initialIndex);
    setCitationDrawerOpen(true);
    // Trên màn hình laptop hoặc nhỏ hơn 1536px, tự động thu gọn thanh bên trái để nhường không gian cho tài liệu và chat
    if (window.innerWidth < 1536) {
      setDesktopSidebarOpen(false);
    }
  };

  const handleFeedbackUpdated = (
    messageId: number,
    rating: FeedbackRating,
    comment?: string,
  ) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.message_id === messageId
          ? {
            ...m,
            feedback: {
              feedback_id: m.feedback?.feedback_id || Date.now(),
              message_id: messageId,
              user_id: currentUserId,
              rating,
              comment: comment || null,
              created_at: new Date().toISOString(),
            },
          }
          : m,
      ),
    );
  };

  const togglePlanCheckbox = (actionId: number) => {
    if (isTroubleshootClosed) return;
    setCheckedPlanIds((prev) => {
      const next = prev.includes(actionId)
        ? prev.filter((id) => id !== actionId)
        : [...prev, actionId].sort((a, b) => a - b);
      if (activeConv?.conversation_id) {
        chatApi
          .saveExecutedPlans(activeConv.conversation_id, next)
          .catch(() => {
            // ignore background sync error
          });
      }
      return next;
    });
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] w-full overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* 1. Left Sidebar */}
      <Sidebar
        conversations={conversations}
        activeId={activeConv?.conversation_id || null}
        onSelect={(conv) => {
          setActiveConv(conv);
          setMobileSidebarOpen(false);
        }}
        onCreate={handleCreateConversation}
        onRename={handleRenameConversation}
        onRequestDelete={(conv) => setConvToDelete(conv)}
        loading={loadingSidebar}
        mobileOpen={mobileSidebarOpen}
        onMobileClose={() => setMobileSidebarOpen(false)}
        desktopOpen={desktopSidebarOpen}
      />

      {/* 2. Center Workspace (Đảm bảo độ rộng tối thiểu, không bị ép hẹp khi mở xem tài liệu) */}
      <main className="relative flex-1 flex flex-col min-w-[360px] sm:min-w-[400px] h-full overflow-hidden">
        {/* Session Sub-header */}
        <div className="px-3 sm:px-5 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Sidebar Toggle Button (Hỗ trợ cả Mobile lẫn Desktop) */}
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) {
                  setMobileSidebarOpen(true);
                } else {
                  setDesktopSidebarOpen((open) => !open);
                }
              }}
              title={desktopSidebarOpen ? 'Thu gọn danh sách phiên' : 'Mở danh sách phiên'}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            {activeConv ? (
              <>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border ${activeConv.session_type === 'TROUBLESHOOTING'
                    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20'
                    : 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/20'
                    }`}
                >
                  {activeConv.session_type === 'TROUBLESHOOTING' ? (
                    <>
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Xử lý Sự cố 7 bước</span>
                    </>
                  ) : (
                    <>
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Tra cứu Cấu hình</span>
                    </>
                  )}
                </span>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  {activeConv.title}
                </h2>
              </>
            ) : (
              <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                Chưa chọn phiên hội thoại
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeConv?.status === 'CLOSED' && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                <Lock className="w-3 h-3" />
                Đã hoàn tất (CLOSED)
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setCitationDrawerOpen((o) => {
                  const next = !o;
                  if (next && window.innerWidth < 1536) {
                    setDesktopSidebarOpen(false);
                  }
                  return next;
                });
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
            >
              {citationDrawerOpen ? 'Ẩn Trích dẫn' : 'Mở Trích dẫn'}
            </button>
          </div>
        </div>

        {/* Troubleshooting Compact Progress Bar */}
        {activeConv?.session_type === 'TROUBLESHOOTING' && (
          <TroubleshootStepper
            currentPhase={currentPhase}
            isClosed={isTroubleshootClosed}
            cycleCount={cycleCount}
            totalStepsExecuted={totalStepsExecuted}
            executedPlansCount={checkedPlanIds.length}
            onSelectPhase={
              isTroubleshootClosed
                ? undefined
                : (phase) => setCurrentPhase(phase)
            }
          />
        )}

        {/* Messages Area */}
        <MessageList
          messages={messages}
          aiLoading={aiLoading}
          streamingMessageId={streamingMessageId}
          executedPlanIds={checkedPlanIds}
          onTogglePlan={togglePlanCheckbox}
          isReadOnly={isTroubleshootClosed}
          onOpenCitations={handleOpenCitations}
          onFeedbackUpdated={handleFeedbackUpdated}
        />

        {/* Bottom Gemini-Style Floating Input Area (Trong suốt vùng bao quanh để nhìn thấy chữ phía sau) */}
        <div className="absolute bottom-0 inset-x-0 z-10 px-3 sm:px-5 pb-3 pt-1 bg-transparent pointer-events-none">
          {!activeConv || activeConv.session_type === 'CONFIG_LOOKUP' ? (
            /* Mode 1: CONFIG_LOOKUP Gemini-Style Pill Input */
            <form
              onSubmit={handleSendQuery}
              className="max-w-4xl mx-auto w-full pointer-events-auto"
            >
              <div className="flex items-end gap-2 px-3.5 py-1.5 rounded-[28px] bg-white/15 dark:bg-slate-900/20 border border-slate-300/90 dark:border-slate-700/90 focus-within:border-sky-500 focus-within:bg-white/90 dark:focus-within:bg-slate-900/90 shadow-md transition">
                <Sparkles className="w-4 h-4 text-sky-500 shrink-0 mb-2 ml-1" />
                <textarea
                  ref={queryInputRef}
                  rows={1}
                  disabled={aiLoading || streamingMessageId !== null}
                  value={queryInput}
                  onChange={handleQueryChange}
                  onKeyDown={handleQueryKeyDown}
                  placeholder="Hỏi Trợ lý Quản trị mạng Cisco (VD: Lệnh cấu hình OSPF Single Area trên Router)..."
                  className="flex-1 min-w-0 px-1.5 py-1.5 text-sm leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 resize-none min-h-[34px] max-h-[88px] overflow-y-auto scrollbar-mini"
                />
                <button
                  type="submit"
                  disabled={
                    aiLoading ||
                    streamingMessageId !== null ||
                    !queryInput.trim()
                  }
                  title="Gửi truy vấn"
                  className="h-9 px-3.5 rounded-full flex items-center justify-center gap-1.5 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition disabled:opacity-40 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Gửi</span>
                </button>
              </div>
            </form>
          ) : isTroubleshootClosed ? (
            /* Mode 2 (CLOSED): Khóa phiên hoàn toàn ở chế độ chỉ xem */
            <div className="max-w-4xl mx-auto w-full space-y-1.5 pointer-events-auto">
              {allRemediationPlans.length > 0 && planListOpen && (
                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-2.5 shadow-xl max-h-44 overflow-y-auto scrollbar-mini space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200 px-1">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        Danh sách phương án khắc phục (Chế độ chỉ xem — Phiên đã đóng):
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPlanListOpen(false)}
                      className="text-sky-600 dark:text-sky-400 hover:underline shrink-0"
                    >
                      Đóng danh sách ▾
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {allRemediationPlans.map((plan) => {
                      const checked = checkedPlanIds.includes(plan.action_id);
                      return (
                        <div
                          key={plan.action_id}
                          aria-disabled="true"
                          title="Phiên đã đóng (CLOSED) — Không thể thay đổi phương án đã chọn"
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold border cursor-default select-none ${
                            checked
                              ? 'bg-emerald-600/90 text-white border-emerald-600 shadow-2xs'
                              : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 opacity-75'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {checked ? (
                              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Square className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                            )}
                            <span className="truncate">
                              PA #{plan.action_id}: {plan.title}
                            </span>
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 ${
                              checked
                                ? 'bg-white/20 text-white'
                                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            Vòng #{plan.cycle}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-[28px] bg-emerald-50/95 dark:bg-emerald-950/85 border border-emerald-200 dark:border-emerald-800/80 shadow-md backdrop-blur-md">
                <div className="flex items-center gap-2.5 min-w-0 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                  <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate sm:whitespace-normal">
                    Phiên xử lý sự cố đã đóng (CLOSED) — Chế độ chỉ xem, không thể nhập dữ liệu hay thay đổi phương án đã chọn.
                  </span>
                </div>
                {allRemediationPlans.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPlanListOpen((o) => !o)}
                    title="Xem danh sách phương án khắc phục đã thực hiện (chỉ xem)"
                    className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-[11px] font-bold border transition shrink-0 ${
                      checkedPlanIds.length > 0
                        ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-emerald-500'
                    }`}
                  >
                    <ListChecks className="w-3.5 h-3.5" />
                    <span>
                      PA ({checkedPlanIds.length}/{allRemediationPlans.length})
                    </span>
                    {planListOpen ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronUp className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* Mode 2 (ACTIVE): TROUBLESHOOTING Gemini-Style Pill Input + Collapsible Remediation Checklist */
            <form
              onSubmit={handleSendTroubleshoot}
              className="max-w-4xl mx-auto w-full space-y-1.5 pointer-events-auto"
            >
              {/* Collapsible Remediation Plans Checklist Drawer (Ẩn/Hiện được để tiết kiệm không gian) */}
              {allRemediationPlans.length > 0 && planListOpen && (
                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 backdrop-blur-md p-2.5 shadow-xl max-h-44 overflow-y-auto scrollbar-mini space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200 px-1">
                    <span>
                      Danh sách phương án khắc phục (Tích chọn các PA đã thực hiện — Tự động lưu vào file phiên):
                    </span>
                    <button
                      type="button"
                      onClick={() => setPlanListOpen(false)}
                      className="text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      Đóng danh sách ▾
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {allRemediationPlans.map((plan) => {
                      const checked = checkedPlanIds.includes(plan.action_id);
                      return (
                        <button
                          key={plan.action_id}
                          type="button"
                          onClick={() => togglePlanCheckbox(plan.action_id)}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold border transition ${
                            checked
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-400'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {checked ? (
                              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Square className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                            )}
                            <span className="truncate">
                              PA #{plan.action_id}: {plan.title}
                            </span>
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 ${
                              checked
                                ? 'bg-white/20 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            Vòng #{plan.cycle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Gemini Pill Input Bar */}
              <div className="flex items-end gap-2 px-3 py-1.5 rounded-[28px] bg-white/15 dark:bg-slate-900/20 border border-slate-300/90 dark:border-slate-700/90 focus-within:border-sky-500 focus-within:bg-white/90 dark:focus-within:bg-slate-900/90 shadow-md transition">
                {/* Nút Ẩn/Hiện danh sách Phương án khắc phục ngay trong thanh Gemini */}
                {allRemediationPlans.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPlanListOpen((o) => !o)}
                    title="Ẩn/Hiện danh sách phương án khắc phục đã thực hiện"
                    className={`h-8 px-2.5 mb-0.5 rounded-full inline-flex items-center gap-1 text-[11px] font-bold border transition shrink-0 ${checkedPlanIds.length > 0
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-sky-500'
                      }`}
                  >
                    <ListChecks className="w-3.5 h-3.5" />
                    <span>
                      PA ({checkedPlanIds.length}/{allRemediationPlans.length})
                    </span>
                    {planListOpen ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronUp className="w-3 h-3" />
                    )}
                  </button>
                )}

                {/* Ô nhập liệu tự động co giãn theo pha hiện tại */}
                {currentPhase === 1 && (
                  <textarea
                    ref={symptomInputRef}
                    rows={1}
                    required
                    disabled={aiLoading}
                    value={symptomInput}
                    onChange={(e) => {
                      setSymptomInput(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 88)}px`;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (symptomInput.trim() && !aiLoading) {
                          handleSendTroubleshoot(e);
                        }
                      }
                    }}
                    placeholder="Bước 1: Mô tả triệu chứng sự cố mạng (VD: Hai VLAN không ping được nhau)..."
                    className="flex-1 min-w-0 px-2 py-1.5 text-sm leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 resize-none min-h-[34px] max-h-[88px] overflow-y-auto scrollbar-mini"
                  />
                )}

                {currentPhase === 2 && (
                  <textarea
                    ref={additionalContextInputRef}
                    rows={1}
                    required
                    disabled={aiLoading}
                    value={additionalContextInput}
                    onChange={(e) => {
                      setAdditionalContextInput(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 88)}px`;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (additionalContextInput.trim() && !aiLoading) {
                          handleSendTroubleshoot(e);
                        }
                      }
                    }}
                    placeholder="Bước 3: Nhập thông tin hiện trường bổ sung để sinh lệnh kiểm tra (Bước 4)..."
                    className="flex-1 min-w-0 px-2 py-1.5 text-sm leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 resize-none min-h-[34px] max-h-[88px] overflow-y-auto scrollbar-mini"
                  />
                )}

                {currentPhase === 3 && (
                  <textarea
                    ref={checkOutputInputRef}
                    rows={1}
                    required
                    disabled={aiLoading}
                    value={checkOutputInput}
                    onChange={(e) => {
                      setCheckOutputInput(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 108)}px`;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (checkOutputInput.trim() && !aiLoading) {
                          handleSendTroubleshoot(e);
                        }
                      }
                    }}
                    placeholder={`Bước 5${cycleCount > 1 ? ` (Vòng #${cycleCount})` : ''}: Dán kết quả log output lệnh show / ping từ thiết bị (Shift+Enter để xuống dòng)...`}
                    className="flex-1 min-w-0 px-2 py-1.5 text-xs font-mono leading-relaxed bg-transparent text-slate-900 dark:text-emerald-400 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 resize-none min-h-[34px] max-h-[108px] overflow-y-auto scrollbar-mini"
                  />
                )}

                {currentPhase === 4 && (
                  <textarea
                    ref={remediationResultsInputRef}
                    rows={1}
                    required
                    disabled={aiLoading}
                    value={remediationResultsInput}
                    onChange={(e) => {
                      setRemediationResultsInput(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 88)}px`;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (remediationResultsInput.trim() && !aiLoading) {
                          handleSendTroubleshoot(e);
                        }
                      }
                    }}
                    placeholder={`Bước 7${cycleCount > 1 ? ` (Vòng #${cycleCount})` : ''}: Nhập kết quả sau khi chạy phương án (nếu chưa hết lỗi sẽ tự quay vòng Bước 4 → 7)...`}
                    className="flex-1 min-w-0 px-2 py-1.5 text-sm leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 resize-none min-h-[34px] max-h-[88px] overflow-y-auto scrollbar-mini"
                  />
                )}

                {/* Nút gửi gọn bên phải thanh Gemini */}
                <button
                  type="submit"
                  disabled={
                    aiLoading ||
                    (currentPhase === 1 && !symptomInput.trim()) ||
                    (currentPhase === 2 && !additionalContextInput.trim()) ||
                    (currentPhase === 3 && !checkOutputInput.trim()) ||
                    (currentPhase === 4 && !remediationResultsInput.trim())
                  }
                  className={`h-9 px-3.5 rounded-full flex items-center justify-center gap-1.5 text-xs font-bold text-white shadow-xs transition disabled:opacity-40 shrink-0 ${currentPhase === 4
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-sky-600 hover:bg-sky-700'
                    }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {currentPhase === 1 && 'Bước 1 → 2'}
                    {currentPhase === 2 && 'Bước 3 → 4'}
                    {currentPhase === 3 && 'Bước 5 → 6'}
                    {currentPhase === 4 && 'Gửi Bước 7'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      {/* 3. Right Citation Drawer */}
      <CitationPanel
        open={citationDrawerOpen}
        citations={selectedCitations}
        initialIndex={selectedCitationIndex}
        onClose={() => setCitationDrawerOpen(false)}
      />

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(convToDelete)}
        title="Xác nhận xóa phiên hội thoại"
        description={`Bạn có chắc chắn muốn xóa phiên "${convToDelete?.title}"? Toàn bộ tin nhắn và trích dẫn thuộc phiên này sẽ bị xóa vĩnh viễn.`}
        loading={deletingConv}
        onConfirm={handleConfirmDeleteConversation}
        onCancel={() => setConvToDelete(null)}
      />
    </div>
  );
};

