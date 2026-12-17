/** Names shared by emitters and `@OnEvent` listeners so they cannot drift. */
export const DomainEvent = {
  ADMIN_HIGH_VALUE: 'admin.alert.high-value-transaction',
  ADMIN_AML_FLAG: 'admin.alert.aml-flag',
  ADMIN_KYC_FAILED: 'admin.alert.kyc-failed',
  KYC_SUBMITTED: 'kyc.submitted',
  AUTH_LOGIN: 'auth.login',
  PROFILE_UPDATED: 'user.profile_updated',
} as const;
