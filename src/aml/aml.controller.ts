import { ListScreeningsQueryDto } from './dto/list-screenings-query.dto';
import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Req,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  AmlScreeningService,
} from './aml-screening.service';
import { ScreenTransactionDto, ScreenUserDto } from './dto/screen.dto';
import { ReviewScreeningDto } from './dto/review-screening.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';

interface AuthenticatedRequest {
  user?: {
    sub?: string;
  };
}

@Controller()
export class AmlController {
  constructor(private readonly screeningService: AmlScreeningService) {}

  @Roles(Role.ADMIN, Role.COMPLIANCE)
  @UseGuards(JwtAuthGuard)
  @Post('aml/screen/user')
  @HttpCode(HttpStatus.CREATED)
  screenUser(@Body() input: ScreenUserDto) {
    return this.screeningService.screenUser(input);
  }

  @Roles(Role.ADMIN, Role.COMPLIANCE)
  @UseGuards(JwtAuthGuard)
  @Post('aml/screen/transaction')
  @HttpCode(HttpStatus.CREATED)
  screenTransaction(@Body() input: ScreenTransactionDto) {
    return this.screeningService.screenTransaction(input);
  }

  @Roles(Role.ADMIN, Role.COMPLIANCE)
  @UseGuards(JwtAuthGuard)
  @Get('admin/aml')
  findAll(@Query() query: ListScreeningsQueryDto) {
    const { userId, riskLevel, page, limit } = query;
    return this.screeningService.findAll({ userId, riskLevel, page, limit });
  }

  @Roles(Role.ADMIN, Role.COMPLIANCE)
  @UseGuards(JwtAuthGuard)
  @Get('admin/aml/:id')
  findById(@Param('id', ParseUUIDPipe) id: string) {
    return this.screeningService.findById(id);
  }

  @Roles(Role.ADMIN, Role.COMPLIANCE)
  @UseGuards(JwtAuthGuard)
  @Patch('admin/aml/:id/review')
  @HttpCode(HttpStatus.OK)
  review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewScreeningDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const reviewedBy = req.user?.sub ?? '';
    return this.screeningService.review(
      id,
      reviewedBy,
      body.notes ?? '',
      body.disposition,
    );
  }
}
