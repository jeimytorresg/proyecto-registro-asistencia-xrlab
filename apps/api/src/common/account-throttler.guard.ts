import { Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { Request } from 'express';
import { TokenService } from '../auth/token.service';

const BEARER = 'Bearer ';

@Injectable()
export class AccountThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    @Inject(TokenService) private readonly tokens: TokenService,
  ) {
    super(options, storage, reflector);
  }

  protected override async getTracker(request: Pick<Request, 'ip' | 'headers'>): Promise<string> {
    const authorization = request.headers.authorization ?? '';
    const token = authorization.startsWith(BEARER) ? authorization.slice(BEARER.length).trim() : '';
    const payload = token ? await this.tokens.verifyAccessToken(token) : null;

    return payload ? `account:${payload.sub}` : super.getTracker(request);
  }
}
