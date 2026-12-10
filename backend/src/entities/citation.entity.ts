import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Message } from './message.entity';

@Entity('citations')
export class Citation {
  @PrimaryGeneratedColumn({ name: 'citation_id' })
  citation_id: number;

  @Column({ type: 'int', name: 'message_id' })
  message_id: number;

  // Snapshot Citation Pattern: KHÔNG tạo foreign key cứng tới bảng chunks
  @Column({ type: 'varchar', length: 100 })
  chunk_id: string;

  @Column({ type: 'varchar', length: 255 })
  source_file: string;

  @Column({ type: 'int' })
  page_number: number;

  @Column({ type: 'varchar', length: 1023 })
  section_title: string;

  @Column({ type: 'text' })
  snippet_content: string;

  @Column({ type: 'float' })
  similarity_score: number;

  @ManyToOne(() => Message, (message) => message.citations, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'message_id' })
  message: Message;
}

