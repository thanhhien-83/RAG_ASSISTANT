import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { Document } from './entities/document.entity';
import { Chunk } from './entities/chunk.entity';
import { Conversation } from './entities/conversation.entity';
import { Message } from './entities/message.entity';
import { Citation } from './entities/citation.entity';
import { Feedback } from './entities/feedback.entity';
import { RagProxyModule } from './modules/rag-proxy/rag-proxy.module';
import { ChatModule } from './modules/chat/chat.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { DocumentModule } from './modules/document/document.module';
import { AuthModule } from './modules/auth/auth.module';
import { AdminModule } from './modules/admin/admin.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'mysql',
        host: configService.get<string>('DB_HOST', process.env.DB_HOST || 'db'),
        port: Number(configService.get<number>('DB_PORT', 3306)),
        username: configService.get<string>(
          'DB_USER',
          process.env.DB_USER || 'cisco_admin',
        ),
        password: configService.get<string>(
          'DB_PASSWORD',
          process.env.DB_PASSWORD || 'cisco_secure_password',
        ),
        database: configService.get<string>(
          'DB_NAME',
          process.env.DB_NAME || 'rag_assistant',
        ),
        entities: [
          User,
          Document,
          Chunk,
          Conversation,
          Message,
          Citation,
          Feedback,
        ],
        synchronize: false,
        charset: 'utf8mb4',
      }),
    }),
    RagProxyModule,
    ChatModule,
    FeedbackModule,
    DocumentModule,
    AuthModule,
    AdminModule,
  ],
})
export class AppModule {}
