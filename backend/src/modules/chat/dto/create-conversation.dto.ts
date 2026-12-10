import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Type } from 'class-transformer';
import { SessionType } from '../../../entities/conversation.entity';

export class CreateConversationDto {
  @IsString()
  @IsNotEmpty({ message: 'Tiêu đề cuộc trò chuyện không được để trống.' })
  title: string;

  @IsOptional()
  @IsEnum(SessionType)
  sessionType?: SessionType;

  @IsOptional()
  @IsEnum(SessionType)
  session_type?: SessionType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  user_id?: number;
}
