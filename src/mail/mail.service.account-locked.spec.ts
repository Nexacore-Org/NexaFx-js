import { MailService } from './mail.service';

describe('MailService.sendAccountLockedEmail', () => {
  it('sends a lockout notice to the owner', async () => {
    const service = new MailService();
    const send = jest.spyOn(service, 'sendRaw').mockResolvedValue(undefined);

    await service.sendAccountLockedEmail({ to: 'a@b.com', lockoutMinutes: 15, failedAttempts: 5 });

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@b.com' }));
  });
});
