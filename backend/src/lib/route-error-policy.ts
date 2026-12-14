export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Only explicitly classified client errors can disclose their intended message. */
export function publicRouteError(error: unknown): {status: number; message: string} {
  if (error instanceof HttpError && Number.isInteger(error.status)) {
    if (error.status >= 400 && error.status < 500) return { status: error.status, message: error.message };
    if (error.status >= 500 && error.status <= 599) return { status: error.status, message: 'تعذر إكمال الطلب' };
  }
  return { status: 500, message: 'تعذر إكمال الطلب' };
}
