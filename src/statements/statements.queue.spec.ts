import { StatementsService } from './statements.service';

const request = {
  userId: 'u1',
  currency: 'USD',
  from: '2026-01-01',
  to: '2026-06-01',
};

function make(queue?: Record<string, jest.Mock>) {
  const none = {} as any;
  return new StatementsService(
    none,
    none,
    none,
    none,
    none,
    none,
    queue as any,
  );
}

const queueWith = (overrides: Record<string, jest.Mock> = {}) => ({
  getJob: jest.fn().mockResolvedValue(null),
  getJobs: jest.fn().mockResolvedValue([]),
  add: jest.fn(),
  ...overrides,
});

describe('queued statements', () => {
  it('gives identical requests the same job id', async () => {
    const queue = queueWith();
    const service = make(queue);
    const first: any = await service.generateStatement(request);
    const second: any = await service.generateStatement(request);
    expect(first.jobId).toBe(second.jobId);
  });

  it('rejects a fourth pending job with 429', async () => {
    const mine = { data: { userId: 'u1' } };
    const service = make(
      queueWith({ getJobs: jest.fn().mockResolvedValue([mine, mine, mine]) }),
    );
    await expect(service.generateStatement(request)).rejects.toMatchObject({
      status: 429,
    });
  });

  it('answers 503 without a queue', async () => {
    await expect(make().generateStatement(request)).rejects.toMatchObject({
      status: 503,
    });
  });

  it("hides another user's job", async () => {
    const service = make(
      queueWith({
        getJob: jest.fn().mockResolvedValue({ data: { userId: 'other' } }),
      }),
    );
    await expect(service.getJobStatus('x', 'u1')).rejects.toMatchObject({
      status: 404,
    });
  });
});
