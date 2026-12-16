/**
 * Permite que un handler elija el mensaje de éxito según el resultado (p. ej. "reutilizada" vs "abierta"),
 * lo que `@ResponseMessage()` no puede hacer porque es estático.
 */
export class MessagedResponse<T> {
  constructor(
    readonly data: T,
    readonly message: string,
  ) {}
}
