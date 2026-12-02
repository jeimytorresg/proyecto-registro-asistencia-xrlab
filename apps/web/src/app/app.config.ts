import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { VisibleErrorHandler } from './core/errors/visible-error.handler';
import { authInterceptor } from './core/http/auth.interceptor';
import { AuthService } from './core/services/auth.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideRouter(routes),
    // Restaura la sesión guardada sin bloquear el arranque: la API puede tardar en despertar (Render gratis).
    provideAppInitializer(() => {
      void inject(AuthService).waitUntilReady();
    }),
    {
      provide: ErrorHandler,
      useClass: VisibleErrorHandler,
    },
  ],
};
