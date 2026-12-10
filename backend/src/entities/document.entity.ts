import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
} from 'typeorm';
import { User } from './user.entity';
import { Chunk } from './chunk.entity';

@Entity('documents')
export class Document {
  @PrimaryGeneratedColumn({ name: 'document_id' })
  document_id: number;

  @Column({ type: 'int', name: 'user_id' })
  user_id: number;

  @Column({ type: 'varchar', length: 255 })
  file_name: string;

  @Column({ type: 'varchar', length: 500 })
  file_path: string;

  @Column({ type: 'int' })
  file_size: number;

  @Column({ type: 'int' })
  total_pages: number;

  @Column({ type: 'boolean', default: false })
  is_indexed: boolean;

  @CreateDateColumn({ type: 'datetime', name: 'uploaded_at' })
  uploaded_at: Date;

  @ManyToOne(() => User, (user) => user.documents, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @OneToMany(() => Chunk, (chunk) => chunk.document)
  chunks: Chunk[];
}

