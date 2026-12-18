export class UserFacingError extends Error {
  override name = "UserFacingError";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
