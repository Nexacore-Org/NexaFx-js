import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EscrowService } from './escrow.service';
import { EscrowHold, EscrowStatus } from './entities/escrow-hold.entity';
import { ListEscrowDto, EscrowListRole } from './dto/list-escrow.dto';

const PAYER = '11111111-1111-4111-8111-111111111111';
const PAYEE = '22222222-2222-4222-8222-222222222222';

function build(initial?: Partial<EscrowHold>) {
  let row: Partial<EscrowHold> | null = initial
    ? { id: 'h1', ...initial }
    : null;

  const queryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  };

  const holds = {
    createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    findOne: jest.fn().mockImplementation(() => (row ? { ...row } : null)),
  };

  const manager = {
    create: jest.fn((_e: unknown, v: object) => ({ id: 'h-new', ...v })),
    save: jest.fn((_e: unknown, v: Partial<EscrowHold>) => {
      row = v;
      return v;
    }),
    findOne: jest.fn((): Partial<EscrowHold> | null =>
      row ? { ...row } : null,
    ),
    update: jest.fn(
      (_e: unknown, where: Partial<EscrowHold>, patch: Partial<EscrowHold>) => {
        if (!row || row.status !== where.status) return { affected: 0 };
        Object.assign(row, patch);
        return { affected: 1 };
      },
    ),
  };

  const queryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    isTransactionActive: true,
    manager,
  };

  const dataSource = {
    createQueryRunner: jest.fn(() => queryRunner),
  };

  const wallets = {
    adjustBalance: jest.fn().mockResolvedValue(undefined),
  };

  const usersService = {
    findById: jest.fn().mockResolvedValue({ id: PAYEE, isActive: true }),
  };

  const accountFreezeService = {
    assertNotFrozen: jest.fn().mockResolvedValue(undefined),
  };

  const service = new EscrowService(
    holds as ConstructorParameters<typeof EscrowService>[0],
    dataSource as ConstructorParameters<typeof EscrowService>[1],
    wallets as ConstructorParameters<typeof EscrowService>[2],
    usersService as ConstructorParameters<typeof EscrowService>[3],
    accountFreezeService as ConstructorParameters<typeof EscrowService>[4],
  );

  return {
    service,
    wallets,
    manager,
    queryRunner,
    queryBuilder,
    usersService,
    accountFreezeService,
    get: (): Partial<EscrowHold> | null => row,
  };
}
const held = (over: Partial<EscrowHold> = {}): Partial<EscrowHold> => ({
  payerId: PAYER,
  payeeId: PAYEE,
  amount: 50,
  currency: 'USD',
  status: EscrowStatus.HELD,
  ...over,
});

describe('EscrowService (#1381)', () => {
  describe('getById', () => {
    it('allows the payer to view escrow details', async () => {
      const { service } = build(held());

      await expect(service.getById('h1', { id: PAYER })).resolves.toMatchObject(
        {
          payerId: PAYER,
          payeeId: PAYEE,
        },
      );
    });

    it('allows the payee to view escrow details', async () => {
      const { service } = build(held());

      await expect(service.getById('h1', { id: PAYEE })).resolves.toMatchObject(
        {
          payerId: PAYER,
          payeeId: PAYEE,
        },
      );
    });

    it('allows an admin to view any escrow', async () => {
      const { service } = build(held());

      await expect(
        service.getById('h1', { id: 'admin-user', role: 'admin' }),
      ).resolves.toMatchObject({
        payerId: PAYER,
        payeeId: PAYEE,
      });
    });

    it('rejects unrelated users', async () => {
      const { service } = build(held());

      await expect(
        service.getById('h1', { id: 'unrelated-user' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns 404 for an unknown escrow', async () => {
      const { service } = build();

      await expect(service.getById('unknown', { id: PAYER })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('hold', () => {
    it('debits the payer through the transaction manager and records a HELD hold', async () => {
      const { service, wallets, get } = build();
      const hold = await service.hold(PAYER, {
        payeeId: PAYEE,
        amount: 50,
        currency: 'usd',
      });
      expect(wallets.adjustBalance).toHaveBeenCalledWith(
        PAYER,
        'USD',
        -50,
        expect.anything(),
      );
      expect(hold.status).toBe(EscrowStatus.HELD);
      expect(get().currency).toBe('USD');
    });

    it('rejects an inactive payee', async () => {
      const { service, usersService, wallets } = build();

      usersService.findById.mockResolvedValue({
        id: PAYEE,
        isActive: false,
      });

      await expect(
        service.hold(PAYER, {
          payeeId: PAYEE,
          amount: 50,
          currency: 'USD',
        }),
      ).rejects.toThrow('Inactive users cannot receive escrow funds');

      expect(wallets.adjustBalance).not.toHaveBeenCalled();
    });

    it('rolls back (and records nothing) when the payer cannot afford it', async () => {
      const { service, wallets, manager, queryRunner } = build();
      wallets.adjustBalance.mockRejectedValue(
        new BadRequestException('Insufficient balance'),
      );
      await expect(
        service.hold(PAYER, { payeeId: PAYEE, amount: 50, currency: 'USD' }),
      ).rejects.toThrow('Insufficient balance');
      expect(manager.save).not.toHaveBeenCalled();
      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
    });

    it('rejects a frozen payee', async () => {
      const { service, accountFreezeService, wallets } = build();

      accountFreezeService.assertNotFrozen.mockImplementation(
        (userId: string) =>
          userId === PAYEE
            ? Promise.reject(new ForbiddenException('Account is frozen'))
            : Promise.resolve(),
      );

      await expect(
        service.hold(PAYER, {
          payeeId: PAYEE,
          amount: 50,
          currency: 'USD',
        }),
      ).rejects.toThrow('Account is frozen');

      expect(wallets.adjustBalance).not.toHaveBeenCalled();
    });

    it('refuses to hold funds for yourself', async () => {
      const { service } = build();
      await expect(
        service.hold(PAYER, { payeeId: PAYER, amount: 5, currency: 'USD' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('release', () => {
    it('credits the payee and marks the hold RELEASED', async () => {
      const { service, wallets, get } = build(held());
      const result = await service.release('h1', { id: PAYER });
      expect(wallets.adjustBalance).toHaveBeenCalledWith(
        PAYEE,
        'USD',
        50,
        expect.anything(),
      );
      expect(result.status).toBe(EscrowStatus.RELEASED);
      expect(result.resolvedAt).toEqual(get().resolvedAt);
      expect(get().status).toBe(EscrowStatus.RELEASED);
    });

    it('only the payer may release', async () => {
      const { service, wallets } = build(held());
      await expect(service.release('h1', { id: PAYEE })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        service.release('h1', { id: 'admin', role: 'admin' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(wallets.adjustBalance).not.toHaveBeenCalled();
    });

    it('a second release is rejected with 409 and pays nothing twice', async () => {
      const { service, wallets } = build(held());
      await service.release('h1', { id: PAYER });
      await expect(service.release('h1', { id: PAYER })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(wallets.adjustBalance).toHaveBeenCalledTimes(1);
    });

    it('404s for an unknown hold', async () => {
      await expect(
        build().service.release('nope', { id: PAYER }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('refund', () => {
    it('credits the payer back; the payee or an admin may refund', async () => {
      const a = build(held());
      await a.service.refund('h1', { id: PAYEE });
      expect(a.wallets.adjustBalance).toHaveBeenCalledWith(
        PAYER,
        'USD',
        50,
        expect.anything(),
      );

      const b = build(held());
      await b.service.refund('h1', { id: 'someone', role: 'admin' });
      expect(b.get().status).toBe(EscrowStatus.REFUNDED);
    });

    it('the payer cannot refund their own hold', async () => {
      const { service } = build(held());
      await expect(service.refund('h1', { id: PAYER })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('rejects a refund after release, and a release after refund, with 409', async () => {
      const a = build(held());
      await a.service.release('h1', { id: PAYER });
      await expect(
        a.service.refund('h1', { id: PAYEE }),
      ).rejects.toBeInstanceOf(ConflictException);

      const b = build(held());
      await b.service.refund('h1', { id: PAYEE });
      await expect(
        b.service.release('h1', { id: PAYER }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('does not mark the hold resolved when the credit fails (the transaction rolls back)', async () => {
      const { service, wallets, queryRunner } = build(held());
      wallets.adjustBalance.mockRejectedValue(new Error('wallet down'));
      await expect(service.refund('h1', { id: PAYEE })).rejects.toThrow(
        'wallet down',
      );
      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
    });
  });

  describe('listForUser (pagination)', () => {
    it('returns paginated data and metadata', async () => {
      const records: Partial<EscrowHold>[] = [
        { id: 'h1', payerId: PAYER, payeeId: PAYEE },
        { id: 'h2', payerId: PAYER, payeeId: PAYEE },
      ];

      const { service, queryBuilder } = build();
      queryBuilder.getManyAndCount.mockResolvedValue([records, 45]);

      const result = await service.listForUser(
        PAYER,
        Object.assign(new ListEscrowDto(), {
          page: 2,
          limit: 2,
        }),
      );

      expect(queryBuilder.skip).toHaveBeenCalledWith(2);
      expect(queryBuilder.take).toHaveBeenCalledWith(2);
      expect(queryBuilder.orderBy).toHaveBeenCalledWith('h.createdAt', 'DESC');
      expect(queryBuilder.addOrderBy).toHaveBeenCalledWith('h.id', 'DESC');

      expect(result.data).toEqual(records);
      expect(result.meta).toEqual({
        page: 2,
        limit: 2,
        total: 45,
        totalPages: 23,
      });
    });

    it('filters by payer role', async () => {
      const { service, queryBuilder } = build();

      await service.listForUser(
        PAYER,
        Object.assign(new ListEscrowDto(), {
          page: 1,
          limit: 20,
          role: EscrowListRole.PAYER,
        }),
      );

      expect(queryBuilder.where).toHaveBeenCalledWith('h.payerId = :userId', {
        userId: PAYER,
      });
    });

    it('filters by payee role', async () => {
      const { service, queryBuilder } = build();

      await service.listForUser(
        PAYEE,
        Object.assign(new ListEscrowDto(), {
          page: 1,
          limit: 20,
          role: EscrowListRole.PAYEE,
        }),
      );

      expect(queryBuilder.where).toHaveBeenCalledWith('h.payeeId = :userId', {
        userId: PAYEE,
      });
    });

    it('returns only escrows where the user is payer or payee when no role is specified', async () => {
      const { service, queryBuilder } = build();

      await service.listForUser(
        PAYER,
        Object.assign(new ListEscrowDto(), {
          page: 1,
          limit: 20,
        }),
      );

      expect(queryBuilder.where).toHaveBeenCalledWith(
        'h.payerId = :userId OR h.payeeId = :userId',
        { userId: PAYER },
      );
    });

    it('filters by status', async () => {
      const { service, queryBuilder } = build();

      await service.listForUser(
        PAYER,
        Object.assign(new ListEscrowDto(), {
          page: 1,
          limit: 20,
          status: EscrowStatus.HELD,
        }),
      );

      expect(queryBuilder.andWhere).toHaveBeenCalledWith('h.status = :status', {
        status: EscrowStatus.HELD,
      });
    });
  });
});
