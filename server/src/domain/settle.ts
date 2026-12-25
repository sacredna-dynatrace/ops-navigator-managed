export type Settled<T> = { value: T | null; failed: { part: string; message: string } | null };

/** For a part the screen can do without: its failure is reported by name instead of failing the request. */
export const settle = async <T>(part: string, read: Promise<T>): Promise<Settled<T>> => {
  try {
    return { value: await read, failed: null };
  } catch (error) {
    return { value: null, failed: { part, message: error instanceof Error ? error.message : String(error) } };
  }
};
