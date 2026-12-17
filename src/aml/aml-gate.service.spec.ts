import { ForbiddenException } from '@nestjs/common';
import { AmlGateService } from './aml-gate.service';
import { AmlRiskLevel } from './aml-screening.entity';

function make(flags: string[], block?: boolean) {
  const screening = {
    screenTransaction: jest.fn().mockResolvedValue({
      id: 's1',
      flags,
      riskScore: 50,
      riskLevel: AmlRiskLevel.HIGH,
    }),
  };
  const alerts = {
    create: jest.fn((row) => row),
    save: jest.fn((row) => Promise.resolve(row)),
  };
  const events = { emit: jest.fn() };
  const gate = new AmlGateService(
    screening as any,
    alerts as any,
    { log: jest.fn() } as any,
    events as any,
    { get: jest.fn().mockReturnValue(block) } as any,
  );
  return { gate, alerts, events };
}

const transfer = {
  senderId: 'u1',
  counterpartyName: 'Some Person',
  amount: 10,
  currency: 'USD',
};

describe('AmlGateService', () => {
  it('lets a clean transfer through', async () => {
    const { gate, alerts } = make([]);
    await expect(gate.assertTransferAllowed(transfer)).resolves.toBeUndefined();
    expect(alerts.save).not.toHaveBeenCalled();
  });

  it('blocks and alerts on a sanctions match', async () => {
    const { gate, alerts, events } = make(['sanctions_match']);
    await expect(gate.assertTransferAllowed(transfer)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(alerts.save).toHaveBeenCalled();
    expect(events.emit).toHaveBeenCalledWith(
      'aml.screening.flagged',
      expect.objectContaining({ userId: 'u1' }),
    );
  });

  it('only alerts when blocking is turned off', async () => {
    const { gate, alerts } = make(['sanctions_match'], false);
    await expect(gate.assertTransferAllowed(transfer)).resolves.toBeUndefined();
    expect(alerts.save).toHaveBeenCalled();
  });
});
