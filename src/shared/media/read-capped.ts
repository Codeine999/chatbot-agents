/** Stops reading at the cap, whatever `content-length` claimed. */
export async function readCapped(
  response: Response,
  max: number,
  label: string,
): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw new Error(`${label} is too large`);
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const value = chunk.value as Uint8Array;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error(`${label} is too large`);
    }
    chunks.push(value);
  }
  if (!size) throw new Error(`${label} is empty`);
  return Buffer.concat(chunks);
}
