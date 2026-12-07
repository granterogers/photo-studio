/** An error whose message is written for the person using the app: what happened and how to fix it. */
export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const badRequest = (code: string, msg: string, extra?: Record<string, unknown>) => new AppError(400, code, msg, extra);
export const notFound = (msg = 'That item no longer exists.') => new AppError(404, 'NOT_FOUND', msg);
export const conflict = (code: string, msg: string, extra?: Record<string, unknown>) => new AppError(409, code, msg, extra);

/** Map database guard-rail exceptions to readable errors. */
export function fromDbError(e: any): AppError | null {
  const m = String(e?.message ?? '');
  if (m.startsWith('ACTIVE_LIMIT'))
    return conflict('ACTIVE_LIMIT', '16 of 16 photos are in use for making images. Turn one off to make room.');
  if (m.startsWith('REFERENCE_NOT_REAL_PHOTO'))
    return badRequest('REFERENCE_NOT_REAL_PHOTO', 'Only approved real photos of the person in this shot can be used as likeness references.');
  if (m.startsWith('TRAINING_NOT_REAL_PHOTO'))
    return badRequest('TRAINING_NOT_REAL_PHOTO', 'A virtual model can only be built from approved real photos of that person.');
  if (m.startsWith('GENERATED_IMAGE'))
    return badRequest('GENERATED_IMAGE', 'This file is an image Photo Studio generated. Only real photos can be references.');
  return null;
}
