import { apiClient, API_BASE_URL } from './client';
import {
  Conversation,
  ConversationMessagesResponse,
  Message,
  QueryResponse,
  SessionType,
  TroubleshootRequestPayload,
  TroubleshootResponse,
  TroubleshootSessionState,
} from '../types';

export interface CreateConversationInput {
  title: string;
  sessionType: SessionType;
  user_id?: number;
}

export interface StreamQueryCallbacks {
  onMeta?: (meta: {
    user_message: Message;
    retrieval_status: string;
    execution_time_ms: number;
  }) => void;
  onToken?: (tokenChunk: string) => void;
  onDone?: (result: QueryResponse) => void;
  onError?: (errorMessage: string) => void;
}

export const chatApi = {
  // API #1: POST /api/chat/conversations
  async createConversation(
    input: CreateConversationInput,
  ): Promise<Conversation> {
    const { data } = await apiClient.post<Conversation>(
      '/chat/conversations',
      input,
    );
    return data;
  },

  // API #2: PATCH /api/chat/conversations/:id
  async updateConversationTitle(
    conversationId: number,
    title: string,
  ): Promise<Conversation> {
    const { data } = await apiClient.patch<Conversation>(
      `/chat/conversations/${conversationId}`,
      { title },
    );
    return data;
  },

  // API #3: DELETE /api/chat/conversations/:id
  async deleteConversation(
    conversationId: number,
    userId: number,
  ): Promise<{ message: string; conversation_id: number; user_id: number }> {
    const { data } = await apiClient.delete<{
      message: string;
      conversation_id: number;
      user_id: number;
    }>(`/chat/conversations/${conversationId}`, {
      params: { user_id: userId },
    });
    return data;
  },

  // API #4: GET /api/chat/conversations?user_id={id}
  async getConversations(userId: number): Promise<Conversation[]> {
    const { data } = await apiClient.get<Conversation[]>('/chat/conversations', {
      params: { user_id: userId },
    });
    return data;
  },

  // API #5: GET /api/chat/conversations/:id/messages
  async getConversationMessages(
    conversationId: number,
  ): Promise<ConversationMessagesResponse> {
    const { data } = await apiClient.get<ConversationMessagesResponse>(
      `/chat/conversations/${conversationId}/messages`,
    );
    return data;
  },

  // API #6: POST /api/chat/conversations/:id/query
  async queryKnowledge(
    conversationId: number,
    query: string,
  ): Promise<QueryResponse> {
    const { data } = await apiClient.post<QueryResponse>(
      `/chat/conversations/${conversationId}/query`,
      { query },
    );
    return data;
  },

  // SSE Streaming cho API #6 (Hiệu ứng gõ từng chữ theo thời gian thực qua Server-Sent Events)
  async queryKnowledgeSSE(
    conversationId: number,
    query: string,
    callbacks: StreamQueryCallbacks,
  ): Promise<void> {
    const token = localStorage.getItem('cisco_rag_token');
    const response = await fetch(
      `${API_BASE_URL}/chat/conversations/${conversationId}/query/stream`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ query }),
      },
    );

    if (!response.ok || !response.body) {
      // Fallback sang POST /query chuẩn nếu endpoint /stream chưa bật
      const fallbackResult = await chatApi.queryKnowledge(
        conversationId,
        query,
      );
      callbacks.onMeta?.({
        user_message: fallbackResult.user_message,
        retrieval_status: fallbackResult.retrieval_status,
        execution_time_ms: fallbackResult.execution_time_ms,
      });

      const fullContent = fallbackResult.assistant_message.content || '';
      if (fullContent) {
        callbacks.onToken?.(fullContent);
      }
      callbacks.onDone?.(fallbackResult);
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split('\n\n');
      buffer = events.pop() || '';

      for (const rawEvent of events) {
        const line = rawEvent.trim();
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.replace(/^data:\s*/, '');
        try {
          const parsed = JSON.parse(jsonStr);
          if (parsed.type === 'meta') {
            callbacks.onMeta?.(parsed);
          } else if (parsed.type === 'token') {
            callbacks.onToken?.(parsed.content);
          } else if (parsed.type === 'done') {
            callbacks.onDone?.(parsed.result);
          } else if (parsed.type === 'error') {
            callbacks.onError?.(parsed.message);
          }
        } catch {
          // Bỏ qua chunk chưa hoàn chỉnh
        }
      }
    }
  },

  // API #7: POST /api/chat/conversations/:id/troubleshoot
  async troubleshoot(
    conversationId: number,
    payload: TroubleshootRequestPayload,
  ): Promise<TroubleshootResponse> {
    const { data } = await apiClient.post<TroubleshootResponse>(
      `/chat/conversations/${conversationId}/troubleshoot`,
      payload,
    );
    return data;
  },

  // Lưu tức thời danh sách các phương án khắc phục đã thực hiện vào file định danh của phiên
  async saveExecutedPlans(
    conversationId: number,
    checkedPlanIds: number[],
    note?: string,
  ): Promise<TroubleshootSessionState> {
    const { data } = await apiClient.put<TroubleshootSessionState>(
      `/chat/conversations/${conversationId}/executed-plans`,
      {
        checkedPlanIds,
        checked_plan_ids: checkedPlanIds,
        note,
      },
    );
    return data;
  },
};

