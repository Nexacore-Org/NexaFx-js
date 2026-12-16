import { AdminService } from '../admin.service';

type Ctor = ConstructorParameters<typeof AdminService>;

export interface AdminServiceDeps {
  users: Ctor[0];
  transactions: Ctor[1];
  kyc: Ctor[2];
  tickets: Ctor[3];
  webhooks: Ctor[4];
  alerts: Ctor[5];
  audit: Ctor[6];
  approvals: Ctor[7];
  events: Ctor[8];
  jwt: Ctor[9];
  rates: Ctor[10];
}

/** Supplies every AdminService constructor argument by name; see makeTransactionsService. */
export function makeAdminService(
  overrides: { [K in keyof AdminServiceDeps]?: unknown } = {},
): AdminService {
  const d = (key: keyof AdminServiceDeps, fallback?: unknown) =>
    (key in overrides ? overrides[key] : fallback) as never;

  // `Required` fixes the tuple length, so adding or removing a constructor
  // parameter stops this from compiling until the list is updated.
  const args: Required<Ctor> = [
    d('users', {}),
    d('transactions', {}),
    d('kyc', {}),
    d('tickets', {}),
    d('webhooks', {}),
    d('alerts', {}),
    d('audit', { log: () => Promise.resolve() }),
    d('approvals'),
    d('events'),
    d('jwt'),
    d('rates'),
  ];
  return new AdminService(...args);
}
