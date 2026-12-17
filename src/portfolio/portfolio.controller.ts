import { Body, Controller, Get, Post, UseGuards, Request } from '@nestjs/common';
import { IsArray, IsNumber, IsOptional, IsString, ValidateNested, ArrayMinSize, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { PortfolioService } from './portfolio.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

export class RebalanceTargetDto {
  @IsString()
  asset: string;

  @IsNumber()
  @Min(0)
  targetWeight: number;
}

export class RebalanceRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RebalanceTargetDto)
  targets: RebalanceTargetDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  threshold?: number;
}

@Controller('portfolio')
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) {}

  @UseGuards(JwtAuthGuard)
  @Get('rebalance')
  async getRebalance(@Request() req) {
    return this.portfolioService.getHistory(req.user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Post('rebalance')
  async rebalance(@Request() req, @Body() body: RebalanceRequestDto) {
    return this.portfolioService.rebalance({
      ...body,
      userId: req.user.id,
    });
  }
}
