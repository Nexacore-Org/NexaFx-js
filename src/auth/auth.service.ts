import { Injectable, UnauthorizedException, ForbiddenException, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import { createHash } from 'crypto';
import { AuditAction } from '../modules/admin-audit/audit-actions';
import { AuditService } from '../audit/audit.service';
import { TermsAcceptanceService } from '../terms/terms-acceptance.service';
import { UsersService } from '../users/users.service';
import { UserDeactivationService } from '../modules/user-deactivation/services/user-deactivation.service';
import { MailService } from '../mail/mail.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { PasswordService } from './password.service';
import { PasswordPolicyService } from './password-policy.service';
import { TokenType } from './token-types';
import { RefreshTokensService } from '../tokens/refresh-tokens.service';
import { parseDeviceInfo } from './device-info';
import { OtpService } from '../otp/otp.service';
import { OtpPurpose } from '../otp/otp.entity';

/** Set when the user must do something (currently only accept new terms) before money moves. */
export type RequiresAction = 'accept_terms' | null;

export interface AuthTokenResponse {
  accessToken: string;
  refreshToken?: string;
  refreshTokenExpiresAt?: Date;
  requiresAction: RequiresAction;
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 30;

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly termsService: TermsAcceptanceService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    private readonly deactivationService: UserDeactivationService,
    private readonly mailService: MailService,
    private readonly events: EventEmitter2,
    private readonly configService: ConfigService,
    private readonly passwordService: PasswordService,
    private readonly passwordPolicyService: PasswordPolicyService,
    @Optional() private readonly refreshTokens?: RefreshTokensService,
    @Optional() private readonly otp?: OtpService,
  ) {}

  /**
   * Registration deliberately keeps its 409 for an already-registered email:
   * the legitimate user needs to learn the address is taken. That is a known
   * enumeration trade-off, mitigated by the strict per-IP throttle on
   * `POST /auth/register` rather than hidden.
   */
  async register(
    dto: RegisterDto,
    context: { ip?: string; userAgent?: string } = {},
  ) {
    this.passwordPolicyService.validate(dto.password, {
      email: dto.email,
      firstName: dto.firstName,
      lastName: dto.lastName,
    });
    const passwordHash = await this.passwordService.hash(dto.password);

    // User, terms acceptance and audit entry commit together: a failure in
    // any of them leaves no orphan account that can neither log in nor
    // re-register.
    const { user } = await this.usersService.createWithin(
      {
        email: dto.email,
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
      },
      async (created, manager) => {
        await this.termsService.accept(
          {
            userId: created.id,
            ipAddress: context.ip ?? null,
            userAgent: context.userAgent ?? null,
          },
          manager,
        );

        await this.auditService.log(
          {
            userId: created.id,
            action: 'auth.register',
            entityType: 'user',
            entityId: created.id,
            ipAddress: context.ip,
            userAgent: context.userAgent,
            after: { email: created.email },
          },
          manager,
        );
      },
    );

    // Best effort: the referral module applies the code on its own, so a bad
    // one can never fail a signup.
    if (dto.referralCode) {
      this.events.emit('auth.registered', {
        userId: user.id,
        referralCode: dto.referralCode,
      });
    }

    // Terms were accepted in the same transaction, so nothing is pending.
    return this.issueSession(user, context, null);
    return this.issueToken(user.id, user.email, user.role, {
      tokenVersion: user.tokenVersion,
    });
  }

  /**
   * bcrypt hash of a throwaway password. Verifying against it when the email
   * is unknown makes the "no such user" path cost the same as a wrong password,
   * closing the timing oracle on account existence.
   */
  private dummyHash?: Promise<string>;

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.passwordService.hash('nexafx-timing-equaliser-password');
    return this.dummyHash;
  }

  /** Verify a password, migrating legacy SHA-256 hashes to bcrypt on success. */
  private async verifyPassword(
    user: { id: string; passwordHash: string },
    password: string,
  ): Promise<boolean> {
    if (user.passwordHash.startsWith('$')) {
      return this.passwordService.verify(password, user.passwordHash);
    }

    // Legacy SHA-256 hash — verify with old method, then migrate to bcrypt
    const expected = Buffer.from(user.passwordHash);
    const actual = Buffer.from(createHash('sha256').update(password).digest('hex'));
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) {
      const bcryptHash = await this.passwordService.hash(password);
      user.passwordHash = bcryptHash;
      await this.usersService.update?.(user.id, { passwordHash: bcryptHash } as any);
      return true;
    }
    return false;
  }

  /** Count a failed attempt atomically and lock the account at the threshold. */
  private async recordFailedAttempt(user: { id: string; email: string; lockedUntil?: Date | null }) {
    const result = await this.usersService.recordFailedLogin(
      user.id,
      MAX_FAILED_ATTEMPTS,
      LOCKOUT_MINUTES,
    );

    // Notify whenever this attempt *newly* set a lock, so the second and later lockouts alert the
    // owner and the admins too (issue #1534). `newlyLocked` is computed from the stored lock time;
    // the count comparison is the fallback for callers that do not provide it.
    const lockedNow =
      result.newlyLocked ?? (result.failedLoginAttempts === MAX_FAILED_ATTEMPTS && !!result.lockedUntil);
    if (lockedNow) {
      try {
        await this.mailService?.sendAccountLockedEmail({
          to: user.email,
          lockoutMinutes: LOCKOUT_MINUTES,
          failedAttempts: MAX_FAILED_ATTEMPTS,
        });
      } catch {
        // Never fail the login flow because the notification could not be sent.
      }

      this.events?.emit('admin.alert.account-lockout', {
        type: 'account-lockout',
        severity: 'high',
        title: 'Account Locked',
        message: `Account ${user.email} locked after ${MAX_FAILED_ATTEMPTS} failed attempts`,
        metadata: { userId: user.id, email: user.email },
      });
    }
  }

  /**
   * Second factor for enrolled accounts. Without a code one is emailed and the
   * login is refused; the FEATURE_TWO_FA kill switch skips the step. A missing
   * OTP service fails closed.
   */
  private async requireSecondFactor(user: { id: string; email: string }, code?: string) {
    if (this.otp && !this.otp.isTwoFactorEnabled()) return;

    if (!code) {
      await this.otp?.generate(user.id, OtpPurpose.TWO_FA, user.email);
      throw new ForbiddenException({
        code: 'two_factor_required',
        message: 'Enter the verification code sent to your email',
      });
    }

    if (!this.otp || !(await this.otp.verify(user.id, code, OtpPurpose.TWO_FA))) {
      throw new UnauthorizedException('Invalid verification code');
    }
  }

  async login(
    dto: LoginDto,
    context: { ip?: string; userAgent?: string } = {},
  ) {
    const user = await this.usersService.findByEmail(dto.email);

    // Always pay for one password verification so response time does not
    // reveal whether the email exists.
    let passwordMatches = false;
    if (user) {
      passwordMatches = await this.verifyPassword(user, dto.password);
    } else {
      await this.passwordService.verify(dto.password, await this.getDummyHash());
    }

    const now = new Date();
    const isLocked = !!user?.lockedUntil && user.lockedUntil > now;

    if (!user || !passwordMatches) {
      // Wrong password, unknown email and a locked account all look the same.
      // A locked account is not counted further, so the lock cannot be extended
      // (or used for denial of service) by repeated guesses.
      if (user && !isLocked) {
        await this.recordFailedAttempt(user);
      }
      throw new UnauthorizedException('Invalid credentials');
    }

    // Past this point the caller has proven they know the password, so it is
    // safe to say why they cannot log in (and only without exact lock times).
    if (isLocked) {
      throw new ForbiddenException({
        code: 'account_locked',
        message: 'Account is temporarily locked. Try again later.',
      });
    }

    // Missing acceptance of the current terms must not lock the user out:
    // otherwise bumping the terms version would stop everyone from logging in
    // to accept it. The token is issued with a `requiresAction` flag, and the
    // money-moving flows enforce acceptance themselves (ensureAccepted).
    const termsAccepted = await this.termsService.hasAcceptedCurrent(user.id);
    const requiresAction: RequiresAction = termsAccepted ? null : 'accept_terms';

    // Suspended (isActive=false) and deactivated users get the same response.
    const isDeactivated = await this.deactivationService?.isUserDeactivated(user.id);
    if (user.isActive === false || isDeactivated) {
      throw new UnauthorizedException('Account has been deactivated by an administrator');
    }

    if (user.require2fa) {
      await this.requireSecondFactor(user, dto.twoFactorCode);
    }

    // Successful login — reset failed attempts and any expired lockout
    // (column-only update so a concurrent lock is never overwritten).
    if (user.failedLoginAttempts > 0 || user.lockedUntil) {
      await this.usersService.resetLoginFailures(user.id);
    }

    await this.auditService.log({
      userId: user.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      ipAddress: context.ip,
      userAgent: context.userAgent,
    });

    return this.issueSession(user, context, requiresAction);
    return this.issueToken(user.id, user.email, user.role, {
      tokenVersion: user.tokenVersion,
    });
  }

  /**
   * Issue an access token plus a DB-backed, hashed, rotating refresh token
   * with device metadata, so the session shows up in `GET /auth/sessions`.
   * The access token carries the session id (`sid`) so logout and session
   * revocation can name the session.
   */
  private async issueSession(
    user: { id: string; email: string; role: string; tokenVersion?: number },
    context: { ip?: string; userAgent?: string } = {},
    requiresAction: RequiresAction = null,
  ): Promise<AuthTokenResponse> {
    if (!this.refreshTokens) {
      return { ...this.issueToken(user.id, user.email, user.role, user.tokenVersion), requiresAction };
    }
    const session = await this.refreshTokens.createToken(user.id, parseDeviceInfo(context));
    return {
      ...this.issueToken(user.id, user.email, user.role, user.tokenVersion, session.id),
      ...this.issueToken(user.id, user.email, user.role, {
        tokenVersion: user.tokenVersion,
        sid: session.id,
      }),
      refreshToken: session.token,
      refreshTokenExpiresAt: session.expiresAt,
      requiresAction,
    };
  }

  /**
   * Rotate a refresh token: the old one is revoked, a new one is issued, and
   * presenting an already-rotated token revokes the whole family.
   */
  async rotateRefreshToken(
    refreshToken: string,
    context: { ip?: string; userAgent?: string } = {},
  ): Promise<AuthTokenResponse> {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token required');
    }
    if (!this.refreshTokens) {
      throw new UnauthorizedException('Refresh tokens are not available');
    }

    const rotated = await this.refreshTokens.rotateToken(refreshToken, parseDeviceInfo(context));

    // Take identity and role from the database, not the presented token, so
    // demotions and deactivations take effect on the next refresh.
    const user = await this.usersService.findById(rotated.userId);
    const isDeactivated = user ? await this.deactivationService?.isUserDeactivated(user.id) : false;
    if (!user || user.isActive === false || isDeactivated) {
      await this.refreshTokens.revokeUserTokens(rotated.userId);
      throw new UnauthorizedException('Account is not active');
    let rotated: { id: string; userId: string; token: string; expiresAt: Date };
    try {
      rotated = await this.refreshTokens.rotateToken(
        refreshToken,
        parseDeviceInfo(context),
      );
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Take identity and role from the database, not the presented token, so
    // demotions and deactivations take effect on the next refresh.
    const user = await this.usersService.findByIdOrNull(rotated.userId);
    if (!user || user.isActive === false) {
      throw new UnauthorizedException('Account is not active');
    }
    if (await this.deactivationService?.isUserDeactivated(user.id)) {
      throw new UnauthorizedException('Account is not active');
    }

    return {
      ...this.issueToken(user.id, user.email, user.role, user.tokenVersion, rotated.id),
      ...this.issueToken(user.id, user.email, user.role, {
        tokenVersion: user.tokenVersion,
        sid: rotated.id,
      }),
      refreshToken: rotated.token,
      refreshTokenExpiresAt: rotated.expiresAt,
      requiresAction: null,
    };
  }

  /** End the caller's session: revoke the given refresh token, else the one named by `sid`. */
  async logout(userId: string, sid?: string, refreshToken?: string): Promise<void> {
    if (!this.refreshTokens) return;
    if (refreshToken) {
      await this.refreshTokens.revokeByRawToken(userId, refreshToken);
    } else if (sid) {
      await this.refreshTokens.revokeToken(userId, sid);
    }
    await this.auditService.log({
      userId,
      action: AuditAction.LOGOUT,
      entityType: 'session',
      entityId: sid,
    });
  }


  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = await this.usersService.findById(userId);
    if (!user) throw new UnauthorizedException('User not found');
    const ok = await this.passwordService.verify(currentPassword, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Current password is incorrect');
    const newHash = await this.passwordService.hash(newPassword);
    await this.usersService.updatePassword(user.id, newHash);
  }

  private issueToken(userId: string, email: string, role: string, tokenVersion = 0, sid?: string) {
  private issueToken(
    userId: string,
    email: string,
    role: string,
    options: { tokenVersion?: number; sid?: string } = {},
  ) {
    return {
      accessToken: this.jwtService.sign({
        sub: userId,
        email,
        role,
        typ: TokenType.ACCESS,
        tv: tokenVersion ?? 0,
        ...(sid ? { sid } : {}),
        tv: options.tokenVersion ?? 0,
        ...(options.sid ? { sid: options.sid } : {}),
      }),
    };
  }
}
