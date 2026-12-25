/** Whether `work` finishes, or fails, within `ms`. Never throws; the caller still awaits `work`. */
export async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const done = work.then(() => true, () => true);
  const settled = await Promise.race([done, late]);
  clearTimeout(timer);
  return settled;
}
