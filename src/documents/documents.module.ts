import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DocumentsController } from './documents.controller';
import { PdfService } from './pdf.service';
import { Transaction } from '../transactions/transaction.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Transaction])],
  controllers: [DocumentsController],
  providers: [PdfService],
  exports: [PdfService],
})
export class DocumentsModule {}
