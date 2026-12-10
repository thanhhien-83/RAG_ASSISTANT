import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export interface ScopeTopicPayload {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  source_files: string[];
}

export interface SuggestedScopeTopicPayload {
  id: string;
  name: string;
  description: string;
  already_exists: boolean;
}

export interface PdfIngestResult {
  file_name: string;
  file_path: string;
  file_size: number;
  total_pages: number;
  is_indexed: boolean;
  total_chunks: number;
  chunk_ids: string[];
  suggested_topics?: SuggestedScopeTopicPayload[];
}

export interface CitationItemPayload {
  chunk_id: string;
  source_file: string;
  page_number: number;
  section_title: string;
  snippet_content: string;
  similarity_score: number;
}

export interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface QueryCiscoResponse {
  retrieval_status: string;
  answer: string;
  citations: CitationItemPayload[];
  execution_time_ms: number;
}

export interface RemediationActionPayload {
  action_id: number;
  priority: string;
  title: string;
  cli_commands: string;
  rollback_commands?: string;
  risk_level: string;
}

export interface TroubleshootPayload {
  phase: number;
  symptom: string;
  additional_context?: string;
  check_output?: string;
  remediation_results?: string;
  cycle_number?: number;
  eliminated_plans?: string;
  next_action_start_id?: number;
}

export interface TroubleshootResponse {
  phase: number;
  retrieval_status: string;
  current_steps_completed: number[];
  next_action_required_from: string;
  diagnosis?: string;
  clarification_questions?: string[];
  cli_commands?: string;
  root_cause?: string;
  remediation_plans?: RemediationActionPayload[];
  guidance: string;
  citations: CitationItemPayload[];
  execution_time_ms: number;
}

@Injectable()
export class RagProxyService {
  private readonly aiEngineUrl: string;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.aiEngineUrl = this.configService.get<string>(
      'AI_ENGINE_URL',
      'http://ai-engine:8000',
    );
  }

  async queryCisco(
    query: string,
    history: ChatHistoryItem[] = [],
  ): Promise<QueryCiscoResponse> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<QueryCiscoResponse>(
          `${this.aiEngineUrl}/api/rag/query`,
          { query, history },
        ),
      );
      return response.data;
    } catch (error: any) {
      throw new HttpException(
        error.response?.data?.detail ||
          `Lỗi khi gọi AI Engine (/api/rag/query): ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async queryCiscoStream(
    query: string,
    history: ChatHistoryItem[] = [],
  ): Promise<NodeJS.ReadableStream> {
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.aiEngineUrl}/api/rag/query/stream`,
          { query, history },
          {
            responseType: 'stream',
            headers: { Accept: 'text/event-stream' },
          },
        ),
      );
      return response.data as NodeJS.ReadableStream;
    } catch (error: any) {
      throw new HttpException(
        error.response?.data?.detail ||
          `Lỗi khi gọi AI Engine (/api/rag/query/stream): ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async troubleshoot(
    payload: TroubleshootPayload,
  ): Promise<TroubleshootResponse> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<TroubleshootResponse>(
          `${this.aiEngineUrl}/api/rag/troubleshoot`,
          {
            phase: payload.phase,
            symptom: payload.symptom,
            additional_context: payload.additional_context || '',
            check_output: payload.check_output || '',
            remediation_results: payload.remediation_results || '',
            cycle_number: payload.cycle_number || 1,
            eliminated_plans: payload.eliminated_plans || '',
            next_action_start_id: payload.next_action_start_id || 1,
          },
        ),
      );
      return response.data;
    } catch (error: any) {
      throw new HttpException(
        error.response?.data?.detail ||
          `Lỗi khi gọi AI Engine (/api/rag/troubleshoot): ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async fetchHighlightedPdf(
    file: string,
    page = 1,
    highlight = '',
    chunkId = '',
  ): Promise<{ buffer: Buffer; headers: Record<string, any> }> {
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${this.aiEngineUrl}/api/rag/pdf/view`, {
          params: { file, page, highlight, chunk_id: chunkId },
          responseType: 'arraybuffer',
        }),
      );
      return {
        buffer: Buffer.from(response.data),
        headers: response.headers,
      };
    } catch (error: any) {
      throw new HttpException(
        `Không thể tải file PDF từ AI Engine: ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async fetchHighlightedPageImage(
    file: string,
    page = 1,
    highlight = '',
    chunkId = '',
  ): Promise<{ buffer: Buffer; headers: Record<string, any> }> {
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${this.aiEngineUrl}/api/rag/pdf/page-image`, {
          params: { file, page, highlight, chunk_id: chunkId },
          responseType: 'arraybuffer',
        }),
      );
      return {
        buffer: Buffer.from(response.data),
        headers: response.headers,
      };
    } catch (error: any) {
      throw new HttpException(
        `Không thể render trang PDF từ AI Engine: ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async ingestPdf(
    fileName: string,
    fileBuffer: Buffer,
    subtractedPages = 0,
  ): Promise<PdfIngestResult> {
    const response = await firstValueFrom(
      this.httpService.post<PdfIngestResult>(
        `${this.aiEngineUrl}/api/rag/pdf/ingest`,
        {
          file_name: fileName,
          file_base64: fileBuffer.toString('base64'),
          subtracted_pages: subtractedPages,
          index_chunks: true,
        },
        {
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          timeout: 180000,
        },
      ),
    );
    return response.data;
  }

  async deletePdfAndVectors(fileName: string): Promise<{
    file_name: string;
    deleted_from_knowledge: boolean;
    deleted_path: string;
    removed_chunks_from_faiss: number;
    removed_scope_topics?: string[];
  } | null> {
    try {
      const response = await firstValueFrom(
        this.httpService.delete(`${this.aiEngineUrl}/api/rag/pdf/delete`, {
          params: { file: fileName },
        }),
      );
      return response.data;
    } catch {
      return null;
    }
  }

  async getScopeTopics(): Promise<{
    total: number;
    topics: ScopeTopicPayload[];
  }> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<{ total: number; topics: ScopeTopicPayload[] }>(
          `${this.aiEngineUrl}/api/rag/scope-topics`,
        ),
      );
      return response.data;
    } catch (error: any) {
      throw new HttpException(
        error.response?.data?.detail ||
          `Không thể lấy danh sách chuyên đề Pha 2: ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async confirmScopeTopics(payload: {
    file_name?: string;
    topics: Array<{ name: string; description?: string }>;
  }): Promise<{
    total: number;
    added_count: number;
    updated_count: number;
    added_topics: string[];
    updated_topics: string[];
    topics: ScopeTopicPayload[];
  }> {
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.aiEngineUrl}/api/rag/scope-topics/confirm`,
          payload,
        ),
      );
      return response.data;
    } catch (error: any) {
      throw new HttpException(
        error.response?.data?.detail ||
          `Không thể xác nhận chuyên đề Pha 2: ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }

  async deleteScopeTopic(topicId: string): Promise<{
    deleted_id: string;
    deleted_name: string;
    total: number;
    topics: ScopeTopicPayload[];
  }> {
    try {
      const response = await firstValueFrom(
        this.httpService.delete(
          `${this.aiEngineUrl}/api/rag/scope-topics/${encodeURIComponent(topicId)}`,
        ),
      );
      return response.data;
    } catch (error: any) {
      throw new HttpException(
        error.response?.data?.detail ||
          `Không thể xóa chuyên đề Pha 2: ${error.message}`,
        error.response?.status || HttpStatus.BAD_GATEWAY,
      );
    }
  }
}

