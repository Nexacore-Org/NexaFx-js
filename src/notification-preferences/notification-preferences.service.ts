import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  isMandatoryPreference,
  NotificationChannel,
  NotificationEventType,
  NotificationPreference,
  preferenceKey,
} from './notification-preference.entity';
import { UpdatePreferenceDto } from './dto/update-preferences.dto';

export type { UpdatePreferenceDto } from './dto/update-preferences.dto';

const CONFLICT_PATHS = ['userId', 'channel', 'eventType'];
const CACHE_TTL_MS = 30_000;

@Injectable()
export class NotificationPreferencesService {
  private readonly cache = new Map<
    string,
    Map<string, { at: number; value: NotificationPreference | null }>
  >();

  constructor(
    @InjectRepository(NotificationPreference)
    private readonly repo: Repository<NotificationPreference>,
  ) {}

  async getPreferences(userId: string): Promise<NotificationPreference[]> {
    return this.repo.find({ where: { userId } });
  }

  /** Cached briefly: dispatch asks for the same rows on every notification. */
  async getPreference(
    userId: string,
    channel: NotificationChannel,
    eventType: NotificationEventType,
  ): Promise<NotificationPreference | null> {
    const key = preferenceKey(channel, eventType);
    const hit = this.cache.get(userId)?.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

    const value = await this.repo.findOne({
      where: { userId, channel, eventType },
    });
    const forUser = this.cache.get(userId) ?? new Map();
    forUser.set(key, { at: Date.now(), value });
    this.cache.set(userId, forUser);
    return value;
  }

  async updatePreference(
    userId: string,
    dto: UpdatePreferenceDto,
  ): Promise<NotificationPreference> {
    this.assertMutable(dto);
    await this.repo.upsert(this.toUpsert(userId, dto), {
      conflictPaths: CONFLICT_PATHS,
    });
    this.cache.delete(userId);
    return this.repo.findOneOrFail({
      where: { userId, channel: dto.channel, eventType: dto.eventType },
    });
  }

  /** PATCH: only the pairs and fields that were sent change. */
  async updatePreferences(
    userId: string,
    dtos: UpdatePreferenceDto[],
  ): Promise<NotificationPreference[]> {
    return this.writeAll(userId, dtos, false);
  }

  /** PUT: the list is the whole set; everything else returns to defaults. */
  async replacePreferences(
    userId: string,
    dtos: UpdatePreferenceDto[],
  ): Promise<NotificationPreference[]> {
    return this.writeAll(userId, dtos, true);
  }

  private async writeAll(
    userId: string,
    dtos: UpdatePreferenceDto[],
    replace: boolean,
  ): Promise<NotificationPreference[]> {
    const unique = new Map<string, UpdatePreferenceDto>();
    for (const dto of dtos) {
      this.assertMutable(dto);
      unique.set(preferenceKey(dto.channel, dto.eventType), dto);
    }

    const written = await this.repo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(NotificationPreference);
      if (replace) await repo.delete({ userId });
      const results: NotificationPreference[] = [];
      for (const dto of unique.values()) {
        await repo.upsert(this.toUpsert(userId, dto), {
          conflictPaths: CONFLICT_PATHS,
        });
        results.push(
          await repo.findOneOrFail({
            where: { userId, channel: dto.channel, eventType: dto.eventType },
          }),
        );
      }
      return results;
    });
    this.cache.delete(userId);
    return written;
  }

  async shouldNotify(
    userId: string,
    channel: NotificationChannel,
    eventType: NotificationEventType,
  ): Promise<boolean> {
    if (isMandatoryPreference(channel, eventType)) return true;

    const pref = await this.getPreference(userId, channel, eventType);
    return pref ? pref.isEnabled : true;
  }

  private assertMutable(dto: UpdatePreferenceDto): void {
    if (
      dto.isEnabled === false &&
      isMandatoryPreference(dto.channel, dto.eventType)
    ) {
      throw new BadRequestException(
        `Security notifications on ${dto.channel} cannot be disabled`,
      );
    }
  }

  private toUpsert(userId: string, dto: UpdatePreferenceDto) {
    return {
      userId,
      channel: dto.channel,
      eventType: dto.eventType,
      // Omitted fields are left out so the upsert does not overwrite them.
      ...(dto.isEnabled !== undefined && { isEnabled: dto.isEnabled }),
      ...(dto.batchingEnabled !== undefined && {
        batchingEnabled: dto.batchingEnabled,
      }),
    };
  }
}
