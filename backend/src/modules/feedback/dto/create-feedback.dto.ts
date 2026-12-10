import { IsEnum, IsInt, IsOptional, IsString } from 'class-validator';
import { FeedbackRating } from '../../../entities/feedback.entity';

export class CreateFeedbackDto {
  @IsOptional()
  @IsInt()
  messageId?: number;

  @IsOptional()
  @IsInt()
  message_id?: number;

  @IsEnum(FeedbackRating)
  rating: FeedbackRating;

  @IsOptional()
  @IsString()
  comment?: string;
}

