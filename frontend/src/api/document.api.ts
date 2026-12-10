import { apiClient, API_BASE_URL } from './client';
import {
  CreateDocumentPayload,
  DocumentItem,
  ScopeTopicItem,
  SuggestedScopeTopic,
} from '../types';

export const documentApi = {
  // Tạo URL xem toàn bộ file PDF gốc trong thư mục knowledge kèm tô sáng (Highlight) đoạn trích xuất.
  // pageNumber là số trang thực tế in trên trang (đã cộng n), còn #page= trên trình duyệt PDF cần trừ đi n (subtractedPagesOffset) để nhảy đúng tới trang vật lý.
  getHighlightedPdfUrl(
    fileName: string,
    pageNumber: number,
    highlightText?: string,
    chunkId?: string,
    subtractedPagesOffset = 0,
  ): string {
    const actualPage = Math.max(1, pageNumber || 1);
    const offsetN = Math.max(0, subtractedPagesOffset || 0);
    const physicalPdfPage =
      actualPage > offsetN ? actualPage - offsetN : actualPage;

    const params = new URLSearchParams({
      file: fileName,
      page: String(actualPage),
    });
    if (chunkId) {
      params.set('chunk_id', chunkId);
    }
    if (highlightText) {
      params.set('highlight', highlightText.slice(0, 900));
    }
    return `${API_BASE_URL}/documents/pdf/view?${params.toString()}#page=${physicalPdfPage}&view=FitH`;
  },

  // Tạo URL ảnh trang PDF độ phân giải cao đã tô sáng (Highlight) đoạn trích xuất
  getHighlightedPageImageUrl(
    fileName: string,
    pageNumber: number,
    highlightText?: string,
    chunkId?: string,
  ): string {
    const params = new URLSearchParams({
      file: fileName,
      page: String(pageNumber || 1),
    });
    if (chunkId) {
      params.set('chunk_id', chunkId);
    }
    if (highlightText) {
      params.set('highlight', highlightText.slice(0, 900));
    }
    return `${API_BASE_URL}/documents/pdf/page-image?${params.toString()}`;
  },

  // Lấy cấu hình subtracted_page.json (số trang đầu đã xóa của từng file PDF)
  async getSubtractedPages(): Promise<Record<string, number>> {
    try {
      const { data } = await apiClient.get<Record<string, number>>(
        '/documents/subtracted-pages',
      );
      return data || {};
    } catch {
      return {};
    }
  },

  // API #9: GET /api/documents
  async getDocuments(): Promise<DocumentItem[]> {
    const { data } = await apiClient.get<DocumentItem[]>('/documents');
    return data;
  },

  // API #10: POST /api/documents
  async createDocument(payload: CreateDocumentPayload): Promise<DocumentItem> {
    const { data } = await apiClient.post<DocumentItem>('/documents', payload);
    return data;
  },

  // Tải tệp PDF trực tiếp từ máy tính của Admin (Cập nhật subtracted_page.json -> Pha 1: Lưu vào knowledge -> Pha 2: Đọc toàn bộ file + cộng n trang & lưu vào bảng documents)
  async uploadDocumentFile(
    file: File,
    userId?: number,
    subtractedPages = 0,
  ): Promise<
    DocumentItem & {
      phase1_saved_path?: string;
      total_chunks?: number;
      subtracted_pages?: number;
      suggested_topics?: SuggestedScopeTopic[];
    }
  > {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('file_name', file.name);
    formData.append(
      'subtracted_pages',
      String(Math.max(0, Math.floor(Number(subtractedPages) || 0))),
    );
    if (userId) {
      formData.append('user_id', String(userId));
    }
    const { data } = await apiClient.post<
      DocumentItem & {
        phase1_saved_path?: string;
        total_chunks?: number;
        subtracted_pages?: number;
        suggested_topics?: SuggestedScopeTopic[];
      }
    >('/documents/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return data;
  },

  // API #11: DELETE /api/documents/:id
  async deleteDocument(
    documentId: number,
  ): Promise<{
    message: string;
    deleted_document_id: number;
    file_name: string;
    deleted_from_knowledge?: boolean;
    removed_from_subtracted_page_json?: boolean;
    removed_chunks_from_faiss?: number;
    removed_scope_topics?: string[];
  }> {
    const { data } = await apiClient.delete<{
      message: string;
      deleted_document_id: number;
      file_name: string;
      deleted_from_knowledge?: boolean;
      removed_from_subtracted_page_json?: boolean;
      removed_chunks_from_faiss?: number;
      removed_scope_topics?: string[];
    }>(`/documents/${documentId}`);
    return data;
  },

  // Lấy danh sách chuyên đề đang kích hoạt ở bộ lọc Pha 2
  async getScopeTopics(): Promise<{
    total: number;
    topics: ScopeTopicItem[];
  }> {
    const { data } = await apiClient.get<{
      total: number;
      topics: ScopeTopicItem[];
    }>('/documents/scope-topics');
    return data;
  },

  // Admin xác nhận thêm các chuyên đề mới vào bộ lọc Pha 2
  async confirmScopeTopics(payload: {
    file_name?: string;
    topics: Array<{ name: string; description?: string }>;
  }): Promise<{
    total: number;
    added_count: number;
    updated_count: number;
    added_topics: string[];
    updated_topics: string[];
    topics: ScopeTopicItem[];
  }> {
    const { data } = await apiClient.post(
      '/documents/scope-topics/confirm',
      payload,
    );
    return data;
  },

  // Xóa một chuyên đề mở rộng khỏi bộ lọc Pha 2
  async deleteScopeTopic(topicId: string): Promise<{
    deleted_id: string;
    deleted_name: string;
    total: number;
    topics: ScopeTopicItem[];
  }> {
    const { data } = await apiClient.delete(
      `/documents/scope-topics/${encodeURIComponent(topicId)}`,
    );
    return data;
  },
};
