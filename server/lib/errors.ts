export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export const bad = (code: string, msg: string) => new ApiError(400, code, msg);
export const forbidden = (msg = "Keine Berechtigung.") => new ApiError(403, "forbidden", msg);
export const notFound = (msg = "Nicht gefunden.") => new ApiError(404, "not_found", msg);
export const conflict = (code: string, msg: string) => new ApiError(409, code, msg);
