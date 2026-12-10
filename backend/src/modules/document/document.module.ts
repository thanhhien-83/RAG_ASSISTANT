import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Document } from '../../entities/document.entity';
import { User } from '../../entities/user.entity';
import { Chunk } from '../../entities/chunk.entity';
import { RagProxyModule } from '../rag-proxy/rag-proxy.module';
import { DocumentController } from './document.controller';
import { DocumentService } from './document.service';

@Module({
  imports: [TypeOrmModule.forFeature([Document, User, Chunk]), RagProxyModule],
  controllers: [DocumentController],
  providers: [DocumentService],
  exports: [DocumentService],
})
export class DocumentModule {}
