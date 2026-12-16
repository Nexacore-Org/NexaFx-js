import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DisputesController } from './disputes.controller';

describe('DisputesController', () => {
  function build() {
    const service = {
      fileDispute: jest.fn(),
      findAllByUser: jest.fn(),
      findOne: jest.fn(),
      escalate: jest.fn(),
      addMessage: jest.fn(),
      resolve: jest.fn(),
      reject: jest.fn(),
    };
    return { service, controller: new DisputesController(service as never) };
  }

  it('forwards the principal as userId on every user route', async () => {
    const { service, controller } = build();
    const dto = { userId: 'someone-else' } as never;

    await controller.fileDispute('me', dto);
    await controller.findAll('me', { page: 1, limit: 20 });
    await controller.findOne('d1', 'me');
    await controller.escalate('d1', 'me', dto);
    await controller.addMessage('d1', 'me', dto);
    await controller.resolve('d1', 'me');
    await controller.reject('d1', 'me');

    expect(service.fileDispute).toHaveBeenCalledWith('me', dto);
    expect(service.findAllByUser).toHaveBeenCalledWith('me', 1, 20);
    expect(service.findOne).toHaveBeenCalledWith('d1', 'me');
    expect(service.escalate).toHaveBeenCalledWith('d1', 'me', dto);
    expect(service.addMessage).toHaveBeenCalledWith('d1', 'me', 'user', dto);
    expect(service.resolve).toHaveBeenCalledWith('d1', 'me');
    expect(service.reject).toHaveBeenCalledWith('d1', 'me');
  });

  it("surfaces 404 for another user's dispute", async () => {
    const { service, controller } = build();
    service.findOne.mockRejectedValue(new NotFoundException());

    await expect(controller.findOne('d1', 'intruder')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('requires authentication on the whole controller', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, DisputesController)).toContain(JwtAuthGuard);
  });
});
