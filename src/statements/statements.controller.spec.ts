import { ForbiddenException, StreamableFile } from '@nestjs/common';
import { StatementsController } from './statements.controller';

describe('StatementsController.downloadStatement', () => {
  const query = {
    currency: 'USD',
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-31T00:00:00.000Z',
  };

  it('generates the PDF from the ledger in the requested currency', async () => {
    const service = {
      generateStatement: jest.fn().mockResolvedValue(Buffer.from('%PDF')),
    };
    const controller = new StatementsController(service as any);

    const result = await controller.downloadStatement(
      'user-1',
      { user: { sub: 'user-1' } },
      query,
      { setHeader: jest.fn() } as any,
    );

    expect(service.generateStatement).toHaveBeenCalledWith({
      userId: 'user-1',
      ...query,
      format: 'pdf',
    });
    expect(result).toBeInstanceOf(StreamableFile);
  });

  it("refuses another user's statement", async () => {
    const service = { generateStatement: jest.fn() };
    const controller = new StatementsController(service as any);

    await expect(
      controller.downloadStatement('user-2', { user: { sub: 'user-1' } }, query),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.generateStatement).not.toHaveBeenCalled();
  });
});
