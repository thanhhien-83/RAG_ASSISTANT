import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToOne,
  JoinColumn,
} from 'typeorm';
import { Message } from './message.entity';
import { User } from './user.entity';

export enum FeedbackRating {
  LIKE = 'LIKE',
  DISLIKE = 'DISLIKE',
}

@Entity('feedbacks')
export class Feedback {
  @PrimaryGeneratedColumn({ name: 'feedback_id' })
  feedback_id: number;

  @Column({ type: 'int', name: 'message_id', unique: true })
  message_id: number;

  @Column({ type: 'int', name: 'user_id' })
  user_id: number;

  @Column({
    type: 'enum',
    enum: FeedbackRating,
  })
  rating: FeedbackRating;

  @Column({ type: 'text', nullable: true })
  comment: string | null;

  @CreateDateColumn({ type: 'datetime', name: 'created_at' })
  created_at: Date;

  @OneToOne(() => Message, (message) => message.feedback, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'message_id' })
  message: Message;

  @ManyToOne(() => User, (user) => user.feedbacks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}

