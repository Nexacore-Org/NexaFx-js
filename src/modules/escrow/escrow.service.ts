import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { withTransaction } from '../../common/helpers/with-transaction.helper';
import { WalletsService } from '../../wallet/wallets.service';
import { UsersService } from '../../users/users.service';
import { AccountFreezeService } from '../account-freeze/services/account-freeze.service';
import { EscrowHold, EscrowStatus } from './entities/escrow-hold.entity';
import { CreateEscrowDto } from './dto/create-escrow.dto';

export interface EscrowActor {
  id: string;
  role?: string;
}

export interface ListEscrowOptions {
  status?: EscrowStatus;
  role?: 'payer' | 'payee';
  page?: number;
  limit?: number;
}

export interface PaginatedEscrowHolds {
  data: EscrowHold[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Holds funds between two parties. Money moves only through
 * `WalletsService.adjustBalance(..., manager)` inside one database transaction,
 * and a hold leaves HELD exactly once (a conditional UPDATE), so a second
 * release or refund - or a release racing a refund - is rejected with 409.
 */
@Injectable()
export class EscrowService {
  constructor(
    @InjectRepository(EscrowHold)
    private readonly holds: Repository<EscrowHold>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly wallets: WalletsService,
    private readonly usersService: UsersService,
    private readonly accountFreezeService: AccountFreezeService,
  ) {}

  /** Debit the payer and record a HELD hold, atomically. */
  async hold(payerId: string, dto: CreateEscrowDto): Promise<EscrowHold> {
    if (dto.payeeId === payerId) {
      throw new BadRequestException('You cannot hold funds for yourself');
    }
    const currency = dto.currency.toUpperCase();

    // #1574: a frozen payer cannot move funds; the payee must exist (404 otherwise).
    await this.accountFreezeService.assertNotFrozen(payerId);
    const payee = await this.usersService.findById(dto.payeeId);
    // #1727: reject payees that cannot receive funds (deactivated, closed or frozen).
    if (payee && (payee as { isActive?: boolean }).isActive === false) {
      throw new BadRequestException('Payee account is deactivated');
    }
    if (payee && (payee as { status?: string }).status === 'closed') {
      throw new BadRequestException('Payee account is closed');
    }
    await this.accountFreezeService.assertNotFrozen(dto.payeeId);

    return withTransaction(this.dataSource, async (manager) => {
      // Throws "Insufficient balance" (400) if the payer cannot cover it.
      await this.wallets.adjustBalance(payerId, currency, -dto.amount, manager);

      const hold = manager.create(EscrowHold, {
        payerId,
        payeeId: dto.payeeId,
        amount: dto.amount,
        currency,
        status: EscrowStatus.HELD,
        releaseAfter: dto.releaseAfter ? new Date(dto.releaseAfter) : null,
        resolvedAt: null,
      });
      return manager.save(EscrowHold, hold);
    });
  }

  /** Pay the held funds to the payee. Only the payer may release. */
  async release(id: string, actor: EscrowActor): Promise<EscrowHold> {
    return this.resolve(id, EscrowStatus.RELEASED, (hold) => {
      if (hold.payerId !== actor.id) {
        throw new ForbiddenException('Only the payer can release escrowed funds');
      }
      return hold.payeeId;
    });
  }

  /** Return the held funds to the payer. The payee or an admin may refund. */
  async refund(id: string, actor: EscrowActor): Promise<EscrowHold> {
    return this.resolve(id, EscrowStatus.REFUNDED, (hold) => {
      if (hold.payeeId !== actor.id && actor.role !== 'admin') {
        throw new ForbiddenException('Only the payee or an admin can refund escrowed funds');
      }
      return hold.payerId;
    });
  }

  /** Paginated, filterable list of holds the user is party to. */
  async listForUser(
    userId: string,
    options: ListEscrowOptions = {},
  ): Promise<PaginatedEscrowHolds> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(100, Math.max(1, options.limit ?? 20));

    const qb = this.holds.createQueryBuilder('h');
    if (options.role === 'payer') {
      qb.where('h.payerId = :userId', { userId });
    } else if (options.role === 'payee') {
      qb.where('h.payeeId = :userId', { userId });
    } else {
      qb.where('h.payerId = :userId OR h.payeeId = :userId', { userId });
    }
    if (options.status) {
      qb.andWhere('h.status = :status', { status: options.status });
    }

    const [data, total] = await qb
      .orderBy('h.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { data, total, page, limit };
  }

  /** Fetch a single hold, scoped to its parties or an admin. */
  async findOneForActor(id: string, actor: EscrowActor): Promise<EscrowHold> {
    const hold = await this.holds.findOne({ where: { id } });
    if (!hold) {
      throw new NotFoundException(`Escrow ${id} not found`);
    }
    if (
      hold.payerId !== actor.id &&
      hold.payeeId !== actor.id &&
      actor.role !== 'admin'
    ) {
      throw new ForbiddenException('You are not a party to this escrow');
    }
    return hold;
  }

  /**
   * Shared transition: authorise, flip HELD -> `to` with a conditional UPDATE
   * (409 if it is no longer HELD), then credit the beneficiary - all in one transaction.
   */
  private async resolve(
    id: string,
    to: EscrowStatus.RELEASED | EscrowStatus.REFUNDED,
    authorise: (hold: EscrowHold) => string,
  ): Promise<EscrowHold> {
    return withTransaction(this.dataSource, async (manager) => {
      const hold = await manager.findOne(EscrowHold, { where: { id } });
      if (!hold) {
        throw new NotFoundException(`Escrow ${id} not found`);
      }
      const beneficiaryId = authorise(hold);

      // #1727: a frozen beneficiary cannot receive the funds.
      await this.accountFreezeService.assertNotFrozen(beneficiaryId);

      const resolvedAt = new Date();
      const claimed = await manager.update(
        EscrowHold,
        { id, status: EscrowStatus.HELD },
        { status: to, resolvedAt },
      );
      if (!claimed.affected) {
        throw new ConflictException(`Escrow is already ${hold.status.toLowerCase()}`);
      }

      await this.wallets.adjustBalance(beneficiaryId, hold.currency, Number(hold.amount), manager);

      // Re-read the persisted entity so the response reflects stored values.
      return manager.findOneOrFail(EscrowHold, { where: { id } });
    });
  }
}
