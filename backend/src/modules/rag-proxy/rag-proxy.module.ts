import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { RagProxyService } from './rag-proxy.service';

@Module({
  imports: [
    ConfigModule,
    HttpModule.register({
      timeout: 120000,
      maxRedirects: 5,
    }),
  ],
  providers: [RagProxyService],
  exports: [RagProxyService],
})
export class RagProxyModule {}

