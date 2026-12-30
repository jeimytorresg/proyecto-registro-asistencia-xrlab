import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ApiError } from '../common/api-error';
import { RequestId } from '../common/request-id.decorator';
import { ResponseMessage } from '../common/response-message.decorator';
import { ZodBodyPipe } from '../common/zod-body.pipe';
import { Auth, CurrentUser } from './auth.decorators';
import {
  type AccessStatusDto,
  accessStatusSchema,
  type FirstAccessDto,
  firstAccessSchema,
  type ForgotPasswordDto,
  forgotPasswordSchema,
  type LoginDto,
  loginSchema,
  type RefreshDto,
  refreshSchema,
  type SetPasswordDto,
  setPasswordSchema,
  type VerifyPasswordDto,
  verifyPasswordSchema,
} from './auth.schemas';
import { AuthService, INVALID_REFRESH, type SessionTokens } from './auth.service';
import { type AccessStatus, FirstAccessService } from './first-access.service';
import type { AuthenticatedUser } from './jwt-auth.guard';
import { PasswordLinkService } from './password-link.service';
import { RefreshCookie } from './refresh-cookie';

export type SessionResponse = Omit<SessionTokens, 'refreshToken'>;

const REFRESH_THROTTLE = { default: { limit: 600, ttl: 60_000 } };
const VERIFY_PASSWORD_THROTTLE = { default: { limit: 30, ttl: 60_000 } };

function isInvalidRefresh(error: unknown): boolean {
  return error instanceof ApiError && error.code === INVALID_REFRESH().code;
}

/**
 * Por IP y por instancia (en serverless cada instancia cuenta aparte). Un aula detrás de una misma IP no debe
 * bloquearse al inicio de la clase; el freno contra fuerza bruta a una cuenta es LoginAttemptsService (en Postgres).
 */
const LOGIN_THROTTLE = { default: { limit: 120, ttl: 60_000 } };

/** Endpoints de enlaces por correo: poco uso legítimo, límite más estricto. */
const LINK_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly firstAccess: FirstAccessService,
    private readonly passwordLinks: PasswordLinkService,
    private readonly cookies: RefreshCookie,
  ) {}

  private startSession(response: Response, session: SessionTokens): SessionResponse {
    this.cookies.write(response, session.refreshToken);

    return { accessToken: session.accessToken, expiresIn: session.expiresIn, user: session.user };
  }

  @Post('login')
  @HttpCode(200)
  @Throttle(LOGIN_THROTTLE)
  @ResponseMessage('Sesión iniciada.')
  async login(
    @Body(new ZodBodyPipe(loginSchema)) body: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    return this.startSession(response, await this.auth.login(body.email, body.password));
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle(REFRESH_THROTTLE)
  @ResponseMessage('Sesión renovada.')
  async refresh(
    @Body(new ZodBodyPipe(refreshSchema)) body: RefreshDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    const refreshToken = this.cookies.read(request) ?? body?.refreshToken;

    if (!refreshToken) {
      this.cookies.clear(response);
      throw INVALID_REFRESH();
    }

    try {
      return this.startSession(response, await this.auth.refresh(refreshToken));
    } catch (error) {
      if (isInvalidRefresh(error)) {
        this.cookies.clear(response);
      }

      throw error;
    }
  }

  @Post('logout')
  @HttpCode(200)
  @ResponseMessage('Sesión cerrada.')
  async logout(
    @Body(new ZodBodyPipe(refreshSchema)) body: RefreshDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<null> {
    const refreshToken = this.cookies.read(request) ?? body?.refreshToken;

    this.cookies.clear(response);

    if (refreshToken) {
      await this.auth.logout(refreshToken);
    }

    return null;
  }

  @Post('verify-password')
  @HttpCode(200)
  @Auth()
  @Throttle(VERIFY_PASSWORD_THROTTLE)
  @ResponseMessage('Contraseña verificada.')
  async verifyPassword(
    @Body(new ZodBodyPipe(verifyPasswordSchema)) body: VerifyPasswordDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ verified: true }> {
    await this.auth.verifyCurrentPassword(user.id, user.email, body.password);

    return { verified: true };
  }

  @Post('set-password')
  @HttpCode(200)
  @Throttle(LINK_THROTTLE)
  @ResponseMessage('Contraseña actualizada. Ya puede iniciar sesión.')
  async setPassword(
    @Body(new ZodBodyPipe(setPasswordSchema)) body: SetPasswordDto,
    @RequestId() requestId: string,
  ): Promise<null> {
    await this.passwordLinks.complete(body.token, body.password, requestId);

    return null;
  }

  /** Público: decide si el login pide la contraseña o la creación de contraseña (primer ingreso). */
  @Post('access-status')
  @HttpCode(200)
  @Throttle(LOGIN_THROTTLE)
  @ResponseMessage('Estado de acceso consultado.')
  async accessStatus(
    @Body(new ZodBodyPipe(accessStatusSchema)) body: AccessStatusDto,
  ): Promise<{ status: AccessStatus }> {
    return { status: await this.firstAccess.status(body.email) };
  }

  /** Público: primer ingreso, guarda la contraseña de una cuenta registrada que aún no la tiene. */
  @Post('first-access')
  @HttpCode(200)
  @Throttle(LOGIN_THROTTLE)
  @ResponseMessage('Contraseña creada. Ya puede iniciar sesión.')
  firstAccessComplete(
    @Body(new ZodBodyPipe(firstAccessSchema)) body: FirstAccessDto,
    @RequestId() requestId: string,
  ): Promise<{ email: string }> {
    return this.firstAccess.complete(body.email, body.password, requestId);
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle(LINK_THROTTLE)
  @ResponseMessage('Si el correo está registrado, recibirá un enlace para restablecer su contraseña.')
  async forgotPassword(@Body(new ZodBodyPipe(forgotPasswordSchema)) body: ForgotPasswordDto): Promise<null> {
    await this.passwordLinks.request(body.email);

    return null;
  }

  @Get('session-check')
  @Auth()
  @ResponseMessage('Sesión válida.')
  sessionCheck(@CurrentUser() user: AuthenticatedUser): {
    uid: string;
    email: string;
    role: string;
    profile: AuthenticatedUser['profile'];
  } {
    return { uid: user.id, email: user.email, role: user.role, profile: user.profile };
  }

  @Get('student-check')
  @Auth('STUDENT')
  @ResponseMessage('Acceso de estudiante confirmado.')
  studentCheck(@CurrentUser() user: AuthenticatedUser): { role: string; area: string } {
    return { role: user.role, area: 'student' };
  }

  @Get('admin-check')
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Acceso administrativo confirmado.')
  adminCheck(@CurrentUser() user: AuthenticatedUser): { role: string; area: string } {
    return { role: user.role, area: 'admin' };
  }
}
