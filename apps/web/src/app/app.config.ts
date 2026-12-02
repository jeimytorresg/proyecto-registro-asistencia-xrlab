import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter, TitleStrategy } from '@angular/router';

import { routes } from './app.routes';
import { VisibleErrorHandler } from './core/errors/visible-error.handler';
import { authInterceptor } from './core/http/auth.interceptor';
import { AuthService } from './core/services/auth.service';
import { AppTitleStrategy } from './core/title.strategy';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideRouter(routes),
    { provide: TitleStrategy, useExisting: AppTitleStrategy },
    // Restaura la sesión guardada sin bloquear el arranque: la API puede tardar en responder en frío.
    provideAppInitializer(() => {
      void inject(AuthService).waitUntilReady();
    }),
    {
      provide: ErrorHandler,
      useClass: VisibleErrorHandler,
    },
  ],
};
