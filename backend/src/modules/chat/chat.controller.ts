import {
  Controller,
  Post,
  Get,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Res,
  ParseIntPipe,
} from '@nestjs/common';
import { Response } from 'express';
import { ChatService } from './chat.service';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { UpdateConversationDto } from './dto/update-conversation.dto';
import { QueryDto } from './dto/query.dto';
import { TroubleshootDto } from './dto/troubleshoot.dto';

@Controller('chat')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post('conversations')
  async createConversation(@Body() dto: CreateConversationDto) {
    return this.chatService.createConversation(dto);
  }

  @Patch('conversations/:id')
  async updateConversationTitlePatch(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateConversationDto,
  ) {
    return this.chatService.updateConversationTitle(id, dto);
  }

  @Put('conversations/:id')
  async updateConversationTitlePut(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateConversationDto,
  ) {
    return this.chatService.updateConversationTitle(id, dto);
  }

  @Delete('conversations/:id')
  async deleteConversation(
    @Param('id', ParseIntPipe) id: number,
    @Query('user_id') userIdSnake?: string,
    @Query('userId') userIdCamel?: string,
    @Body() body?: { user_id?: number; userId?: number },
  ) {
    const rawUserId =
      userIdSnake ?? userIdCamel ?? body?.user_id ?? body?.userId;
    const parsedUserId = rawUserId !== undefined ? Number(rawUserId) : 1;
    return this.chatService.deleteConversation(id, parsedUserId);
  }

  @Get('conversations')
  async getConversations(
    @Query('user_id') userIdSnake?: string,
    @Query('userId') userIdCamel?: string,
  ) {
    const parsedUserId = Number(userIdSnake ?? userIdCamel ?? 1) || 1;
    return this.chatService.getConversationsByUser(parsedUserId);
  }

  @Get('conversations/:id/messages')
  async getConversationMessages(@Param('id', ParseIntPipe) id: number) {
    return this.chatService.getConversationMessages(id);
  }

  @Post('conversations/:id/query')
  async queryCisco(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: QueryDto,
  ) {
    return this.chatService.queryInConversation(id, dto);
  }

  @Post('conversations/:id/query/stream')
  async queryCiscoStream(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: QueryDto,
    @Res() res: Response,
  ) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const startT = Date.now();
    try {
      const { conversation, userMessage, aiStream } =
        await this.chatService.prepareQueryStream(id, dto.query);

      let buffer = '';
      let accumulatedAnswer = '';
      let metaSent = false;
      let streamFinished = false;

      aiStream.on('data', async (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';

        for (const rawEvent of events) {
          const line = rawEvent.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.replace(/^data:\s*/, '');
          try {
            const parsed = JSON.parse(jsonStr);
            if (parsed.type === 'meta') {
              metaSent = true;
              const metaExecMs = Math.round(
                parsed.execution_time_ms || Date.now() - startT,
              );
              res.write(
                `data: ${JSON.stringify({
                  type: 'meta',
                  user_message: userMessage,
                  retrieval_status: parsed.retrieval_status || 'SUCCESS',
                  execution_time_ms: metaExecMs,
                })}\n\n`,
              );
            } else if (parsed.type === 'token') {
              if (!metaSent) {
                metaSent = true;
                res.write(
                  `data: ${JSON.stringify({
                    type: 'meta',
                    user_message: userMessage,
                    retrieval_status: 'SUCCESS',
                    execution_time_ms: Date.now() - startT,
                  })}\n\n`,
                );
              }
              const tokenContent = parsed.content || '';
              accumulatedAnswer += tokenContent;
              res.write(
                `data: ${JSON.stringify({
                  type: 'token',
                  content: tokenContent,
                })}\n\n`,
              );
            } else if (parsed.type === 'done' && !streamFinished) {
              streamFinished = true;
              const finalAnswer = (parsed.answer || accumulatedAnswer).trim();
              const resolvedMs = Math.round(
                parsed.execution_time_ms || Date.now() - startT,
              );
              const result = await this.chatService.finalizeQueryStream(
                conversation,
                userMessage,
                parsed.retrieval_status || 'SUCCESS',
                finalAnswer,
                parsed.citations || [],
                resolvedMs,
              );
              res.write(`data: ${JSON.stringify({ type: 'done', result })}\n\n`);
              res.end();
            } else if (parsed.type === 'error' && !streamFinished) {
              streamFinished = true;
              res.write(
                `data: ${JSON.stringify({
                  type: 'error',
                  message: parsed.message || 'Lỗi xử lý SSE từ AI Engine',
                })}\n\n`,
              );
              res.end();
            }
          } catch {
            // Bỏ qua mảnh JSON chưa hoàn chỉnh
          }
        }
      });

      aiStream.on('end', async () => {
        if (!streamFinished) {
          streamFinished = true;
          if (accumulatedAnswer.trim()) {
            const resolvedMs = Date.now() - startT;
            const result = await this.chatService.finalizeQueryStream(
              conversation,
              userMessage,
              'SUCCESS',
              accumulatedAnswer.trim(),
              [],
              resolvedMs,
            );
            res.write(`data: ${JSON.stringify({ type: 'done', result })}\n\n`);
          }
          res.end();
        }
      });

      aiStream.on('error', (streamErr: any) => {
        if (!streamFinished) {
          streamFinished = true;
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              message: streamErr?.message || 'Lỗi kết nối luồng AI Engine',
            })}\n\n`,
          );
          res.end();
        }
      });
    } catch (err: any) {
      res.write(
        `data: ${JSON.stringify({
          type: 'error',
          message: err.message || 'Lỗi xử lý SSE',
        })}\n\n`,
      );
      res.end();
    }
  }

  @Post('conversations/:id/troubleshoot')
  async troubleshoot(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: TroubleshootDto,
  ) {
    return this.chatService.troubleshootInConversation(id, dto);
  }

  @Put('conversations/:id/executed-plans')
  async updateExecutedPlansPut(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      checkedPlanIds?: number[];
      checked_plan_ids?: number[];
      note?: string;
    },
  ) {
    const ids = body?.checkedPlanIds ?? body?.checked_plan_ids ?? [];
    return this.chatService.saveExecutedPlansForConversation(
      id,
      ids,
      body?.note,
    );
  }

  @Patch('conversations/:id/executed-plans')
  async updateExecutedPlansPatch(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      checkedPlanIds?: number[];
      checked_plan_ids?: number[];
      note?: string;
    },
  ) {
    const ids = body?.checkedPlanIds ?? body?.checked_plan_ids ?? [];
    return this.chatService.saveExecutedPlansForConversation(
      id,
      ids,
      body?.note,
    );
  }
}
