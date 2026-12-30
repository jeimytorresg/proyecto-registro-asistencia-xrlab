import { type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { Request } from 'express';
import { ROLES_KEY } from '../auth/jwt-auth.guard';
import { TokenService } from '../auth/token.service';
import type { UserRole } from './roles';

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

  protected override async getTracker(
    request: Pick<Request, 'ip' | 'headers'>,
    context?: ExecutionContext,
  ): Promise<string> {
    if (!context || !this.requiresSession(context)) {
      return super.getTracker(request);
    }

    const authorization = request.headers.authorization ?? '';
    const token = authorization.startsWith(BEARER) ? authorization.slice(BEARER.length).trim() : '';
    const payload = token ? await this.tokens.verifyAccessToken(token) : null;

    return payload ? `account:${payload.sub}` : super.getTracker(request);
  }

  private requiresSession(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];

    return this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets) !== undefined;
  }
}
