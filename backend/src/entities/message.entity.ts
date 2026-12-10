import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  JoinColumn,
} from 'typeorm';
import { Conversation } from './conversation.entity';
import { Citation } from './citation.entity';
import { Feedback } from './feedback.entity';

export enum MessageSender {
  USER = 'USER',
  ASSISTANT = 'ASSISTANT',
}

@Entity('messages')
export class Message {
  @PrimaryGeneratedColumn({ name: 'message_id' })
  message_id: number;

  @Column({ type: 'int', name: 'conversation_id' })
  conversation_id: number;

  @Column({
    type: 'enum',
    enum: MessageSender,
  })
  sender: MessageSender;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'text', nullable: true })
  diagnosis: string | null;

  @Column({ type: 'text', nullable: true })
  content_bonus: string | null;

  @Column({ type: 'text', nullable: true })
  cli_commands: string | null;

  @Column({ type: 'text', nullable: true })
  check_output: string | null;

  @Column({ type: 'text', nullable: true })
  remediation_plans: string | null;

  @Column({ type: 'text', nullable: true })
  remediation_results: string | null;

  @CreateDateColumn({ type: 'datetime', name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => Conversation, (conversation) => conversation.messages, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'conversation_id' })
  conversation: Conversation;

  @OneToMany(() => Citation, (citation) => citation.message)
  citations: Citation[];

  @OneToOne(() => Feedback, (feedback) => feedback.message)
  feedback: Feedback;
}

