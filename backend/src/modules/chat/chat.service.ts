import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import {
  Conversation,
  ConversationStatus,
  SessionType,
} from '../../entities/conversation.entity';
import { Message, MessageSender } from '../../entities/message.entity';
import { Citation } from '../../entities/citation.entity';
import { User, UserRole } from '../../entities/user.entity';
import {
  RagProxyService,
  CitationItemPayload,
  ChatHistoryItem,
  RemediationActionPayload,
} from '../rag-proxy/rag-proxy.service';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { UpdateConversationDto } from './dto/update-conversation.dto';
import { QueryDto } from './dto/query.dto';
import { TroubleshootDto } from './dto/troubleshoot.dto';

export interface ExecutedPlanFileItem {
  plan_uid: string;
  conversation_id: number;
  user_id: number;
  cycle: number;
  action_id: number;
  priority: string;
  title: string;
  cli_commands: string;
  rollback_commands?: string | null;
  risk_level: string;
  result_note?: string;
  executed_at: string;
}

export interface ConversationTroubleshootFileRecord {
  conversation_id: number;
  conversation_title: string;
  user_id: number;
  symptom: string;
  current_cycle: number;
  total_steps_executed: number;
  checked_plan_ids: number[];
  executed_plans: ExecutedPlanFileItem[];
  updated_at: string;
}

@Injectable()
export class ChatService {
  constructor(
    @InjectRepository(Conversation)
    private readonly conversationRepo: Repository<Conversation>,
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(Citation)
    private readonly citationRepo: Repository<Citation>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly ragProxyService: RagProxyService,
  ) {}

  private async ensureDefaultUser(userId = 1): Promise<number> {
    const existing = await this.userRepo.findOne({
      where: { user_id: userId },
    });
    if (existing) {
      return existing.user_id;
    }

    const firstUser = await this.userRepo.findOne({ where: {} });
    if (firstUser) {
      return firstUser.user_id;
    }

    const defaultUser = this.userRepo.create({
      username: 'cisco_engineer',
      password_hash: '$2b$10$defaultCiscoEngineerHashPlaceholder000000000000',
      email: 'engineer@cisco.local',
      full_name: 'Kỹ sư Quản trị Mạng Cisco',
      role: UserRole.ADMIN,
      is_active: true,
      is_online: true,
    });
    const saved = await this.userRepo.save(defaultUser);
    return saved.user_id;
  }

  async createConversation(dto: CreateConversationDto) {
    const requestedUserId = dto.user_id ?? dto.userId ?? 1;
    const validUserId = await this.ensureDefaultUser(requestedUserId);
    const resolvedSessionType =
      dto.sessionType || dto.session_type || SessionType.CONFIG_LOOKUP;

    const conversation = this.conversationRepo.create({
      user_id: validUserId,
      title: dto.title,
      session_type: resolvedSessionType,
      status: ConversationStatus.ACTIVE,
    });

    return this.conversationRepo.save(conversation);
  }

  async updateConversationTitle(
    conversationId: number,
    dto: UpdateConversationDto,
  ) {
    const conversation = await this.conversationRepo.findOne({
      where: { conversation_id: conversationId },
    });

    if (!conversation) {
      throw new NotFoundException(
        `Không tìm thấy cuộc trò chuyện ID=${conversationId}`,
      );
    }

    conversation.title = dto.title;
    if (dto.status) {
      conversation.status = dto.status;
    }
    conversation.updated_at = new Date();

    return this.conversationRepo.save(conversation);
  }

  async deleteConversation(conversationId: number, userId = 1) {
    const conversation = await this.conversationRepo.findOne({
      where: { conversation_id: conversationId },
    });

    if (!conversation) {
      throw new NotFoundException(
        `Không tìm thấy cuộc trò chuyện ID=${conversationId}`,
      );
    }

    if (userId && conversation.user_id !== userId) {
      throw new ForbiddenException(
        `Phiên hội thoại ID=${conversationId} không thuộc về người dùng user_id=${userId}. Không thể xóa phiên của người khác.`,
      );
    }

    await this.conversationRepo.remove(conversation);
    this.removeConversationFromExecutedPlansFile(conversationId);
    return {
      message: 'Đã xóa phiên hội thoại của người dùng thành công.',
      conversation_id: conversationId,
      user_id: conversation.user_id,
    };
  }

  private getExecutedPlansFilePaths(): string[] {
    const candidates = [
      '/app/executed_remediations.json',
      path.resolve(process.cwd(), '..', 'executed_remediations.json'),
      path.resolve(process.cwd(), 'executed_remediations.json'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return [p];
      }
    }
    for (const p of candidates) {
      if (fs.existsSync(path.dirname(p))) {
        return [p];
      }
    }
    return [candidates[candidates.length - 1]];
  }

  private readAllExecutedPlansStore(): Record<
    string,
    ConversationTroubleshootFileRecord
  > {
    const paths = this.getExecutedPlansFilePaths();
    for (const filePath of paths) {
      try {
        if (fs.existsSync(filePath)) {
          const raw = fs.readFileSync(filePath, 'utf8');
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            return (parsed.sessions || parsed) as Record<
              string,
              ConversationTroubleshootFileRecord
            >;
          }
        }
      } catch {
        // continue
      }
    }
    return {};
  }

  private writeAllExecutedPlansStore(
    sessions: Record<string, ConversationTroubleshootFileRecord>,
  ): void {
    const payload = JSON.stringify(
      {
        updated_at: new Date().toISOString(),
        sessions,
      },
      null,
      2,
    );
    for (const filePath of this.getExecutedPlansFilePaths()) {
      try {
        fs.writeFileSync(filePath, payload, 'utf8');
      } catch {
        // ignore if read-only path
      }
    }
  }

  private removeConversationFromExecutedPlansFile(conversationId: number): void {
    const store = this.readAllExecutedPlansStore();
    const key = String(conversationId);
    if (key in store) {
      delete store[key];
      this.writeAllExecutedPlansStore(store);
    }
  }

  private extractAllPlansAndHistoryFromMessages(messages: Message[]): {
    symptom: string;
    allPlans: Array<RemediationActionPayload & { cycle: number }>;
    inferredCheckedIds: Set<number>;
    notesByPlanId: Record<number, string>;
    cycleCount: number;
    totalStepsExecuted: number;
  } {
    let symptom = '';
    const allPlans: Array<RemediationActionPayload & { cycle: number }> = [];
    const seenPlanIds = new Set<number>();
    const inferredCheckedIds = new Set<number>();
    const notesByPlanId: Record<number, string> = {};
    let planBatchCount = 0;
    let totalStepsExecuted = 0;

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      if (msg.sender === MessageSender.USER) {
        const text = (msg.content || '').trim();
        if (
          !symptom &&
          !text.startsWith('[Bổ sung hiện trường]:') &&
          !text.startsWith('[Output kiểm tra]:') &&
          !text.startsWith('[Kết quả checklist]:')
        ) {
          symptom = text;
        }
        const mChecked = text.match(/\[Đã thực hiện PA #([0-9,\s#]+)\]\s*(.*)/i);
        if (mChecked) {
          const idsRaw = mChecked[1]
            .split(',')
            .map((s) => Number(s.replace(/[^0-9]/g, '').trim()))
            .filter((n) => !Number.isNaN(n) && n > 0);
          const noteText = (mChecked[2] || '').trim();
          for (const id of idsRaw) {
            inferredCheckedIds.add(id);
            if (noteText) {
              notesByPlanId[id] = noteText;
            }
          }
        }
        continue;
      }

      // Tin nhắn của ASSISTANT (bỏ qua tin nhắn bị FALLBACK / OUT_OF_DOMAIN)
      const isValidStep = Boolean(
        msg.diagnosis || msg.cli_commands || msg.remediation_plans,
      );
      if (!isValidStep) continue;

      if (msg.remediation_plans) {
        planBatchCount += 1;
        totalStepsExecuted += 2; // Bước 5 -> Bước 6
        try {
          const parsed = JSON.parse(msg.remediation_plans);
          if (Array.isArray(parsed)) {
            for (const p of parsed) {
              const aid = Number(p.action_id);
              if (!Number.isNaN(aid) && aid > 0 && !seenPlanIds.has(aid)) {
                seenPlanIds.add(aid);
                allPlans.push({
                  action_id: aid,
                  priority: String(p.priority || `Ưu tiên ${aid}`),
                  title: String(p.title || `Phương án #${aid}`),
                  cli_commands: String(p.cli_commands || ''),
                  rollback_commands: p.rollback_commands
                    ? String(p.rollback_commands)
                    : undefined,
                  risk_level: String(p.risk_level || 'Thấp'),
                  cycle: Math.max(1, planBatchCount),
                });
              }
            }
          }
        } catch {
          // ignore invalid json
        }
      } else if (msg.cli_commands && msg.diagnosis) {
        // Phản hồi Bước 7 chưa xong -> Quay vòng sang Bước 4 của vòng mới
        totalStepsExecuted += 2; // Bước 7 -> Bước 4 vòng mới
      } else if (msg.cli_commands) {
        totalStepsExecuted += 2; // Bước 3 -> Bước 4
      } else if (msg.diagnosis) {
        totalStepsExecuted += 2; // Bước 1 -> Bước 2
      }
    }

    const cycleCount = Math.max(1, planBatchCount);
    return {
      symptom,
      allPlans,
      inferredCheckedIds,
      notesByPlanId,
      cycleCount,
      totalStepsExecuted,
    };
  }

  private syncAndGetTroubleshootRecord(
    conversation: Conversation,
    messages: Message[],
    explicitCheckedIds?: number[],
    latestNote?: string,
  ): ConversationTroubleshootFileRecord {
    const store = this.readAllExecutedPlansStore();
    const key = String(conversation.conversation_id);
    const existing = store[key];

    const extracted = this.extractAllPlansAndHistoryFromMessages(messages);
    const mergedCheckedSet = new Set<number>(extracted.inferredCheckedIds);

    if (existing && Array.isArray(existing.checked_plan_ids)) {
      for (const id of existing.checked_plan_ids) {
        if (typeof id === 'number' && id > 0) {
          mergedCheckedSet.add(id);
        }
      }
    }

    if (explicitCheckedIds !== undefined) {
      mergedCheckedSet.clear();
      for (const id of explicitCheckedIds) {
        const num = Number(id);
        if (!Number.isNaN(num) && num > 0) {
          mergedCheckedSet.add(num);
        }
      }
      // Luôn giữ lại các phương án đã từng được ghi nhận trong lịch sử tin nhắn Bước 7 trước đó
      for (const histId of extracted.inferredCheckedIds) {
        mergedCheckedSet.add(histId);
      }
    }

    const checkedPlanIds = Array.from(mergedCheckedSet).sort((a, b) => a - b);
    const existingNotesMap: Record<number, ExecutedPlanFileItem> = {};
    if (existing && Array.isArray(existing.executed_plans)) {
      for (const ep of existing.executed_plans) {
        existingNotesMap[ep.action_id] = ep;
      }
    }

    const nowIso = new Date().toISOString();
    const executedPlans: ExecutedPlanFileItem[] = checkedPlanIds.map((aid) => {
      const planDef = extracted.allPlans.find((p) => p.action_id === aid);
      const prevEntry = existingNotesMap[aid];
      const note =
        (explicitCheckedIds?.includes(aid) && latestNote
          ? latestNote
          : undefined) ||
        extracted.notesByPlanId[aid] ||
        prevEntry?.result_note ||
        'Đã thực hiện tại hiện trường';

      return {
        plan_uid: `conv${conversation.conversation_id}_c${planDef?.cycle || prevEntry?.cycle || 1}_pa${aid}`,
        conversation_id: conversation.conversation_id,
        user_id: conversation.user_id,
        cycle: planDef?.cycle || prevEntry?.cycle || 1,
        action_id: aid,
        priority: planDef?.priority || prevEntry?.priority || `Ưu tiên ${aid}`,
        title: planDef?.title || prevEntry?.title || `Phương án #${aid}`,
        cli_commands: planDef?.cli_commands || prevEntry?.cli_commands || '',
        rollback_commands:
          planDef?.rollback_commands ?? prevEntry?.rollback_commands ?? null,
        risk_level: planDef?.risk_level || prevEntry?.risk_level || 'Thấp',
        result_note: note,
        executed_at: prevEntry?.executed_at || nowIso,
      };
    });

    const record: ConversationTroubleshootFileRecord = {
      conversation_id: conversation.conversation_id,
      conversation_title: conversation.title,
      user_id: conversation.user_id,
      symptom: extracted.symptom || existing?.symptom || '',
      current_cycle: Math.max(
        extracted.cycleCount,
        existing?.current_cycle || 1,
      ),
      total_steps_executed:
        conversation.status === ConversationStatus.CLOSED
          ? Math.max(7, extracted.totalStepsExecuted + 1)
          : extracted.totalStepsExecuted,
      checked_plan_ids: checkedPlanIds,
      executed_plans: executedPlans,
      updated_at: nowIso,
    };

    if (conversation.session_type === SessionType.TROUBLESHOOTING) {
      store[key] = record;
      this.writeAllExecutedPlansStore(store);
    }

    return record;
  }

  private assertNotClosedTroubleshooting(
    conversation: Conversation,
    actionDescription: string,
  ): void {
    if (
      conversation.session_type === SessionType.TROUBLESHOOTING &&
      conversation.status === ConversationStatus.CLOSED
    ) {
      throw new BadRequestException(
        `Phiên xử lý sự cố ID=${conversation.conversation_id} đã đóng (CLOSED) và bị khóa ở chế độ chỉ xem. Không thể ${actionDescription}.`,
      );
    }
  }

  async saveExecutedPlansForConversation(
    conversationId: number,
    checkedPlanIds: number[],
    note?: string,
  ) {
    const conversation = await this.conversationRepo.findOne({
      where: { conversation_id: conversationId },
    });
    if (!conversation) {
      throw new NotFoundException(
        `Không tìm thấy cuộc trò chuyện ID=${conversationId}`,
      );
    }
    this.assertNotClosedTroubleshooting(
      conversation,
      'thay đổi phương án khắc phục đã chọn',
    );
    const messages = await this.messageRepo.find({
      where: { conversation_id: conversationId },
      order: { created_at: 'ASC', message_id: 'ASC' },
    });
    return this.syncAndGetTroubleshootRecord(
      conversation,
      messages,
      checkedPlanIds,
      note,
    );
  }

  async getConversationsByUser(userId = 1) {
    return this.conversationRepo.find({
      where: { user_id: userId },
      order: { updated_at: 'DESC' },
    });
  }

  async getConversationMessages(conversationId: number) {
    const conversation = await this.conversationRepo.findOne({
      where: { conversation_id: conversationId },
    });

    if (!conversation) {
      throw new NotFoundException(
        `Không tìm thấy cuộc trò chuyện ID=${conversationId}`,
      );
    }

    const messages = await this.messageRepo.find({
      where: { conversation_id: conversationId },
      relations: ['citations', 'feedback'],
      order: { created_at: 'ASC', message_id: 'ASC' },
    });

    const enrichedMessages = messages.map((msg, idx) => {
      if (msg.sender !== MessageSender.ASSISTANT) {
        return msg;
      }
      let execMs: number | null = null;
      if (msg.content_bonus && !Number.isNaN(Number(msg.content_bonus))) {
        const parsed = Number(msg.content_bonus);
        if (parsed > 0) {
          execMs = parsed;
        }
      }
      if (execMs === null && idx > 0) {
        const prevMsg = messages[idx - 1];
        if (
          prevMsg &&
          prevMsg.sender === MessageSender.USER &&
          msg.created_at &&
          prevMsg.created_at
        ) {
          const diff =
            new Date(msg.created_at).getTime() -
            new Date(prevMsg.created_at).getTime();
          if (diff > 0 && diff < 600000) {
            execMs = diff;
          }
        }
      }
      return {
        ...msg,
        execution_time_ms: execMs,
      };
    });

    const troubleshootState =
      conversation.session_type === SessionType.TROUBLESHOOTING
        ? this.syncAndGetTroubleshootRecord(conversation, messages)
        : null;

    return {
      conversation,
      messages: enrichedMessages,
      troubleshoot_state: troubleshootState,
    };
  }

  private async bulkInsertCitations(
    messageId: number,
    citations: CitationItemPayload[],
  ): Promise<Citation[]> {
    if (!citations || citations.length === 0) {
      return [];
    }

    const citationEntities = citations.map((c) =>
      this.citationRepo.create({
        message_id: messageId,
        chunk_id: c.chunk_id,
        source_file: c.source_file,
        page_number: c.page_number,
        section_title: c.section_title,
        snippet_content: c.snippet_content,
        similarity_score: c.similarity_score,
      }),
    );

    return this.citationRepo.save(citationEntities);
  }

  private truncateHistoryContent(content: string, maxLength: number): string {
    const normalized = (content || '').trim();
    if (normalized.length <= maxLength) {
      return normalized;
    }
    return `${normalized.slice(0, maxLength).trimEnd()}...`;
  }

  private async getRecentChatHistory(
    conversationId: number,
    maxTurns = 3,
  ): Promise<ChatHistoryItem[]> {
    const maxMessages = maxTurns * 2;
    const recentMessages = await this.messageRepo.find({
      where: { conversation_id: conversationId },
      order: { created_at: 'DESC', message_id: 'DESC' },
      take: maxMessages,
    });

    return recentMessages
      .reverse()
      .filter((msg) => (msg.content || '').trim().length > 0)
      .map((msg) => {
        const isUser = msg.sender === MessageSender.USER;
        return {
          role: isUser ? 'user' : 'assistant',
          content: this.truncateHistoryContent(
            msg.content,
            isUser ? 400 : 1200,
          ),
        };
      });
  }

  async queryInConversation(conversationId: number, dto: QueryDto) {
    const conversation = await this.conversationRepo.findOne({
      where: { conversation_id: conversationId },
    });

    if (!conversation) {
      throw new NotFoundException(
        `Không tìm thấy cuộc trò chuyện ID=${conversationId}`,
      );
    }
    this.assertNotClosedTroubleshooting(conversation, 'gửi thêm tin nhắn');

    // Lấy tối đa 3 lượt hỏi đáp gần nhất (6 tin nhắn) trước khi lưu câu hỏi mới
    const recentHistory = await this.getRecentChatHistory(conversationId, 3);

    // 1. Lưu tin nhắn của USER
    const userMessage = await this.messageRepo.save(
      this.messageRepo.create({
        conversation_id: conversationId,
        sender: MessageSender.USER,
        content: dto.query,
      }),
    );

    // 2. Gọi RagProxyService.queryCisco(query, recentHistory)
    const startT = Date.now();
    const aiResult = await this.ragProxyService.queryCisco(
      dto.query,
      recentHistory,
    );
    const resolvedExecMs = Math.round(
      aiResult.execution_time_ms || Date.now() - startT,
    );

    // 3. Lưu tin nhắn của ASSISTANT (lưu thời gian phản hồi ms vào content_bonus)
    const assistantMessage = await this.messageRepo.save(
      this.messageRepo.create({
        conversation_id: conversationId,
        sender: MessageSender.ASSISTANT,
        content: aiResult.answer,
        content_bonus: String(resolvedExecMs),
      }),
    );

    // 4. Bulk insert Snapshot Citations vào bảng citations
    const savedCitations = await this.bulkInsertCitations(
      assistantMessage.message_id,
      aiResult.citations,
    );

    // 5. Cập nhật updated_at của conversation
    conversation.updated_at = new Date();
    await this.conversationRepo.save(conversation);

    return {
      conversation_id: conversationId,
      retrieval_status: aiResult.retrieval_status,
      execution_time_ms: resolvedExecMs,
      user_message: userMessage,
      assistant_message: {
        ...assistantMessage,
        execution_time_ms: resolvedExecMs,
        citations: savedCitations,
      },
    };
  }

  async prepareQueryStream(conversationId: number, query: string) {
    const conversation = await this.conversationRepo.findOne({
      where: { conversation_id: conversationId },
    });

    if (!conversation) {
      throw new NotFoundException(
        `Không tìm thấy cuộc trò chuyện ID=${conversationId}`,
      );
    }
    this.assertNotClosedTroubleshooting(conversation, 'gửi thêm tin nhắn');

    const recentHistory = await this.getRecentChatHistory(conversationId, 3);

    const userMessage = await this.messageRepo.save(
      this.messageRepo.create({
        conversation_id: conversationId,
        sender: MessageSender.USER,
        content: query,
      }),
    );

    const aiStream = await this.ragProxyService.queryCiscoStream(
      query,
      recentHistory,
    );

    return {
      conversation,
      userMessage,
      aiStream,
    };
  }

  async finalizeQueryStream(
    conversation: Conversation,
    userMessage: Message,
    retrievalStatus: string,
    answer: string,
    citations: CitationItemPayload[],
    executionTimeMs: number,
  ) {
    const resolvedExecMs = Math.max(1, Math.round(executionTimeMs || 0));

    const assistantMessage = await this.messageRepo.save(
      this.messageRepo.create({
        conversation_id: conversation.conversation_id,
        sender: MessageSender.ASSISTANT,
        content: answer,
        content_bonus: String(resolvedExecMs),
      }),
    );

    const savedCitations = await this.bulkInsertCitations(
      assistantMessage.message_id,
      citations || [],
    );

    conversation.updated_at = new Date();
    await this.conversationRepo.save(conversation);

    return {
      conversation_id: conversation.conversation_id,
      retrieval_status: retrievalStatus,
      execution_time_ms: resolvedExecMs,
      user_message: userMessage,
      assistant_message: {
        ...assistantMessage,
        execution_time_ms: resolvedExecMs,
        citations: savedCitations,
      },
    };
  }

  async troubleshootInConversation(
    conversationId: number,
    dto: TroubleshootDto,
  ) {
    const conversation = await this.conversationRepo.findOne({
      where: { conversation_id: conversationId },
    });

    if (!conversation) {
      throw new NotFoundException(
        `Không tìm thấy cuộc trò chuyện ID=${conversationId}`,
      );
    }
    this.assertNotClosedTroubleshooting(
      conversation,
      'gửi thêm dữ liệu chẩn đoán',
    );

    const additionalContext =
      dto.additionalContext ?? dto.additional_context ?? '';
    const checkOutput = dto.checkOutput ?? dto.check_output ?? '';
    const remediationResults =
      dto.remediationResults ?? dto.remediation_results ?? '';
    const incomingCheckedIds =
      dto.checkedPlanIds ?? dto.checked_plan_ids ?? undefined;

    // Đọc lịch sử tin nhắn hiện có của phiên để tính Vòng chẩn đoán (cycle), mã PA tiếp theo và danh sách PA đã loại trừ
    const existingMessages = await this.messageRepo.find({
      where: { conversation_id: conversationId },
      order: { created_at: 'ASC', message_id: 'ASC' },
    });
    const priorRecord = this.syncAndGetTroubleshootRecord(
      conversation,
      existingMessages,
      incomingCheckedIds,
      remediationResults,
    );
    const extractedHistory =
      this.extractAllPlansAndHistoryFromMessages(existingMessages);
    const maxExistingActionId = extractedHistory.allPlans.reduce(
      (maxId, p) => Math.max(maxId, p.action_id),
      0,
    );
    const nextActionStartId = maxExistingActionId + 1;
    const currentCycle =
      dto.phase === 3
        ? Math.max(1, extractedHistory.cycleCount + (maxExistingActionId > 0 ? 1 : 0))
        : Math.max(1, priorRecord.current_cycle);

    const eliminatedSummaryLines = priorRecord.executed_plans.map(
      (ep) =>
        `- PA #${ep.action_id} (Vòng #${ep.cycle}): "${ep.title}" | Lệnh đã chạy: ${ep.cli_commands.replace(/\n+/g, '; ')} | Phản hồi hiện trường: ${ep.result_note || 'Chưa khắc phục được lỗi'}`,
    );
    for (const p of extractedHistory.allPlans) {
      if (!priorRecord.checked_plan_ids.includes(p.action_id)) {
        eliminatedSummaryLines.push(
          `- PA #${p.action_id} (Đã đề xuất ở Vòng #${p.cycle}): "${p.title}"`,
        );
      }
    }
    const eliminatedPlansText = eliminatedSummaryLines.join('\n');

    // 1. Xử lý lưu tin nhắn USER theo Pha
    let userContent = dto.symptom;
    let contentBonus: string | null = null;
    let savedCheckOutput: string | null = null;
    let savedRemediationResults: string | null = null;

    if (dto.phase === 1) {
      userContent = dto.symptom;
    } else if (dto.phase === 2) {
      userContent = `[Bổ sung hiện trường]: ${additionalContext}`;
      contentBonus = additionalContext;
    } else if (dto.phase === 3) {
      userContent = `[Output kiểm tra]: ${checkOutput}`;
      savedCheckOutput = checkOutput;
    } else if (dto.phase === 4) {
      userContent = `[Kết quả checklist]: ${remediationResults}`;
      savedRemediationResults = remediationResults;
    }

    const userMessage = await this.messageRepo.save(
      this.messageRepo.create({
        conversation_id: conversationId,
        sender: MessageSender.USER,
        content: userContent,
        content_bonus: contentBonus,
        check_output: savedCheckOutput,
        remediation_results: savedRemediationResults,
      }),
    );

    // 2. Gọi AI Engine qua RagProxyService (kèm thông tin Vòng chẩn đoán & Danh sách PA đã loại trừ)
    const startT = Date.now();
    const aiResult = await this.ragProxyService.troubleshoot({
      phase: dto.phase,
      symptom: dto.symptom,
      additional_context: additionalContext,
      check_output: checkOutput,
      remediation_results: remediationResults,
      cycle_number: currentCycle,
      eliminated_plans: eliminatedPlansText,
      next_action_start_id: nextActionStartId,
    });
    const resolvedExecMs = Math.round(
      aiResult.execution_time_ms || Date.now() - startT,
    );

    // 3. Format nội dung guidance kèm clarification_questions nếu có
    let assistantContent = aiResult.guidance || '';
    if (
      aiResult.clarification_questions &&
      aiResult.clarification_questions.length > 0
    ) {
      const questionsFormatted = aiResult.clarification_questions
        .map((q, idx) => `${idx + 1}. ${q}`)
        .join('\n');
      assistantContent = `${assistantContent}\n\nCâu hỏi làm rõ hiện trường:\n${questionsFormatted}`.trim();
    }

    // 4. Lưu tin nhắn ASSISTANT có cấu trúc (lưu thời gian phản hồi ms vào content_bonus)
    const assistantMessage = await this.messageRepo.save(
      this.messageRepo.create({
        conversation_id: conversationId,
        sender: MessageSender.ASSISTANT,
        content: assistantContent,
        content_bonus: String(resolvedExecMs),
        diagnosis: aiResult.diagnosis || aiResult.root_cause || null,
        cli_commands: aiResult.cli_commands || null,
        remediation_plans:
          aiResult.remediation_plans && aiResult.remediation_plans.length > 0
            ? JSON.stringify(aiResult.remediation_plans)
            : null,
      }),
    );

    // 5. Lưu Snapshot Citations
    const savedCitations = await this.bulkInsertCitations(
      assistantMessage.message_id,
      aiResult.citations,
    );

    // 6. Đóng phiên nếu hoàn tất (phase === 4), không bị từ chối/Fallback VÀ đã giải quyết xong (next_action_required_from === 'COMPLETED')
    const isRejectedOrFallback =
      aiResult.retrieval_status === 'OUT_OF_DOMAIN' ||
      aiResult.retrieval_status === 'FALLBACK';
    if (
      dto.phase === 4 &&
      !isRejectedOrFallback &&
      aiResult.next_action_required_from === 'COMPLETED'
    ) {
      conversation.status = ConversationStatus.CLOSED;
    }
    conversation.updated_at = new Date();
    await this.conversationRepo.save(conversation);

    // 7. Đồng bộ danh sách phương án đã thực hiện vào file executed_remediations.json
    const allMessagesAfter = [
      ...existingMessages,
      userMessage,
      assistantMessage,
    ];
    const updatedTroubleshootState = this.syncAndGetTroubleshootRecord(
      conversation,
      allMessagesAfter,
      incomingCheckedIds,
      remediationResults,
    );
    if (
      dto.phase === 4 &&
      !isRejectedOrFallback &&
      aiResult.next_action_required_from !== 'COMPLETED'
    ) {
      updatedTroubleshootState.current_cycle = currentCycle + 1;
      const store = this.readAllExecutedPlansStore();
      store[String(conversationId)] = updatedTroubleshootState;
      this.writeAllExecutedPlansStore(store);
    }

    return {
      conversation_id: conversationId,
      conversation_status: conversation.status,
      phase: aiResult.phase,
      retrieval_status: aiResult.retrieval_status,
      current_steps_completed: aiResult.current_steps_completed,
      next_action_required_from: aiResult.next_action_required_from,
      diagnosis: aiResult.diagnosis || null,
      clarification_questions: aiResult.clarification_questions || [],
      cli_commands: aiResult.cli_commands || null,
      root_cause: aiResult.root_cause || null,
      remediation_plans: aiResult.remediation_plans || [],
      guidance: aiResult.guidance,
      execution_time_ms: resolvedExecMs,
      troubleshoot_state: updatedTroubleshootState,
      user_message: userMessage,
      assistant_message: {
        ...assistantMessage,
        execution_time_ms: resolvedExecMs,
        citations: savedCitations,
      },
    };
  }
}
