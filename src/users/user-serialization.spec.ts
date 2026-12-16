import { instanceToPlain } from 'class-transformer';
import { User } from './user.entity';

describe('User serialisation', () => {
  it('drops credential and internal security columns', () => {
    const user = Object.assign(new User(), {
      id: 'u1',
      email: 'a@example.test',
      passwordHash: 'hash',
      tokenVersion: 2,
      failedLoginAttempts: 1,
      lockedUntil: new Date(),
      piiPurgeAt: null,
      piiPurgedAt: null,
    });

    expect(Object.keys(instanceToPlain(user)).sort()).toEqual(['email', 'id']);
  });
});
