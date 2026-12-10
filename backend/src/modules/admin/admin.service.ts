import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from '../../entities/user.entity';
import { Document } from '../../entities/document.entity';
import { Chunk } from '../../entities/chunk.entity';
import { Conversation } from '../../entities/conversation.entity';
import { Message } from '../../entities/message.entity';
import { Citation } from '../../entities/citation.entity';
import { Feedback, FeedbackRating } from '../../entities/feedback.entity';
import { LockUserDto } from './dto/lock-user.dto';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Document)
    private readonly documentRepo: Repository<Document>,
    @InjectRepository(Chunk)
    private readonly chunkRepo: Repository<Chunk>,
    @InjectRepository(Conversation)
    private readonly conversationRepo: Repository<Conversation>,
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(Citation)
    private readonly citationRepo: Repository<Citation>,
    @InjectRepository(Feedback)
    private readonly feedbackRepo: Repository<Feedback>,
  ) {}

  async getSystemOverviewStats() {
    const [
      totalDocuments,
      totalChunks,
      totalUsers,
      totalAdmins,
      totalConversations,
      totalMessages,
      totalFeedbacks,
      likeFeedbacks,
      dislikeFeedbacks,
      onlineUsers,
    ] = await Promise.all([
      this.documentRepo.count(),
      this.chunkRepo.count(),
      this.userRepo.count({ where: { role: UserRole.USER } }),
      this.userRepo.count({ where: { role: UserRole.ADMIN } }),
      this.conversationRepo.count(),
      this.messageRepo.count(),
      this.feedbackRepo.count(),
      this.feedbackRepo.count({ where: { rating: FeedbackRating.LIKE } }),
      this.feedbackRepo.count({ where: { rating: FeedbackRating.DISLIKE } }),
      this.userRepo.count({ where: { is_online: true } }),
    ]);

    // 1. Thống kê lượt truy xuất đối với từng tài liệu
    // Kết hợp danh sách tài liệu trong bảng documents và thống kê từ bảng citations
    const allDocuments = await this.documentRepo.find({
      order: { uploaded_at: 'DESC' },
    });

    const citationCountsRaw = await this.citationRepo
      .createQueryBuilder('c')
      .select('c.source_file', 'source_file')
      .addSelect('COUNT(c.citation_id)', 'retrieval_count')
      .addSelect('ROUND(AVG(c.similarity_score), 4)', 'avg_similarity_score')
      .groupBy('c.source_file')
      .orderBy('retrieval_count', 'DESC')
      .getRawMany();

    const citationMap = new Map<
      string,
      { retrieval_count: number; avg_similarity_score: number }
    >();

    for (const row of citationCountsRaw) {
      citationMap.set(row.source_file, {
        retrieval_count: Number(row.retrieval_count) || 0,
        avg_similarity_score: Number(row.avg_similarity_score) || 0,
      });
    }

    const documentUsageMap = new Map<
      string,
      {
        document_id: number | null;
        file_name: string;
        total_pages: number | null;
        is_indexed: boolean;
        retrieval_count: number;
        avg_similarity_score: number;
      }
    >();

    for (const doc of allDocuments) {
      const stat = citationMap.get(doc.file_name);
      documentUsageMap.set(doc.file_name, {
        document_id: doc.document_id,
        file_name: doc.file_name,
        total_pages: doc.total_pages,
        is_indexed: doc.is_indexed,
        retrieval_count: stat ? stat.retrieval_count : 0,
        avg_similarity_score: stat ? stat.avg_similarity_score : 0,
      });
    }

    // Chỉ hiển thị các tài liệu hiện có trong hệ thống (bảng documents)
    const documentRetrievals = Array.from(documentUsageMap.values()).sort(
      (a, b) => b.retrieval_count - a.retrieval_count,
    );

    // 2. Danh sách Top 10 feedback
    const topFeedbacks = await this.feedbackRepo.find({
      relations: [
        'message',
        'message.conversation',
        'message.citations',
        'user',
      ],
      order: { created_at: 'DESC', feedback_id: 'DESC' },
      take: 10,
    });

    const formattedTopFeedbacks = topFeedbacks.map((fb) => ({
      feedback_id: fb.feedback_id,
      message_id: fb.message_id,
      rating: fb.rating,
      comment: fb.comment,
      created_at: fb.created_at,
      user: fb.user
        ? {
            user_id: fb.user.user_id,
            username: fb.user.username,
            full_name: fb.user.full_name,
            email: fb.user.email,
          }
        : null,
      message: fb.message
        ? {
            message_id: fb.message.message_id,
            conversation_id: fb.message.conversation_id,
            conversation_title: fb.message.conversation?.title || null,
            content: fb.message.content,
            created_at: fb.message.created_at,
            citations: fb.message.citations || [],
          }
        : null,
    }));

    return {
      counters: {
        total_documents: totalDocuments,
        total_chunks: totalChunks,
        total_users: totalUsers,
        total_admins: totalAdmins,
        total_accounts: totalUsers + totalAdmins,
        total_conversations: totalConversations,
        total_messages: totalMessages,
        total_feedbacks: totalFeedbacks,
        like_feedbacks: likeFeedbacks,
        dislike_feedbacks: dislikeFeedbacks,
        online_users: onlineUsers,
      },
      document_retrievals: documentRetrievals,
      top_feedbacks: formattedTopFeedbacks,
    };
  }

  async getAllUsers() {
    const users = await this.userRepo.find({
      order: { created_at: 'DESC', user_id: 'ASC' },
    });

    return users.map((u) => ({
      user_id: u.user_id,
      username: u.username,
      email: u.email,
      full_name: u.full_name,
      role: u.role,
      is_active: u.is_active,
      is_online: u.is_online,
      last_online: u.last_online,
      created_at: u.created_at,
    }));
  }

  async toggleOrSetUserLock(userId: number, dto?: LockUserDto) {
    const user = await this.userRepo.findOne({
      where: { user_id: userId },
    });

    if (!user) {
      throw new NotFoundException(`Không tìm thấy người dùng ID=${userId}`);
    }

    const explicitStatus = dto?.is_active ?? dto?.isActive;
    user.is_active =
      typeof explicitStatus === 'boolean' ? explicitStatus : !user.is_active;

    // Nếu tài khoản bị khóa (lock), tự động ngắt trạng thái trực tuyến
    if (!user.is_active) {
      user.is_online = false;
    }

    const saved = await this.userRepo.save(user);

    return {
      message: saved.is_active
        ? 'Đã mở khóa (Unlock) tài khoản người dùng.'
        : 'Đã khóa (Lock) tài khoản người dùng.',
      user: {
        user_id: saved.user_id,
        username: saved.username,
        email: saved.email,
        full_name: saved.full_name,
        role: saved.role,
        is_active: saved.is_active,
        is_online: saved.is_online,
        last_online: saved.last_online,
      },
    };
  }
}

