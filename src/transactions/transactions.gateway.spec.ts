import { TransactionsGateway } from './transactions.gateway';

function build(payload?: object) {
  const jwt = {
    verify: jest.fn(() => {
      if (!payload) throw new Error('bad token');
      return payload;
    }),
  };
  const gateway = new TransactionsGateway(
    jwt as never,
    { get: () => 'secret' } as never,
    { assertTokenAccepted: jest.fn(), isAllowedToAuthenticate: jest.fn().mockResolvedValue(true) } as never,
    { isSessionActive: jest.fn().mockResolvedValue(true) } as never,
    { isAccountFrozen: jest.fn().mockResolvedValue(false) } as never,
  );
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit }));
  gateway.server = { to } as never;
  return { gateway, to, emit };
}

const client = (token?: string) => ({
  id: 'c1',
  handshake: { auth: { token } },
  join: jest.fn(),
  disconnect: jest.fn(),
});

describe('TransactionsGateway', () => {
  it('refuses a client without a token', async () => {
    const socket = client();
    await build().gateway.handleConnection(socket as never);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('refuses a refresh token', async () => {
    const socket = client('t');
    await build({ sub: 'a', typ: 'refresh' }).gateway.handleConnection(socket as never);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it("joins the user's own room", async () => {
    const socket = client('t');
    await build({ sub: 'a', typ: 'access' }).gateway.handleConnection(socket as never);
    expect(socket.join).toHaveBeenCalledWith('user:a');
  });

  it('sends a transfer to both parties only, each with their perspective', () => {
    const { gateway, to, emit } = build();
    gateway.handleTransactionCompleted({ transactionId: 't', senderId: 'a', receiverId: 'b', amount: 5 });

    expect(to.mock.calls).toEqual([['user:a'], ['user:b']]);
    expect(emit.mock.calls[0]?.[1]).toMatchObject({ direction: 'outgoing', counterpartyId: 'b' });
    expect(emit.mock.calls[1]?.[1]).toMatchObject({ direction: 'incoming', counterpartyId: 'a' });
  });

  it('emits nothing when no party is named', () => {
    const { gateway, to } = build();
    gateway.handleDepositCompleted({ transactionId: 't' });
    expect(to).not.toHaveBeenCalled();
  });
});
