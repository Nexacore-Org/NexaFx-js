import {
  Controller,
  Get,
  Put,
  Patch,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { NotificationPreferencesService } from './notification-preferences.service';
import { UpdatePreferencesRequestDto } from './dto/update-preferences.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

interface AuthenticatedRequest {
  user?: {
    sub?: string;
  };
}

@UseGuards(JwtAuthGuard)
@Controller('notification-preferences')
export class NotificationPreferencesController {
  constructor(
    private readonly preferencesService: NotificationPreferencesService,
  ) {}

  @Get()
  getPreferences(@Req() req: AuthenticatedRequest) {
    const userId = req.user?.sub ?? '';
    return this.preferencesService.getPreferences(userId);
  }

  /** Replaces all preferences; pairs left out go back to their defaults. */
  @Put()
  @HttpCode(HttpStatus.OK)
  updatePreferences(
    @Req() req: AuthenticatedRequest,
    @Body() body: UpdatePreferencesRequestDto,
  ) {
    const userId = req.user?.sub ?? '';
    return this.preferencesService.replacePreferences(userId, body.preferences);
  }

  /** Merges: only the pairs and fields sent are changed. */
  @Patch()
  @HttpCode(HttpStatus.OK)
  patchPreferences(
    @Req() req: AuthenticatedRequest,
    @Body() body: UpdatePreferencesRequestDto,
  ) {
    const userId = req.user?.sub ?? '';
    return this.preferencesService.updatePreferences(userId, body.preferences);
  }
}
