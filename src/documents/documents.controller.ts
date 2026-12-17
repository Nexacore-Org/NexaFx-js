import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import {
  Controller,
  BadRequestException,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Req,
  Res,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Response } from 'express';
import { Readable } from 'stream';
import { PdfService } from './pdf.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  Transaction,
  TransactionStatus,
} from '../transactions/transaction.entity';

interface AuthenticatedRequest {
  user?: {
    sub?: string;
  };
}

@ApiTags('documents')
@ApiBearerAuth('access-token')
@Controller()
export class DocumentsController {
  constructor(
    private readonly pdfService: PdfService,
    @InjectRepository(Transaction)
    private readonly transactionRepo: Repository<Transaction>,
  ) {}

  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Download statement' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'Success' })
  @Get('statements/:userId')
  async downloadStatement(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query() query: StatementQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    if (request.user?.sub !== userId) {
      throw new UnauthorizedException(
        'You can only download your own statements',
      );
    }
    const pdf = await this.pdfService.generateStatementPdf({
      user: {
        id: userId,
        email: `${userId}@example.com`,
        firstName: 'Account',
        lastName: 'Holder',
      },
      currency: 'EUR',
      period: {
        from:
          query.from ??
          new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
        to: query.to ?? new Date().toISOString(),
      },
      openingBalance: 0,
      closingBalance: 0,
      lines: [],
      generatedAt: new Date().toISOString(),
    } satisfies StatementView);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="statement-${userId}.pdf"`,
    );
    Readable.from(Buffer.from(pdf)).pipe(res);
  }

  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Download receipt' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'Success' })
  @Get('transactions/:id/receipt')
  async downloadReceipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    const transaction = await this.transactionRepo.findOne({
      where: { id },
      relations: { sender: true, receiver: true },
      select: {
        id: true,
        senderId: true,
        receiverId: true,
        amount: true,
        currency: true,
        fee: true,
        status: true,
        reference: true,
        receiptNumber: true,
        createdAt: true,
        completedAt: true,
        metadata: true,
        sender: { firstName: true, lastName: true, email: true },
        receiver: { firstName: true, lastName: true, email: true },
      },
    });
    if (!transaction) {
      throw new NotFoundException(`Transaction ${id} not found`);
    }
    const callerId = request.user?.sub;
    if (
      transaction.senderId !== callerId &&
      transaction.receiverId !== callerId
    ) {
      throw new ForbiddenException('You can only download your own receipts');
    }

    if (transaction.status !== TransactionStatus.COMPLETED) {
      throw new BadRequestException(
        'Receipts are only available for completed transactions',
      );
    }

    const pdf = await this.pdfService.generateReceiptPdf(transaction);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="receipt-${id}.pdf"`,
    );
    Readable.from(Buffer.from(pdf)).pipe(res);
  }
}
