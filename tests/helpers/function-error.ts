// Same shape as `FunctionError` in `@/lib/functions` (not imported: that module
// pulls in the Supabase browser client through a path alias Node can't resolve).
export class FakeFunctionError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "FunctionError";
    this.code = code;
    this.status = status;
  }
}
