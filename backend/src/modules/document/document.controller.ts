import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  Res,
  ParseIntPipe,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { DocumentService } from './document.service';
import { CreateDocumentDto } from './dto/create-document.dto';
import { RagProxyService } from '../rag-proxy/rag-proxy.service';

@Controller('documents')
export class DocumentController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly ragProxyService: RagProxyService,
  ) {}

  @Get()
  async getDocuments() {
    return this.documentService.findAllDocuments();
  }

  @Get('subtracted-pages')
  getSubtractedPages() {
    return this.documentService.getSubtractedPagesMap();
  }

  @Get('scope-topics')
  async getScopeTopics() {
    return this.documentService.getScopeTopics();
  }

  @Post('scope-topics/confirm')
  async confirmScopeTopics(
    @Body()
    body: {
      file_name?: string;
      topics: Array<{ name: string; description?: string }>;
    },
  ) {
    return this.documentService.confirmScopeTopics(body);
  }

  @Delete('scope-topics/:topicId')
  async deleteScopeTopic(@Param('topicId') topicId: string) {
    return this.documentService.deleteScopeTopic(topicId);
  }

  @Get('pdf/view')
  async viewHighlightedPdf(
    @Query('file') file: string,
    @Query('page') pageStr?: string,
    @Query('highlight') highlight?: string,
    @Query('chunk_id') chunkId?: string,
    @Res() res?: Response,
  ) {
    const page = Math.max(1, Number(pageStr) || 1);
    const { buffer, headers } = await this.ragProxyService.fetchHighlightedPdf(
      file,
      page,
      highlight || '',
      chunkId || '',
    );
    res!.setHeader('Content-Type', 'application/pdf');
    if (headers['content-disposition']) {
      res!.setHeader('Content-Disposition', headers['content-disposition']);
    } else {
      res!.setHeader('Content-Disposition', 'inline');
    }
    res!.send(buffer);
  }

  @Get('pdf/page-image')
  async viewHighlightedPageImage(
    @Query('file') file: string,
    @Query('page') pageStr?: string,
    @Query('highlight') highlight?: string,
    @Query('chunk_id') chunkId?: string,
    @Res() res?: Response,
  ) {
    const page = Math.max(1, Number(pageStr) || 1);
    const { buffer, headers } =
      await this.ragProxyService.fetchHighlightedPageImage(
        file,
        page,
        highlight || '',
        chunkId || '',
      );
    res!.setHeader('Content-Type', 'image/png');
    if (headers['x-total-pages']) {
      res!.setHeader('X-Total-Pages', headers['x-total-pages']);
    }
    if (headers['x-matched-count']) {
      res!.setHeader('X-Matched-Count', headers['x-matched-count']);
    }
    res!.setHeader(
      'Access-Control-Expose-Headers',
      'X-Total-Pages, X-Matched-Count',
    );
    res!.send(buffer);
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 100 * 1024 * 1024 },
    }),
  )
  async uploadDocumentFile(
    @UploadedFile() file: any,
    @Body('user_id') userIdStr?: string,
    @Body('file_name') explicitFileName?: string,
    @Body('subtracted_pages') subtractedPagesStr?: string,
  ) {
    const userId = userIdStr ? Number(userIdStr) : undefined;
    const subtractedPages = Math.max(
      0,
      Math.floor(Number(subtractedPagesStr) || 0),
    );
    return this.documentService.uploadAndExtractDocument(
      file,
      userId,
      explicitFileName,
      subtractedPages,
    );
  }

  @Post()
  async createDocument(@Body() dto: CreateDocumentDto) {
    return this.documentService.createDocument(dto);
  }

  @Delete(':id')
  async deleteDocument(@Param('id', ParseIntPipe) id: number) {
    return this.documentService.deleteDocument(id);
  }
}
