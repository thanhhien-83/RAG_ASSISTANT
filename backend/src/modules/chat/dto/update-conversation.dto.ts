import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ConversationStatus } from '../../../entities/conversation.entity';

export class UpdateConversationDto {
  @IsString()
  @IsNotEmpty({ message: 'Tên phiên hội thoại mới không được để trống.' })
  title: string;

  @IsOptional()
  @IsEnum(ConversationStatus)
  status?: ConversationStatus;
}

