import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeeRevenueController } from './fee-revenue.controller';
import { FeeRecord } from '../fees/fee-record.entity';

@Module({
  imports: [TypeOrmModule.forFeature([FeeRecord])],
  controllers: [FeeRevenueController],
})
export class FeeRevenueModule {}
