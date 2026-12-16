import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  UseGuards,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { StatementQueryDto } from './dto/statement-query.dto';
import { StatementsService } from './statements.service';

type RequestWithUser = {
  user?: {
    sub?: string;
    id?: string;
  };
};

@ApiTags('statements')
@Controller('statements')
export class StatementsController {
  constructor(private readonly statementsService: StatementsService) {}

  @UseGuards(JwtAuthGuard)
  @Get()
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @ApiOperation({ summary: 'Get a statement, or queue a long one' })
  async getStatement(
    @Req() request: RequestWithUser,
    @Query() query: StatementQueryDto,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const userId = request.user?.sub ?? request.user?.id ?? '';
    const result = await this.statementsService.generateStatement({
      userId,
      currency: query.currency ?? '',
      from: query.from ?? '',
      to: query.to ?? '',
      format: query.format,
    });

    if (result instanceof Uint8Array) {
      response?.setHeader('Content-Type', 'application/pdf');
      response?.setHeader(
        'Content-Disposition',
        'attachment; filename="statement.pdf"',
      );
      return new StreamableFile(result);
    }

    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Get('jobs/:id')
  @ApiOperation({ summary: 'State of a queued statement' })
  getJob(@Param('id') id: string, @Req() request: RequestWithUser) {
    const userId = request.user?.sub ?? request.user?.id ?? '';
    return this.statementsService.getJobStatus(id, userId);
  }
}
