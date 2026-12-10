import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Feedback } from '../../entities/feedback.entity';
import { Message } from '../../entities/message.entity';
import { User, UserRole } from '../../entities/user.entity';
import { CreateFeedbackDto } from './dto/create-feedback.dto';

@Injectable()
export class FeedbackService {
  constructor(
    @InjectRepository(Feedback)
    private readonly feedbackRepo: Repository<Feedback>,
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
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

  async createOrUpdateFeedback(dto: CreateFeedbackDto, userId = 1) {
    const targetMessageId = dto.messageId ?? dto.message_id;
    if (!targetMessageId) {
      throw new BadRequestException('Thiếu messageId cần đánh giá.');
    }

    const message = await this.messageRepo.findOne({
      where: { message_id: targetMessageId },
    });
    if (!message) {
      throw new NotFoundException(
        `Không tìm thấy tin nhắn ID=${targetMessageId}`,
      );
    }

    const validUserId = await this.ensureDefaultUser(userId);

    const existing = await this.feedbackRepo.findOne({
      where: { message_id: targetMessageId },
    });

    if (existing) {
      existing.rating = dto.rating;
      existing.comment = dto.comment ?? null;
      existing.user_id = validUserId;
      return this.feedbackRepo.save(existing);
    }

    const feedback = this.feedbackRepo.create({
      message_id: targetMessageId,
      user_id: validUserId,
      rating: dto.rating,
      comment: dto.comment ?? null,
    });

    return this.feedbackRepo.save(feedback);
  }
}

